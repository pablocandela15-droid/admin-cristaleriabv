// ============================================================================
//  Visitas técnicas · servicio común de las Edge Functions
// ----------------------------------------------------------------------------
//  Lo usan visitas-web (pública), visitas-panel (panel), visitas-programador
//  (pg_cron) y visitas-google-oauth. Recibe el cliente de Supabase con el
//  service role y lo demás inyectado (fetch, entorno, reloj), así que se puede
//  probar sin red.
//
//   · huecos(): días y horas libres para una dirección y un tipo de visita.
//   · reservar(): vuelve a comprobar la hora y guarda la visita (visitas_crear).
//   · sincronizar(): crea, cambia o borra el evento de Google Calendar.
//   · optimizarFecha(): orden más corto de cada franja, propuestas y WhatsApp.
//   · aplicarAceptadas(): mueve las visitas cuyos clientes han aceptado, si el
//     día sigue cuadrando con los viajes.
// ============================================================================

import {
  aHora, aMinutos, fechasConFranja, franjasDe, horasLibres, mereceLaPena, optimizarFranja, ORIGEN, partesMadrid, sumarDias,
  type Franja, type Ocupado, type VisitaDia,
} from "./horario.ts";
import { crearViaje, esPunto, geocodificar, trazadoRuta, type DepsRutas, type FuenteMatriz, type Punto } from "./rutas.ts";
import { appGoogle, ClienteCalendar, ocupadosPorFecha, type DatosEvento } from "./google-calendar.ts";
import { codigoPropuesta, descifrar } from "./claves.ts";
import { configWhatsApp, enlaceWaMe, enviarPlantilla, puedeTenerWhatsApp } from "./whatsapp.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = any;
export type Env = (n: string) => string | undefined;

export interface TipoVisita {
  clave: string;
  nombre: string;
  minutos: number;
}

export interface ConfigVisitas {
  activo: boolean;
  franjas: Franja[];
  tipos: TipoVisita[];
  antelacion_min_dias: number;
  antelacion_max_dias: number;
  paso_minutos: number;
  margen_minutos: number;
  /** Km por carretera como mucho entre visitas seguidas de una franja (0 = sin tope). */
  km_max_entre_visitas?: number;
  fechas_bloqueadas: string[];
  origen_direccion: string;
  origen_lat: number;
  origen_lng: number;
  optimizar_activo: boolean;
  dias_optimizacion: number;
  ahorro_minimo: number;
  horas_respuesta: number;
  envio_automatico: boolean;
  whatsapp_plantilla: string;
  whatsapp_idioma: string;
  web_url: string;
  google_calendario_id: string;
}

export interface FilaVisita {
  id: string;
  referencia: string;
  estado: string;
  fecha: string;
  hora_inicio: string;
  duracion_min: number;
  tipo_clave: string;
  tipo_nombre: string;
  cliente_nombre: string;
  cliente_telefono: string;
  cliente_email: string | null;
  direccion: string;
  poblacion: string;
  lat: number | null;
  lng: number | null;
  notas: string | null;
  google_evento_id: string | null;
  google_estado: string;
  google_intentos: number;
}

export interface Contexto {
  db: Db;
  env: Env;
  fetch?: typeof fetch;
  ahora?: () => Date;
  /** Sal para firmar los enlaces (la clave de servicio). */
  sal: string;
  /** Redacta el mensaje del cambio de hora con IA (si falla o no hay clave, se usa el de plantilla). */
  redactar?: (d: DatosMensaje) => Promise<string | null>;
}

export class ErrorVisitas extends Error {
  constructor(mensaje: string, readonly estado = 400) {
    super(mensaje);
  }
}

const NOMBRE_NEGOCIO = "Cristalería BV";
const COLUMNAS_VISITA =
  "id, referencia, estado, fecha, hora_inicio, duracion_min, tipo_clave, tipo_nombre, cliente_nombre, cliente_telefono, cliente_email, direccion, poblacion, lat, lng, notas, google_evento_id, google_estado, google_intentos";

const hm = (t: string) => t.slice(0, 5);
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const ahoraDe = (ctx: Contexto) => (ctx.ahora ? ctx.ahora() : new Date());
export const depsRutas = (ctx: Contexto): DepsRutas => ({ fetch: ctx.fetch, orsKey: (ctx.env("ORS_API_KEY") ?? "").trim() || null });
const puntoDe = (v: { lat: unknown; lng: unknown }): Punto | null => {
  const p = { lat: num(v.lat) as number, lng: num(v.lng) as number };
  return esPunto(p) ? p : null;
};
const aVisitaDia = (v: FilaVisita): VisitaDia => ({ id: v.id, inicio: aMinutos(v.hora_inicio), duracion: v.duracion_min });

function falla(error: unknown, que: string): never {
  const m = (error as { message?: string })?.message ?? String(error);
  throw new Error(`${que}: ${m}`);
}

// ─── Configuración y datos ──────────────────────────────────────────────────
export async function leerConfig(ctx: Contexto): Promise<ConfigVisitas> {
  const { data, error } = await ctx.db.from("visitas_config").select("*").eq("id", 1).single();
  if (error || !data) falla(error ?? "sin fila", "visitas_config");
  return {
    ...data,
    origen_lat: Number(data.origen_lat),
    origen_lng: Number(data.origen_lng),
    fechas_bloqueadas: data.fechas_bloqueadas ?? [],
  } as ConfigVisitas;
}

export async function visitasEntre(ctx: Contexto, desde: string, hasta: string): Promise<FilaVisita[]> {
  const { data, error } = await ctx.db.from("visitas_tecnicas").select(COLUMNAS_VISITA)
    .gte("fecha", desde).lte("fecha", hasta).neq("estado", "cancelada").order("fecha").order("hora_inicio");
  if (error) falla(error, "visitas_tecnicas");
  return (data ?? []) as FilaVisita[];
}

export async function leerVisita(ctx: Contexto, id: string): Promise<FilaVisita | null> {
  const { data, error } = await ctx.db.from("visitas_tecnicas").select(COLUMNAS_VISITA).eq("id", id).maybeSingle();
  if (error) falla(error, "visitas_tecnicas");
  return data as FilaVisita | null;
}

const normalizarDireccion = (direccion: string, poblacion: string) =>
  `${direccion}|${poblacion}`.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9|]+/g, " ").trim().slice(0, 400);

/** Coordenadas de una dirección (primero la caché de 180 días). null si no se encuentra. */
export async function ubicar(ctx: Contexto, direccion: string, poblacion: string): Promise<{ punto: Punto; etiqueta: string } | null> {
  const clave = normalizarDireccion(direccion, poblacion);
  const { data } = await ctx.db.from("visitas_geocache").select("lat, lng, etiqueta").eq("clave", clave).maybeSingle();
  if (data && puntoDe(data)) return { punto: puntoDe(data)!, etiqueta: data.etiqueta ?? "" };
  const lugar = await geocodificar(direccion, poblacion, depsRutas(ctx));
  if (!lugar) return null;
  await ctx.db.from("visitas_geocache").upsert({ clave, lat: lugar.lat, lng: lugar.lng, etiqueta: lugar.etiqueta.slice(0, 400), fuente: lugar.fuente });
  return { punto: { lat: lugar.lat, lng: lugar.lng }, etiqueta: lugar.etiqueta };
}

// ─── Google Calendar ────────────────────────────────────────────────────────
export async function clienteCalendar(ctx: Contexto, cfg?: ConfigVisitas): Promise<ClienteCalendar | null> {
  const app = appGoogle(ctx.env);
  if (!app) return null;
  const { data: estado } = await ctx.db.from("visitas_google").select("conectado").eq("id", 1).maybeSingle();
  if (!estado?.conectado) return null;
  const { data: fila } = await ctx.db.from("visitas_google_tokens").select("refresh_token").eq("id", 1).maybeSingle();
  if (!fila?.refresh_token) return null;
  const refresh = await descifrar(fila.refresh_token, claveTokens(ctx.env));
  return new ClienteCalendar(app, refresh, (cfg ?? (await leerConfig(ctx))).google_calendario_id || "primary", ctx.fetch);
}

export const claveTokens = (env: Env) => (env("VISITAS_CLAVE_TOKENS") ?? "").trim() || (env("GOOGLE_CLIENT_SECRET") ?? "").trim();

async function marcarErrorGoogle(ctx: Contexto, mensaje: string | null) {
  await ctx.db.from("visitas_google").update({ error: mensaje?.slice(0, 500) ?? null, comprobado_en: new Date().toISOString(), actualizado_en: new Date().toISOString() }).eq("id", 1);
}

/** Lo ocupado en Google Calendar por fecha. Si Google falla, se sigue sin ello (y se apunta el error). */
async function ocupadosGoogle(ctx: Contexto, cfg: ConfigVisitas, desde: string, hasta: string): Promise<Map<string, Ocupado[]>> {
  try {
    const cal = await clienteCalendar(ctx, cfg);
    if (!cal) return new Map();
    const mapa = ocupadosPorFecha(await cal.eventos(desde, hasta));
    await marcarErrorGoogle(ctx, null);
    return mapa;
  } catch (e) {
    console.error("[visitas] Google Calendar (ocupados):", (e as Error).message);
    await marcarErrorGoogle(ctx, (e as Error).message);
    return new Map();
  }
}

export function datosEvento(v: FilaVisita): DatosEvento {
  const inicio = aMinutos(v.hora_inicio);
  return {
    visitaId: v.id,
    fecha: v.fecha,
    inicio: aHora(inicio),
    fin: aHora(Math.min(inicio + v.duracion_min, 23 * 60 + 59)),
    titulo: `Visita técnica · ${v.cliente_nombre} · ${v.poblacion}`,
    lugar: `${v.direccion}, ${v.poblacion}`,
    descripcion: [
      `${v.tipo_nombre} (${v.duracion_min} min)`,
      `Cliente: ${v.cliente_nombre}`,
      `Teléfono: ${v.cliente_telefono}`,
      v.cliente_email ? `Email: ${v.cliente_email}` : "",
      v.notas ? `Notas: ${v.notas}` : "",
      `Referencia: ${v.referencia}`,
      v.estado !== "reservada" ? `Estado: ${v.estado}` : "",
    ].filter(Boolean).join("\n"),
  };
}

/** Lleva una visita a Google Calendar (crear, cambiar o borrar). Nunca lanza: apunta el resultado en la visita. */
export async function sincronizar(ctx: Contexto, id: string, cal?: ClienteCalendar | null): Promise<string> {
  const v = await leerVisita(ctx, id);
  if (!v) return "no_existe";
  const guardar = (campos: Record<string, unknown>) => ctx.db.from("visitas_tecnicas").update(campos).eq("id", id);
  let cliente = cal;
  try {
    if (cliente === undefined) cliente = await clienteCalendar(ctx);
  } catch (e) {
    await guardar({ google_estado: "error", google_error: (e as Error).message.slice(0, 500), google_intentos: v.google_intentos + 1 });
    return "error";
  }
  if (!cliente) {
    await guardar({ google_estado: "sin_conexion", google_error: null });
    return "sin_conexion";
  }
  try {
    if (v.estado === "cancelada") {
      if (v.google_evento_id) await cliente.borrar(v.google_evento_id);
      await guardar({ google_estado: "ok", google_evento_id: null, google_error: null, google_intentos: 0 });
      return "ok";
    }
    const datos = datosEvento(v);
    const eventoId = v.google_evento_id ? await cliente.actualizar(v.google_evento_id, datos) : await cliente.crear(datos);
    await guardar({ google_estado: "ok", google_evento_id: eventoId, google_error: null, google_intentos: 0 });
    return "ok";
  } catch (e) {
    const m = (e as Error).message.slice(0, 500);
    console.error("[visitas] Google Calendar (sincronizar):", m);
    await guardar({ google_estado: "error", google_error: m, google_intentos: v.google_intentos + 1 });
    return "error";
  }
}

/** Reintenta las visitas pendientes o con error (hasta 5 intentos cada una). */
export async function sincronizarPendientes(ctx: Contexto, limite = 25): Promise<Record<string, number>> {
  const { data, error } = await ctx.db.from("visitas_tecnicas").select("id")
    .in("google_estado", ["pendiente", "error"]).lt("google_intentos", 5).order("actualizado_en").limit(limite);
  if (error) falla(error, "visitas_tecnicas");
  const cuenta: Record<string, number> = {};
  if (!data?.length) return cuenta;
  let cal: ClienteCalendar | null = null;
  try {
    cal = await clienteCalendar(ctx);
  } catch (e) {
    await marcarErrorGoogle(ctx, (e as Error).message);
    return { error: data.length };
  }
  for (const { id } of data) {
    const r = await sincronizar(ctx, id, cal);
    cuenta[r] = (cuenta[r] ?? 0) + 1;
  }
  return cuenta;
}

// ─── Huecos libres ──────────────────────────────────────────────────────────
export interface DiaLibre {
  fecha: string;
  horas: string[];
}

export interface PeticionHuecos {
  direccion: string;
  poblacion: string;
  tipo: string;
  /** Solo el panel: desde hoy (sin la antelación mínima). */
  desdeHoy?: boolean;
  /** Solo esta fecha. */
  fecha?: string;
  /** Visita que se está cambiando de hora (no cuenta como ocupada). */
  excluir?: string;
}

export function tipoDe(cfg: ConfigVisitas, clave: string): TipoVisita {
  const t = cfg.tipos.find((x) => x.clave === clave);
  if (!t) throw new ErrorVisitas("Elige el tipo de visita.");
  return t;
}

export async function huecos(ctx: Contexto, cfg: ConfigVisitas, p: PeticionHuecos): Promise<{ dias: DiaLibre[]; punto: Punto | null; etiqueta: string; fuente: FuenteMatriz }> {
  const tipo = tipoDe(cfg, p.tipo);
  const lugar = await ubicar(ctx, p.direccion, p.poblacion);
  if (!lugar) throw new ErrorVisitas("No encontramos esa dirección. Revisa la calle, el número y la población.", 422);
  const ahora = partesMadrid(ahoraDe(ctx));
  let fechas = fechasConFranja(ahora.fecha, cfg.franjas, p.desdeHoy ? 0 : cfg.antelacion_min_dias, cfg.antelacion_max_dias, cfg.fechas_bloqueadas);
  if (p.fecha) fechas = fechas.includes(p.fecha) || (p.desdeHoy && p.fecha >= ahora.fecha) ? [p.fecha] : [];
  if (!fechas.length) return { dias: [], punto: lugar.punto, etiqueta: lugar.etiqueta, fuente: "estimacion" };

  const desde = fechas[0];
  const hasta = fechas.at(-1)!;
  const [visitas, ocupados] = await Promise.all([visitasEntre(ctx, desde, hasta), ocupadosGoogle(ctx, cfg, desde, hasta)]);
  const propias = visitas.filter((v) => v.id !== p.excluir);
  const puntos: Record<string, Punto | null> = { nueva: lugar.punto };
  for (const v of propias) puntos[v.id] = puntoDe(v);
  const { viaje, km, fuente } = await crearViaje(puntos, depsRutas(ctx));
  // Tope de km entre visitas seguidas de la franja (también en el panel; ahí se puede forzar a mano).
  const kmMax = Number(cfg.km_max_entre_visitas ?? 0);

  const dias: DiaLibre[] = [];
  for (const fecha of fechas) {
    const delDia = propias.filter((v) => v.fecha === fecha).map(aVisitaDia);
    const horas = new Set<number>();
    const franjas = franjasDe(fecha, cfg.franjas);
    // Un día del panel sin franja (cita fuera de horario): se ofrece de 8:00 a 20:00.
    if (!franjas.length && p.desdeHoy && p.fecha) franjas.push({ dia: 0, inicio: "08:00", fin: "20:00" });
    for (const franja of franjas) {
      for (const h of horasLibres({
        franja, visitas: delDia, ocupados: ocupados.get(fecha) ?? [], duracion: tipo.minutos,
        paso: cfg.paso_minutos, margen: cfg.margen_minutos, viaje, km, kmMax,
        desde: fecha === ahora.fecha ? ahora.minutos + 30 : undefined,
      })) horas.add(h);
    }
    if (horas.size) dias.push({ fecha, horas: [...horas].sort((a, b) => a - b).map(aHora) });
  }
  return { dias, punto: lugar.punto, etiqueta: lugar.etiqueta, fuente };
}

// ─── Ruta de cada día (km y minutos entre visitas, para la agenda y el mapa del panel) ──
export interface Tramo {
  /** Id de la visita de llegada, o «origen» si es la vuelta al taller. */
  hasta: string;
  km: number | null;
  minutos: number;
}

export interface RutaDia {
  fecha: string;
  /** Visitas no canceladas del día, por hora. */
  visitas: string[];
  /** Taller → 1.ª, 1.ª → 2.ª … y la última → taller. */
  tramos: Tramo[];
  km: number | null;
  minutos: number;
  /** Trazado por carretera ([lat, lng]) si se pidió y OSRM respondió; si no, null (líneas rectas). */
  trazado: Array<[number, number]> | null;
}

export async function rutasDias(ctx: Contexto, cfg: ConfigVisitas, desde: string, hasta: string, conTrazado = false): Promise<{ dias: RutaDia[]; fuente: FuenteMatriz; origen: Punto }> {
  const origen: Punto = { lat: Number(cfg.origen_lat), lng: Number(cfg.origen_lng) };
  const visitas = (await visitasEntre(ctx, desde, hasta)).filter((v) => v.estado !== "cancelada");
  const fechas = [...new Set(visitas.map((v) => v.fecha))].sort();
  if (!fechas.length) return { dias: [], fuente: "estimacion", origen };
  const puntos: Record<string, Punto | null> = { [ORIGEN]: origen };
  for (const v of visitas) puntos[v.id] = puntoDe(v);
  const { viaje, km, fuente } = await crearViaje(puntos, depsRutas(ctx));
  const dias: RutaDia[] = [];
  for (const fecha of fechas) {
    const delDia = visitas.filter((v) => v.fecha === fecha).sort((a, b) => aMinutos(a.hora_inicio) - aMinutos(b.hora_inicio));
    const ids = delDia.map((v) => v.id);
    const parada = [ORIGEN, ...ids, ORIGEN];
    const tramos: Tramo[] = [];
    for (let i = 1; i < parada.length; i++) tramos.push({ hasta: parada[i], km: km(parada[i - 1], parada[i]), minutos: viaje(parada[i - 1], parada[i]) });
    const kms = tramos.map((t) => t.km);
    const totalKm = kms.every((x) => x !== null) ? Math.round(kms.reduce((a, b) => a! + b!, 0)! * 10) / 10 : null;
    let trazado: Array<[number, number]> | null = null;
    if (conTrazado) {
      const pts = parada.map((id) => puntos[id]).filter((p): p is Punto => esPunto(p));
      trazado = await trazadoRuta(pts, depsRutas(ctx));
    }
    dias.push({ fecha, visitas: ids, tramos, km: totalKm, minutos: tramos.reduce((a, t) => a + t.minutos, 0), trazado });
  }
  return { dias, fuente, origen };
}

// ─── Reservar ───────────────────────────────────────────────────────────────
export interface DatosReserva {
  fecha: string;
  hora: string;
  tipo: string;
  nombre: string;
  telefono: string;
  email: string | null;
  direccion: string;
  poblacion: string;
  notas: string | null;
  presupuestoNumero?: string | null;
  origen: "web" | "panel";
  usuario?: string | null;
  /** Panel: guardar aunque no esté libre (cita fuera de franja o encima de otra). */
  forzar?: boolean;
  notasInternas?: string | null;
  clienteId?: string | null;
  proyectoId?: string | null;
  presupuestoWebId?: string | null;
}

export async function reservar(ctx: Contexto, cfg: ConfigVisitas, d: DatosReserva): Promise<{ id: string; referencia: string; google: string }> {
  const tipo = tipoDe(cfg, d.tipo);
  let punto: Punto | null = null;
  let etiqueta = "";
  if (d.forzar) {
    const lugar = await ubicar(ctx, d.direccion, d.poblacion);
    punto = lugar?.punto ?? null;
    etiqueta = lugar?.etiqueta ?? "";
  } else {
    const r = await huecos(ctx, cfg, { direccion: d.direccion, poblacion: d.poblacion, tipo: d.tipo, fecha: d.fecha, desdeHoy: d.origen === "panel" });
    if (!r.dias.some((x) => x.fecha === d.fecha && x.horas.includes(d.hora))) {
      throw new ErrorVisitas("Esa hora acaba de ocuparse. Elige otra, por favor.", 409);
    }
    punto = r.punto;
    etiqueta = r.etiqueta;
  }
  const { data, error } = await ctx.db.rpc("visitas_crear", {
    p_datos: {
      fecha: d.fecha, hora_inicio: d.hora, duracion_min: tipo.minutos, tipo_clave: tipo.clave, tipo_nombre: tipo.nombre,
      cliente_nombre: d.nombre, cliente_telefono: d.telefono, cliente_email: d.email, direccion: d.direccion, poblacion: d.poblacion,
      direccion_mapa: etiqueta || null, lat: punto?.lat ?? null, lng: punto?.lng ?? null, notas: d.notas, notas_internas: d.notasInternas ?? null,
      origen: d.origen, presupuesto_numero: d.presupuestoNumero ?? null, presupuesto_web_id: d.presupuestoWebId ?? null,
      cliente_id: d.clienteId ?? null, proyecto_id: d.proyectoId ?? null, forzar: Boolean(d.forzar),
    },
    p_usuario: d.usuario ?? null,
  });
  if (error) falla(error, "visitas_crear");
  if (data?.ok === false) throw new ErrorVisitas("Esa hora acaba de ocuparse. Elige otra, por favor.", 409);
  const google = await sincronizar(ctx, data.id);
  return { id: data.id, referencia: data.referencia, google };
}

// ─── Optimizar ──────────────────────────────────────────────────────────────
export interface DatosMensaje {
  nombre: string;
  fecha: string;
  horaActual: string;
  horaNueva: string;
  enlace: string;
  horasRespuesta: number;
  poblacion: string;
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export function fechaLarga(fecha: string): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`;
}
export const primerNombre = (n: string) => n.trim().split(/\s+/)[0] ?? n;

/** Mensaje de partida (si no hay IA o falla). */
export function mensajePlantilla(d: DatosMensaje): string {
  return `Hola ${primerNombre(d.nombre)}, te escribimos de ${NOMBRE_NEGOCIO}. Para organizar mejor la ruta del ${fechaLarga(d.fecha)}, ` +
    `¿te iría bien que la visita técnica fuera a las ${d.horaNueva} en vez de a las ${d.horaActual}? ` +
    `Acepta el cambio o quédate con tu hora aquí: ${d.enlace} . Si no nos dices nada en ${d.horasRespuesta} h, mantenemos tu hora de las ${d.horaActual}. ¡Gracias!`;
}

export const enlacePropuesta = async (ctx: Contexto, cfg: ConfigVisitas, id: string) =>
  `${cfg.web_url.replace(/\/+$/, "")}/visita/${await codigoPropuesta(id, ctx.sal)}`;

export interface ResultadoFranja {
  franja: { inicio: string; fin: string };
  resultado: "sin_cambios" | "propuesta" | "ya_optimizada" | "pocas" | "error";
  viajeActual?: number;
  viajeNuevo?: number;
  fuente?: FuenteMatriz;
  cambios?: Array<{ visita_id: string; referencia: string; cliente: string; poblacion: string; hora_actual: string; hora_nueva: string }>;
  orden?: Array<{ visita_id: string; referencia: string; cliente: string; poblacion: string; hora: string }>;
  propuestas?: number;
  enviadas?: number;
  error?: string;
}

/**
 * Optimiza las franjas de un día. `simular`: solo calcula (para enseñarlo en el panel). Si no, guarda la optimización
 * y las propuestas, redacta los mensajes y, con la API de WhatsApp y el envío automático, los manda.
 */
export async function optimizarFecha(ctx: Contexto, cfg: ConfigVisitas, fecha: string, op: { simular?: boolean; manual?: boolean } = {}): Promise<ResultadoFranja[]> {
  const franjas = franjasDe(fecha, cfg.franjas);
  if (!franjas.length) return [];
  const visitas = (await visitasEntre(ctx, fecha, fecha)).filter((v) => v.estado === "reservada" || v.estado === "hecha");
  const { data: hechas } = await ctx.db.from("visitas_optimizaciones").select("franja_inicio").eq("fecha", fecha);
  const yaHechas = new Set(((hechas ?? []) as Array<{ franja_inicio: string }>).map((h) => hm(h.franja_inicio)));
  const { data: abiertas } = await ctx.db.from("visitas_propuestas").select("visita_id")
    .in("visita_id", visitas.map((v) => v.id).concat("00000000-0000-0000-0000-000000000000")).eq("estado", "pendiente");
  const conPropuesta = new Set(((abiertas ?? []) as Array<{ visita_id: string }>).map((a) => a.visita_id));
  const ocupadosCal = (await ocupadosGoogle(ctx, cfg, fecha, fecha)).get(fecha) ?? [];
  const resultados: ResultadoFranja[] = [];

  for (const franja of franjas) {
    const base: ResultadoFranja = { franja: { inicio: franja.inicio, fin: franja.fin }, resultado: "sin_cambios" };
    const ini = aMinutos(franja.inicio);
    const fin = aMinutos(franja.fin);
    // La automática, una vez por franja. A mano se puede repetir, salvo con propuestas aún sin responder en la franja.
    const abiertaEnFranja = visitas.some((v) => conPropuesta.has(v.id) && aMinutos(v.hora_inicio) >= ini && aMinutos(v.hora_inicio) < fin);
    if (!op.simular && yaHechas.has(franja.inicio) && (!op.manual || abiertaEnFranja)) {
      resultados.push({ ...base, resultado: "ya_optimizada" });
      continue;
    }
    const dentro = visitas.filter((v) => {
      const s = aMinutos(v.hora_inicio);
      return v.estado === "reservada" && !conPropuesta.has(v.id) && s >= ini && s + v.duracion_min <= fin;
    });
    // Lo demás del día que cae en la franja no se mueve: cuenta como ocupado.
    const fijos: Ocupado[] = visitas.filter((v) => !dentro.includes(v)).map((v) => ({ inicio: aMinutos(v.hora_inicio), fin: aMinutos(v.hora_inicio) + v.duracion_min }));
    if (dentro.length < 2) {
      resultados.push({ ...base, resultado: "pocas" });
      if (!op.simular) await guardarOptimizacion(ctx, fecha, franja, "sin_cambios", null, null, null, { motivo: "menos de 2 visitas" }, op.manual);
      continue;
    }
    try {
      const puntos: Record<string, Punto | null> = { [ORIGEN]: { lat: cfg.origen_lat, lng: cfg.origen_lng } };
      for (const v of dentro) puntos[v.id] = puntoDe(v);
      const { viaje, fuente } = await crearViaje(puntos, depsRutas(ctx));
      const o = optimizarFranja({ franja, visitas: dentro.map(aVisitaDia), ocupados: [...ocupadosCal, ...fijos], margen: cfg.margen_minutos, viaje });
      const porId = new Map(dentro.map((v) => [v.id, v]));
      const r: ResultadoFranja = { ...base, fuente, viajeActual: o?.viajeActual, viajeNuevo: o?.viajeNuevo };
      if (o) {
        r.orden = o.orden.map((id) => ({ visita_id: id, referencia: porId.get(id)!.referencia, cliente: porId.get(id)!.cliente_nombre, poblacion: porId.get(id)!.poblacion, hora: aHora(o.horas[id]) }));
        r.cambios = o.cambios.map((id) => ({
          visita_id: id, referencia: porId.get(id)!.referencia, cliente: porId.get(id)!.cliente_nombre, poblacion: porId.get(id)!.poblacion,
          hora_actual: hm(porId.get(id)!.hora_inicio), hora_nueva: aHora(o.horas[id]),
        }));
      }
      if (!mereceLaPena(o, cfg.ahorro_minimo)) {
        r.resultado = "sin_cambios";
        if (!op.simular) await guardarOptimizacion(ctx, fecha, franja, "sin_cambios", r.viajeActual ?? null, r.viajeNuevo ?? null, fuente, { orden: r.orden ?? [] }, op.manual);
        resultados.push(r);
        continue;
      }
      r.resultado = "propuesta";
      if (op.simular) {
        resultados.push(r);
        continue;
      }
      const optId = await guardarOptimizacion(ctx, fecha, franja, "propuesta", o.viajeActual, o.viajeNuevo, fuente, { orden: r.orden, cambios: r.cambios }, op.manual);
      const envio = await crearPropuestas(ctx, cfg, optId, fecha, r.cambios!.map((c) => ({ visita: porId.get(c.visita_id)!, horaNueva: c.hora_nueva })));
      r.propuestas = envio.creadas;
      r.enviadas = envio.enviadas;
      resultados.push(r);
    } catch (e) {
      const m = (e as Error).message;
      console.error("[visitas] optimizar:", m);
      if (!op.simular) await guardarOptimizacion(ctx, fecha, franja, "error", null, null, null, { error: m.slice(0, 500) }, op.manual).catch(() => {});
      resultados.push({ ...base, resultado: "error", error: m });
    }
  }
  return resultados;
}

async function guardarOptimizacion(
  ctx: Contexto, fecha: string, franja: Franja, resultado: string, actual: number | null, nuevo: number | null,
  fuente: FuenteMatriz | null, detalle: Record<string, unknown>, manual?: boolean,
): Promise<string> {
  const { data, error } = await ctx.db.from("visitas_optimizaciones").upsert({
    fecha, franja_inicio: franja.inicio, franja_fin: franja.fin, resultado, viaje_actual: actual, viaje_nuevo: nuevo,
    fuente_rutas: fuente, detalle, manual: Boolean(manual), ejecutada_en: new Date().toISOString(),
  }, { onConflict: "fecha,franja_inicio" }).select("id").single();
  if (error) falla(error, "visitas_optimizaciones");
  return data.id as string;
}

async function crearPropuestas(
  ctx: Contexto, cfg: ConfigVisitas, optId: string, fecha: string, cambios: Array<{ visita: FilaVisita; horaNueva: string }>,
): Promise<{ creadas: number; enviadas: number }> {
  const caduca = new Date(ahoraDe(ctx).getTime() + cfg.horas_respuesta * 3_600_000);
  // No más tarde que el día anterior a la visita a las 20:00 (para que dé tiempo a avisar).
  const limite = new Date(`${sumarDias(fecha, -1)}T19:00:00Z`);
  const caducaEn = (caduca < limite ? caduca : limite).toISOString();
  const wa = configWhatsApp(ctx.env);
  let creadas = 0;
  let enviadas = 0;
  for (const c of cambios) {
    const { data, error } = await ctx.db.from("visitas_propuestas").insert({
      optimizacion_id: optId, visita_id: c.visita.id, hora_actual: hm(c.visita.hora_inicio), hora_propuesta: c.horaNueva, caduca_en: caducaEn,
    }).select("id").single();
    if (error) {
      console.error("[visitas] propuesta:", error.message);
      continue;
    }
    creadas++;
    const enlace = await enlacePropuesta(ctx, cfg, data.id);
    const datos: DatosMensaje = {
      nombre: c.visita.cliente_nombre, fecha, horaActual: hm(c.visita.hora_inicio), horaNueva: c.horaNueva, enlace,
      horasRespuesta: cfg.horas_respuesta, poblacion: c.visita.poblacion,
    };
    let mensaje = mensajePlantilla(datos);
    try {
      const ia = ctx.redactar ? await ctx.redactar(datos) : null;
      if (ia && ia.includes(enlace)) mensaje = ia;
    } catch (e) {
      console.warn("[visitas] IA del mensaje:", (e as Error).message);
    }
    const campos: Record<string, unknown> = { mensaje: mensaje.slice(0, 1500) };
    if (wa && cfg.envio_automatico && puedeTenerWhatsApp(c.visita.cliente_telefono)) {
      const r = await enviarPlantilla(wa, {
        telefono: c.visita.cliente_telefono, plantilla: cfg.whatsapp_plantilla, idioma: cfg.whatsapp_idioma,
        parametros: [primerNombre(c.visita.cliente_nombre), fechaLarga(fecha), datos.horaActual, datos.horaNueva, enlace],
      }, ctx.fetch);
      if (r.ok) {
        campos.enviada_por = "whatsapp_api";
        campos.enviada_en = new Date().toISOString();
        enviadas++;
      } else campos.envio_error = r.error.slice(0, 500);
    }
    await ctx.db.from("visitas_propuestas").update(campos).eq("id", data.id);
  }
  if (creadas) {
    await ctx.db.from("notificaciones_dashboard").insert({
      tipo: "visita_propuesta", titulo: "Propuestas de cambio de hora por la ruta",
      mensaje: `${fechaLarga(fecha)}: ${creadas} cliente(s) con una hora nueva propuesta` + (enviadas === creadas ? " (enviadas por WhatsApp)." : `. ${creadas - enviadas} por enviar desde el panel.`),
      referencia_tipo: "visita", origen: "visitas-programador", datos: { enlace: "/visitas?pestana=propuestas", fecha },
    });
  }
  return { creadas, enviadas };
}

// ─── Aplicar propuestas aceptadas ───────────────────────────────────────────
/**
 * Mueve las visitas cuyos clientes han aceptado. Una aceptada se aplica si, con las demás aceptadas también movidas
 * y el resto en su hora, llega a tiempo desde la anterior y a la siguiente (viaje + margen) y no pisa nada.
 */
export async function aplicarAceptadas(ctx: Contexto, cfg: ConfigVisitas, fecha: string): Promise<string[]> {
  const visitas = (await visitasEntre(ctx, fecha, fecha)).filter((v) => v.estado !== "cancelada");
  if (!visitas.length) return [];
  const { data, error } = await ctx.db.from("visitas_propuestas").select("id, visita_id, hora_actual, hora_propuesta")
    .in("visita_id", visitas.map((v) => v.id)).eq("estado", "aceptada").eq("aplicada", false).eq("sin_aplicar", false);
  if (error) falla(error, "visitas_propuestas");
  let candidatas = ((data ?? []) as Array<{ id: string; visita_id: string; hora_actual: string; hora_propuesta: string }>)
    .filter((p) => visitas.some((v) => v.id === p.visita_id && hm(v.hora_inicio) === hm(p.hora_actual)));
  if (!candidatas.length) return [];
  const puntos: Record<string, Punto | null> = {};
  for (const v of visitas) puntos[v.id] = puntoDe(v);
  const { viaje } = await crearViaje(puntos, depsRutas(ctx));
  const ocupados = (await ocupadosGoogle(ctx, cfg, fecha, fecha)).get(fecha) ?? [];

  for (let vuelta = 0; vuelta < 10; vuelta++) {
    const mover = new Map(candidatas.map((p) => [p.visita_id, aMinutos(p.hora_propuesta)]));
    const plan = visitas.map((v) => ({ id: v.id, inicio: mover.get(v.id) ?? aMinutos(v.hora_inicio), duracion: v.duracion_min })).sort((a, b) => a.inicio - b.inicio);
    const validas = candidatas.filter((p) => {
      const i = plan.findIndex((x) => x.id === p.visita_id);
      const yo = plan[i];
      const ant = plan[i - 1];
      const sig = plan[i + 1];
      if (ocupados.some((o) => yo.inicio < o.fin && yo.inicio + yo.duracion > o.inicio)) return false;
      if (ant && ant.inicio + ant.duracion + viaje(ant.id, yo.id) + cfg.margen_minutos > yo.inicio) return false;
      if (sig && yo.inicio + yo.duracion + viaje(yo.id, sig.id) + cfg.margen_minutos > sig.inicio) return false;
      return true;
    });
    if (validas.length === candidatas.length) break;
    candidatas = validas;
    if (!candidatas.length) return [];
  }
  const { error: e2 } = await ctx.db.rpc("visitas_aplicar_propuestas", { p_ids: candidatas.map((p) => p.id) });
  if (e2) falla(e2, "visitas_aplicar_propuestas");
  for (const p of candidatas) await sincronizar(ctx, p.visita_id);
  return candidatas.map((p) => p.id);
}

/** Texto y enlace de WhatsApp (wa.me) para enviar una propuesta a mano desde el panel. */
export async function envioManual(ctx: Contexto, cfg: ConfigVisitas, propuestaId: string): Promise<{ enlace: string; mensaje: string; whatsapp: string | null }> {
  const { data: p, error } = await ctx.db.from("visitas_propuestas").select("id, visita_id, hora_actual, hora_propuesta, mensaje").eq("id", propuestaId).maybeSingle();
  if (error) falla(error, "visitas_propuestas");
  if (!p) throw new ErrorVisitas("La propuesta ya no existe.", 404);
  const v = await leerVisita(ctx, p.visita_id);
  if (!v) throw new ErrorVisitas("La visita ya no existe.", 404);
  const enlace = await enlacePropuesta(ctx, cfg, p.id);
  const mensaje = p.mensaje && p.mensaje.includes(enlace) ? p.mensaje : mensajePlantilla({
    nombre: v.cliente_nombre, fecha: v.fecha, horaActual: hm(p.hora_actual), horaNueva: hm(p.hora_propuesta), enlace,
    horasRespuesta: cfg.horas_respuesta, poblacion: v.poblacion,
  });
  return { enlace, mensaje, whatsapp: enlaceWaMe(v.cliente_telefono, mensaje) };
}

/** Días que tocan optimizar hoy: el de dentro de `dias_optimizacion` (y, por si un día no corrió, los dos anteriores). */
export function fechasAOptimizar(cfg: ConfigVisitas, hoy: string): string[] {
  const objetivo = sumarDias(hoy, cfg.dias_optimizacion);
  return [sumarDias(objetivo, -2), sumarDias(objetivo, -1), objetivo].filter((f) => f > sumarDias(hoy, 1));
}
