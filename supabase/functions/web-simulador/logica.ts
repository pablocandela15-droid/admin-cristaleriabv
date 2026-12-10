// ============================================================================
//  web-simulador · lógica (sin Deno ni red: se prueba con vitest)
// ----------------------------------------------------------------------------
//  «Así quedará tu baño» de la web (cristaleriabv). PÚBLICA (verify_jwt = false,
//  CORS abierto sin credenciales).
//
//    POST { accion: "catalogo" }
//      → 200 { activo, modelos: [{ id, nombre, coleccion, proveedor, apertura, configuracion, ubicacion, perfileria,
//              guia_inferior, hojas, acabados, vidrios, fotos: [{ id, url, color, vidrio, ancho, alto }] }] }
//      Sin gasto. Los modelos salen de chat_fotos_conocimiento (los catálogos de Web › Simulador; vacío = todos).
//
//    POST { accion: "generar", foto: "data:image/jpeg;base64,…", ancho, alto, foto_id, acabado?, vidrio?, nota? }
//      → 200 { imagen: "data:image/jpeg;base64,…", modelo, aviso? }
//      → 200 { ok: false, motivo: "apagado" | "limite_ip" | "limite_dia" | "limite_gasto", mensaje }
//      → 422 { error, rechazada: true }   la foto no vale (no es un baño, sale gente, no hay ducha, modelo de bañera
//                                          en un plato…): no se gasta la imagen
//      → 400 / 413 / 502 { error }
//      Con `prueba: true` (botón «Probar» de Web › Simulador: JWT + «Editar» en Contenido) funciona aunque esté
//      apagado y sin límites, y admite `modelo` y `calidad` del formulario.
//
//    POST { accion: "vista" }   (solo servidor: cabecera x-ocr-secret; la lanza web_simulador_vistas_lanzar)
//      → 200 { ok: true, modelo, color, url, imagen }   genera la foto de catálogo en el siguiente color que falte
//      → 200 { ok: true, pendientes: 0 }                no falta ninguno (o los que faltan ya se están haciendo)
//      El catálogo incluye en cada modelo `vistas: [{ color, url, ancho, alto }]` con las ya hechas.
//
//  La foto del cliente no se guarda: va a OpenAI y la imagen vuelve al navegador. El gasto va a ia_uso (función
//  «web-simulador»): el análisis (modelo de visión) y la imagen, cada uno con su modelo.
// ============================================================================

import { esErrorDeModelo, esNombreDeModelo, parametrosChat } from "../_shared/modelo-funcion.ts";
import { motivoErrorOpenAI } from "../_shared/error-openai.ts";
import { AcumuladorUso, type OpcionesRegistro } from "../_shared/registrar-uso-ia.ts";
import {
  ESQUEMA_ESCENA, leerEscena, promptAcabado, promptEdicion, SISTEMA_ANALISIS, tamanoSalida, veredicto, type Escena, type ModeloSimulador,
} from "./prompt.ts";

export const FUNCION = "web-simulador";
export const MODELO_IMAGEN_POR_DEFECTO = "gpt-image-2.6-sunburst";
export const MODELO_ANALISIS = "gpt-5.4-mini";
export const CALIDADES = ["medium", "high", "xhigh", "max"] as const;
export type Calidad = (typeof CALIDADES)[number];
/** Tope de la foto en el cuerpo (data URL). El navegador la reduce antes a ~2.000 px. */
export const MAX_FOTO = 9_000_000;
export const MAX_NOTA = 200;
const TIEMPO_ANALISIS_MS = 30_000;
const TIEMPO_IMAGEN_MS = 140_000;
const OPENAI = "https://api.openai.com/v1";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

/** Una foto del catálogo (fila de chat_fotos_conocimiento) con su modelo. */
export interface FotoCatalogo {
  id: string;
  catalogo_id: string;
  url: string;
  color: string;
  vidrio: string;
  ancho: number | null;
  alto: number | null;
  orden: number;
  modelo: ModeloSimulador;
}

/** Foto de catálogo generada en otro color (tabla web_simulador_vistas). `url` solo con estado ok. */
export interface VistaColor {
  modelo_id: string;
  color: string;
  estado: "generando" | "ok" | "error";
  url: string | null;
  ancho: number | null;
  alto: number | null;
}

export interface DependenciasVistas {
  listar: () => Promise<VistaColor[]>;
  /** Coge (modelo, color) para generarlo; false si ya está hecho o se está haciendo. */
  reclamar: (modeloId: string, color: string, fotoOrigen: string) => Promise<boolean>;
  /** Guarda la foto (JPEG) y la marca ok; con `jpeg` null la marca error. Devuelve la URL pública o null. */
  guardar: (modeloId: string, color: string, jpeg: Uint8Array | null, tamano: { ancho: number; alto: number } | null, error: string | null) => Promise<string | null>;
}

export type Reserva =
  | { ok: true; id: number | null; modelo: string; calidad: string }
  | { ok: false; motivo: "apagado" | "limite_ip" | "limite_dia" | "limite_gasto" };

export interface DependenciasSimulador {
  clave: string;
  /** Modelo que mira la foto del cliente (Claude con ANTHROPIC_API_KEY; si no, MODELO_ANALISIS). La imagen la genera siempre OpenAI. */
  modeloAnalisis?: () => Promise<string>;
  fetch?: typeof fetch;
  ip: (req: Request) => string;
  sal: string;
  /** URL pública de la web (para descargar las fotos del catálogo, que son rutas /conocimiento/…). */
  urlWeb: string;
  autorizarPrueba: (req: Request) => Promise<{ ok: true; userId: string } | { ok: false; response: Response }>;
  estado: () => Promise<{ activo: boolean; catalogos: string[] }>;
  /** Fotos de los catálogos (todas las activas de las categorías de mamparas). */
  fotos: () => Promise<FotoCatalogo[]>;
  reservar: (ipHash: string, prueba: boolean) => Promise<Reserva>;
  marcar: (id: number, resultado: "error" | "rechazada") => Promise<void>;
  registrar: (uso: AcumuladorUso | AcumuladorUso[], opciones?: OpcionesRegistro) => Promise<void>;
  /** Llamadas de servidor (vistas por color): null si la cabecera x-ocr-secret es buena; si no, la respuesta de error. */
  autorizarServidor: (req: Request) => Response | null;
  vistas: DependenciasVistas;
}

const responder = (status: number, datos: unknown) =>
  new Response(JSON.stringify(datos), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const esObjeto = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const txt = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const RE_ID = /^[a-z0-9][a-z0-9-]{0,120}$/;
const RE_FOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

// ─── Catálogo ───────────────────────────────────────────────────────────────

/** Foto del catálogo a partir de una fila de chat_fotos_conocimiento. Sin atributos suficientes, null. */
export function fotoDeFila(f: Record<string, unknown>): FotoCatalogo | null {
  const a = esObjeto(f.atributos) ? f.atributos : {};
  const id = txt(f.id);
  const url = txt(f.imagen);
  const modeloId = txt(a.modelo_id);
  if (!RE_ID.test(id) || !url || !modeloId || !txt(a.apertura) || !txt(a.color)) return null;
  const lista = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length < 40) : []);
  const color = txt(a.color);
  const vidrio = txt(a.vidrio) || "transparente";
  const acabados = lista(a.acabados);
  const vidrios = lista(a.vidrios);
  return {
    id,
    catalogo_id: txt(f.catalogo_id),
    url,
    color,
    vidrio,
    ancho: typeof f.ancho === "number" ? f.ancho : null,
    alto: typeof f.alto === "number" ? f.alto : null,
    orden: typeof f.orden === "number" ? f.orden : 0,
    modelo: {
      id: `${txt(f.catalogo_id)}:${modeloId}`,
      nombre: txt(f.modelo) || modeloId,
      coleccion: txt(a.coleccion),
      proveedor: txt(f.proveedor),
      apertura: txt(a.apertura),
      configuracion: txt(a.configuracion),
      ubicacion: txt(a.ubicacion) || "ducha",
      perfileria: txt(a.perfileria),
      guia_inferior: typeof a.guia_inferior === "boolean" ? a.guia_inferior : null,
      hojas: txt(a.hojas),
      grosor_mm: txt(a.grosor_mm) || (typeof a.grosor_mm === "number" ? String(a.grosor_mm) : ""),
      alto_mm: typeof a.alto_mm === "number" ? a.alto_mm : null,
      a_medida: a.a_medida === true,
      acabados: acabados.includes(color) ? acabados : [color, ...acabados],
      vidrios: vidrios.includes(vidrio) ? vidrios : [vidrio, ...vidrios],
      ...(txt(a.extra) ? { extra: txt(a.extra) } : {}),
    },
  };
}

/** Fotos que se ofrecen con esos catálogos (vacío = todos). */
export const fotosOfrecidas = (fotos: FotoCatalogo[], catalogos: string[]) =>
  catalogos.length ? fotos.filter((f) => catalogos.includes(f.catalogo_id)) : fotos;

/** Lo que recibe la web: un elemento por modelo, con sus fotos (y las vistas por color hechas), en el orden del catálogo. */
export function catalogoParaWeb(fotos: FotoCatalogo[], vistas: VistaColor[] = []) {
  const porModelo = new Map<string, { m: ModeloSimulador; fotos: FotoCatalogo[] }>();
  for (const f of [...fotos].sort((a, b) => a.orden - b.orden)) {
    const g = porModelo.get(f.modelo.id);
    if (g) g.fotos.push(f);
    else porModelo.set(f.modelo.id, { m: f.modelo, fotos: [f] });
  }
  return [...porModelo.values()].map(({ m, fotos: fs }) => ({
    id: m.id, nombre: m.nombre, coleccion: m.coleccion, proveedor: m.proveedor, apertura: m.apertura, configuracion: m.configuracion,
    ubicacion: m.ubicacion, perfileria: m.perfileria, guia_inferior: m.guia_inferior, hojas: m.hojas, a_medida: m.a_medida,
    acabados: m.acabados, vidrios: m.vidrios,
    fotos: fs.map((f) => ({ id: f.id, url: f.url, color: f.color, vidrio: f.vidrio, ancho: f.ancho, alto: f.alto })),
    vistas: vistas
      .filter((v) => v.modelo_id === m.id && v.estado === "ok" && v.url && m.acabados.includes(v.color) && !fs.some((f) => f.color === v.color))
      .map((v) => ({ color: v.color, url: v.url!, ancho: v.ancho, alto: v.alto })),
  }));
}

/** Foto del modelo de la que se parte para otro color: la de vidrio transparente si la hay (se ve mejor el metal). */
const fotoOrigen = (fs: FotoCatalogo[]) => fs.find((f) => f.vidrio === "transparente") ?? fs[0];

/** Colores de cada modelo sin foto real ni vista hecha, en el orden del catálogo. */
export function vistasPendientes(fotos: FotoCatalogo[], vistas: VistaColor[]): { modelo: ModeloSimulador; color: string; origen: FotoCatalogo }[] {
  const porModelo = new Map<string, FotoCatalogo[]>();
  for (const f of [...fotos].sort((a, b) => a.orden - b.orden)) porModelo.set(f.modelo.id, [...(porModelo.get(f.modelo.id) ?? []), f]);
  const hechas = new Set(vistas.filter((v) => v.estado === "ok").map((v) => `${v.modelo_id}|${v.color}`));
  const fuera: { modelo: ModeloSimulador; color: string; origen: FotoCatalogo }[] = [];
  for (const fs of porModelo.values()) {
    const m = fs[0].modelo;
    for (const color of m.acabados) {
      if (!/^[a-z]{2,20}$/.test(color) || fs.some((f) => f.color === color) || hechas.has(`${m.id}|${color}`)) continue;
      fuera.push({ modelo: m, color, origen: fotoOrigen(fs) });
    }
  }
  return fuera;
}

// ─── Entrada ────────────────────────────────────────────────────────────────

export type EntradaGenerar = {
  foto: string; ancho: number; alto: number; fotoId: string; acabado: string | null; vidrio: string | null; nota: string;
  prueba: boolean; modelo: string | null; calidad: Calidad | null;
};

export function validarGenerar(c: Record<string, unknown>): { ok: true; e: EntradaGenerar } | { ok: false; error: string } {
  const foto = typeof c.foto === "string" ? c.foto : "";
  if (!foto) return { ok: false, error: "Falta la foto de tu baño." };
  if (foto.length > MAX_FOTO) return { ok: false, error: "La foto es demasiado grande." };
  if (!RE_FOTO.test(foto)) return { ok: false, error: "La foto tiene que ser JPG, PNG o WebP." };
  const ancho = Number(c.ancho);
  const alto = Number(c.alto);
  if (!Number.isFinite(ancho) || !Number.isFinite(alto) || ancho < 256 || alto < 256 || ancho > 8000 || alto > 8000) {
    return { ok: false, error: "La foto es demasiado pequeña: usa una de al menos 256 píxeles por lado." };
  }
  const fotoId = txt(c.foto_id);
  if (!RE_ID.test(fotoId)) return { ok: false, error: "Elige una mampara." };
  const opc = (v: unknown) => (typeof v === "string" && /^[a-z]{2,20}$/.test(v) ? v : null);
  const nota = typeof c.nota === "string"
    // deno-lint-ignore no-control-regex
    // eslint-disable-next-line no-control-regex
    ? c.nota.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NOTA)
    : "";
  const prueba = c.prueba === true;
  let modelo: string | null = null;
  let calidad: Calidad | null = null;
  if (prueba) {
    if (c.modelo !== undefined && c.modelo !== null) {
      if (!esNombreDeModelo(c.modelo) || !/^(gpt-image|chatgpt-image)/i.test(c.modelo as string)) return { ok: false, error: "El modelo de imagen no es válido." };
      modelo = (c.modelo as string).trim();
    }
    if (c.calidad !== undefined && c.calidad !== null) {
      if (!CALIDADES.includes(c.calidad as Calidad)) return { ok: false, error: "La calidad no es válida." };
      calidad = c.calidad as Calidad;
    }
  }
  return { ok: true, e: { foto, ancho, alto, fotoId, acabado: opc(c.acabado), vidrio: opc(c.vidrio), nota, prueba, modelo, calidad } };
}

/** Huella de la IP: HMAC-SHA256 con sal (64 hex). La IP no se guarda nunca. */
export async function huellaIp(ip: string, sal: string): Promise<string> {
  const clave = await crypto.subtle.importKey("raw", new TextEncoder().encode(sal || FUNCION), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", clave, new TextEncoder().encode(`${FUNCION}:${ip || "sin-ip"}`));
  return Array.from(new Uint8Array(firma), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ─── OpenAI ─────────────────────────────────────────────────────────────────

type Resultado<T> = { ok: true; datos: T } | { ok: false; status: number; cuerpo: string };

async function llamar<T>(f: typeof fetch, url: string, clave: string, cuerpo: unknown, ms: number): Promise<Resultado<T>> {
  const control = new AbortController();
  const t = setTimeout(() => control.abort(), ms);
  try {
    const res = await f(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${clave}`, "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
      signal: control.signal,
    });
    const crudo = await res.text();
    if (!res.ok) return { ok: false, status: res.status, cuerpo: crudo.slice(0, 2000) };
    return { ok: true, datos: JSON.parse(crudo) as T };
  } catch (e) {
    return { ok: false, status: 0, cuerpo: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(t);
  }
}

/** Cuerpo del análisis de la escena (chat/completions con visión y salida JSON estricta). */
export function cuerpoAnalisis(foto: string, modelo: string = MODELO_ANALISIS): Record<string, unknown> {
  const params = parametrosChat(modelo, 700, 0);
  if ("max_completion_tokens" in params) params.max_completion_tokens = 4000;
  if (/^gpt-5/i.test(modelo) && !("reasoning_effort" in params)) params.reasoning_effort = "low";
  return {
    model: modelo,
    ...params,
    response_format: { type: "json_schema", json_schema: { name: "escena", strict: true, schema: ESQUEMA_ESCENA } },
    messages: [
      { role: "system", content: SISTEMA_ANALISIS },
      { role: "user", content: [{ type: "text", text: "Customer photo:" }, { type: "image_url", image_url: { url: foto, detail: "low" } }] },
    ],
  };
}

/** Análisis de la escena. Si falla, null: la imagen se hace igual (sin la guía de ubicación). */
export async function analizarEscena(f: typeof fetch, clave: string, foto: string, uso: AcumuladorUso): Promise<Escena | null> {
  const r = await llamar<{ choices?: Array<{ message?: { content?: unknown } }>; usage?: unknown }>(
    f, `${OPENAI}/chat/completions`, clave, cuerpoAnalisis(foto, uso.modelo), TIEMPO_ANALISIS_MS,
  );
  if (!r.ok) {
    if (r.status) uso.sumar(null);
    console.error("[web-simulador] análisis", r.status, r.cuerpo.slice(0, 300));
    return null;
  }
  uso.sumar(r.datos.usage as never);
  const contenido = r.datos.choices?.[0]?.message?.content;
  return typeof contenido === "string" ? leerEscena(contenido) : null;
}

/** Foto del catálogo en data URL (la descarga de la web; OpenAI no siempre puede leer una URL de Vercel). */
export async function fotoReferencia(f: typeof fetch, urlWeb: string, ruta: string): Promise<string | null> {
  const url = /^https:\/\//.test(ruta) ? ruta : `${urlWeb.replace(/\/+$/, "")}${ruta}`;
  try {
    const res = await f(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const tipo = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!/^image\/(jpeg|png|webp)$/.test(tipo)) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 5_000_000) return null;
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${tipo};base64,${btoa(bin)}`;
  } catch {
    return null;
  }
}

export function cuerpoEdicion(modelo: string, calidad: string, prompt: string, imagenes: string[], size: string): Record<string, unknown> {
  return {
    model: modelo,
    prompt,
    images: imagenes.map((image_url) => ({ image_url })),
    size,
    quality: calidad,
    output_format: "jpeg",
    output_compression: 92,
    moderation: "auto",
    n: 1,
  };
}

type RespuestaImagen = { data?: Array<{ b64_json?: unknown }>; usage?: unknown };

/** La edición, con respaldo al modelo por defecto si el elegido no existe o no hay acceso. */
export async function editar(
  f: typeof fetch, clave: string, modelo: string, calidad: string, prompt: string, imagenes: string[], size: string, usos: AcumuladorUso[],
): Promise<Resultado<{ b64: string; modelo: string }>> {
  const intentar = async (m: string) => {
    const r = await llamar<RespuestaImagen>(f, `${OPENAI}/images/edits`, clave, cuerpoEdicion(m, calidad, prompt, imagenes, size), TIEMPO_IMAGEN_MS);
    let a = usos.find((u) => u.modelo === m);
    if (!a) usos.push((a = new AcumuladorUso(FUNCION, m, "otro")));
    if (r.ok) a.sumar(r.datos.usage as never);
    else a.marcarError();
    return r;
  };
  let r = await intentar(modelo);
  if (!r.ok && modelo !== MODELO_IMAGEN_POR_DEFECTO && esErrorDeModelo(r.status, r.cuerpo)) r = await intentar(MODELO_IMAGEN_POR_DEFECTO);
  if (!r.ok) return r;
  const b64 = r.datos.data?.[0]?.b64_json;
  if (typeof b64 !== "string" || b64.length < 1000) return { ok: false, status: 502, cuerpo: "OpenAI no ha devuelto imagen." };
  return { ok: true, datos: { b64, modelo: usos.at(-1)!.modelo } };
}

/** Mensaje para el cliente si OpenAI falla (sin detalles técnicos). */
export function mensajeFallo(status: number, cuerpo: string): string {
  if (/moderation|safety|content_policy/i.test(cuerpo)) return "No hemos podido usar esta foto. Prueba con otra foto del baño, sin personas.";
  if (status === 0) return "La imagen está tardando demasiado. Prueba otra vez en un momento.";
  return "No hemos podido hacer la imagen ahora mismo. Prueba otra vez en un momento.";
}

export const MENSAJES_LIMITE: Record<Exclude<Reserva, { ok: true }>["motivo"], string> = {
  apagado: "El simulador no está disponible ahora mismo. Pídenos presupuesto y te asesoramos.",
  limite_ip: "Has llegado al máximo de simulaciones de hoy. Si quieres ver más modelos, pídenos presupuesto y te enseñamos opciones.",
  limite_dia: "Hoy hemos tenido muchísimas simulaciones y hemos llegado al máximo. Prueba mañana o pídenos presupuesto.",
  limite_gasto: "El simulador está en pausa este mes. Pídenos presupuesto y te asesoramos.",
};

// ─── Petición ───────────────────────────────────────────────────────────────

export async function manejarSimulador(req: Request, deps: DependenciasSimulador): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return responder(405, { error: "Método no permitido." });

  let cuerpo: unknown;
  try {
    const crudo = await req.text();
    if (crudo.length > MAX_FOTO + 10_000) return responder(413, { error: "La foto es demasiado grande." });
    cuerpo = JSON.parse(crudo);
  } catch {
    return responder(400, { error: "La petición no es válida." });
  }
  if (!esObjeto(cuerpo)) return responder(400, { error: "La petición no es válida." });

  // ── Catálogo (sin gasto) ──
  if (cuerpo.accion === "catalogo") {
    try {
      const [estado, fotos] = await Promise.all([deps.estado(), deps.fotos()]);
      if (!estado.activo && cuerpo.prueba !== true) return responder(200, { activo: false, modelos: [] });
      const vistas = await deps.vistas.listar().catch((e) => {
        console.error("[web-simulador] vistas:", e instanceof Error ? e.message : e);
        return [] as VistaColor[];
      });
      return responder(200, { activo: estado.activo, modelos: catalogoParaWeb(fotosOfrecidas(fotos, estado.catalogos), vistas) });
    } catch (e) {
      console.error("[web-simulador] catálogo:", e instanceof Error ? e.message : e);
      return responder(200, { activo: false, modelos: [] });
    }
  }
  if (cuerpo.accion === "vista") return await generarVista(req, deps);
  if (cuerpo.accion !== "generar") return responder(400, { error: "La petición no es válida." });

  // ── Generar ──
  const v = validarGenerar(cuerpo);
  if (!v.ok) return responder(400, { error: v.error });
  const e = v.e;
  const f = deps.fetch ?? fetch;

  let ipHash: string;
  if (e.prueba) {
    const auth = await deps.autorizarPrueba(req);
    if (!auth.ok) return auth.response;
    ipHash = await huellaIp(`panel:${auth.userId}`, deps.sal);
  } else {
    ipHash = await huellaIp(deps.ip(req), deps.sal);
  }
  if (!deps.clave) {
    return e.prueba
      ? responder(503, { error: "Falta la clave de OpenAI (la imagen la genera OpenAI): añade el secreto OPENAI_API_KEY en Supabase (Edge Functions › Secrets)." })
      : responder(200, { ok: false, motivo: "apagado", mensaje: MENSAJES_LIMITE.apagado });
  }

  // La mampara elegida (de los catálogos que se ofrecen; en la prueba, de cualquiera).
  let todas: FotoCatalogo[];
  let catalogos: string[] = [];
  try {
    const [estado, fotos] = await Promise.all([deps.estado(), deps.fotos()]);
    todas = fotos;
    catalogos = estado.catalogos;
  } catch (err) {
    console.error("[web-simulador] fotos:", err instanceof Error ? err.message : err);
    return responder(503, { error: "No hemos podido cargar el catálogo. Prueba otra vez en un momento." });
  }
  const ofrecidas = e.prueba ? todas : fotosOfrecidas(todas, catalogos);
  const elegida = ofrecidas.find((x) => x.id === e.fotoId);
  if (!elegida) return responder(400, { error: "Esa mampara ya no está en el catálogo. Elige otra." });
  const m = elegida.modelo;
  const acabado = e.acabado && m.acabados.includes(e.acabado) ? e.acabado : elegida.color;
  const vidrio = e.vidrio && m.vidrios.includes(e.vidrio) ? e.vidrio : elegida.vidrio;

  let reserva: Reserva;
  try {
    reserva = await deps.reservar(ipHash, e.prueba);
  } catch (err) {
    console.error("[web-simulador] reservar:", err instanceof Error ? err.message : err);
    return responder(503, { error: "El simulador no responde ahora mismo. Prueba otra vez en un momento." });
  }
  if (!reserva.ok) return responder(200, { ok: false, motivo: reserva.motivo, mensaje: MENSAJES_LIMITE[reserva.motivo] });
  const marcar = async (r: "error" | "rechazada") => {
    if (reserva.ok && reserva.id !== null) await deps.marcar(reserva.id, r).catch(() => {});
  };

  const modeloAnalisis = await (deps.modeloAnalisis?.() ?? Promise.resolve(MODELO_ANALISIS)).catch(() => MODELO_ANALISIS);
  const usoAnalisis = new AcumuladorUso(FUNCION, modeloAnalisis, "vision");
  const usos: AcumuladorUso[] = [];
  const t0 = Date.now();
  try {
    // 1. ¿Vale la foto? ¿Dónde va la mampara? (En paralelo, las fotos del catálogo de ese modelo: hasta 3.)
    const refsFotos = [elegida, ...ofrecidas.filter((x) => x.modelo.id === m.id && x.id !== elegida.id)].slice(0, 3);
    const [escena, refs] = await Promise.all([
      analizarEscena(f, deps.clave, e.foto, usoAnalisis),
      Promise.all(refsFotos.map(async (x) => ({ x, data: await fotoReferencia(f, deps.urlWeb, x.url) }))),
    ]);
    const juicio = veredicto(escena, m);
    if (!juicio.ok) {
      await marcar("rechazada");
      return responder(422, { error: juicio.mensaje, rechazada: true });
    }
    const buenas = refs.filter((r) => r.data);
    if (!buenas.length) console.error("[web-simulador] sin foto de referencia para", elegida.id);

    // 2. La imagen.
    const modelo = e.modelo ?? reserva.modelo;
    const calidad = e.calidad ?? reserva.calidad;
    const prompt = promptEdicion(m, acabado, vidrio, buenas.map((r) => ({ color: r.x.color, vidrio: r.x.vidrio })), escena, e.nota);
    const r = await editar(f, deps.clave, modelo, calidad, prompt, [e.foto, ...buenas.map((b) => b.data!)], tamanoSalida(e.ancho, e.alto), usos);
    if (!r.ok) {
      console.error("[web-simulador] imagen", r.status, r.status ? motivoErrorOpenAI(r.status, r.cuerpo) : r.cuerpo);
      await marcar("error");
      return responder(502, { error: e.prueba && r.status ? motivoErrorOpenAI(r.status, r.cuerpo) : mensajeFallo(r.status, r.cuerpo) });
    }
    return responder(200, {
      imagen: `data:image/jpeg;base64,${r.datos.b64}`,
      modelo: r.datos.modelo,
      acabado,
      vidrio,
      ...(juicio.aviso ? { aviso: juicio.aviso } : {}),
      ...(e.prueba ? { prompt, escena, segundos: Math.round((Date.now() - t0) / 1000) } : {}),
    });
  } catch (err) {
    console.error("[web-simulador]", err instanceof Error ? err.message : err);
    usos.forEach((u) => u.marcarError());
    await marcar("error");
    return responder(502, { error: mensajeFallo(0, "") });
  } finally {
    await deps.registrar([usoAnalisis, ...usos], { disparador: e.prueba ? "prueba:panel" : "web", duracionMs: Date.now() - t0 }).catch(() => {});
  }
}

// ─── Vistas por color (servidor) ────────────────────────────────────────────

/** Genera la foto de catálogo del siguiente color que falte (una por llamada) y la guarda. */
export async function generarVista(req: Request, deps: DependenciasSimulador): Promise<Response> {
  const no = deps.autorizarServidor(req);
  if (no) return no;
  if (!deps.clave) return responder(503, { error: "Falta la clave de OpenAI." });
  const f = deps.fetch ?? fetch;

  let pendientes: ReturnType<typeof vistasPendientes>;
  try {
    const [estado, fotos, vistas] = await Promise.all([deps.estado(), deps.fotos(), deps.vistas.listar()]);
    pendientes = vistasPendientes(fotosOfrecidas(fotos, estado.catalogos), vistas);
  } catch (err) {
    console.error("[web-simulador] vista:", err instanceof Error ? err.message : err);
    return responder(503, { error: "No hemos podido cargar el catálogo." });
  }
  let elegida: (typeof pendientes)[number] | undefined;
  for (const p of pendientes) {
    if (await deps.vistas.reclamar(p.modelo.id, p.color, p.origen.id)) {
      elegida = p;
      break;
    }
  }
  if (!elegida) return responder(200, { ok: true, pendientes: 0 });
  const { modelo: m, color, origen } = elegida;

  const usos: AcumuladorUso[] = [];
  const t0 = Date.now();
  try {
    const ref = await fotoReferencia(f, deps.urlWeb, origen.url);
    if (!ref) {
      await deps.vistas.guardar(m.id, color, null, null, "No se ha podido descargar la foto del catálogo.");
      return responder(502, { error: "Sin foto de catálogo.", modelo: m.id, color });
    }
    const size = tamanoSalida(origen.ancho ?? 1024, origen.alto ?? 1536);
    const r = await editar(f, deps.clave, MODELO_IMAGEN_POR_DEFECTO, "high", promptAcabado(m, origen.color, color), [ref], size, usos);
    if (!r.ok) {
      const motivo = r.status ? motivoErrorOpenAI(r.status, r.cuerpo) : r.cuerpo;
      await deps.vistas.guardar(m.id, color, null, null, motivo);
      return responder(502, { error: motivo, modelo: m.id, color });
    }
    const bin = atob(r.datos.b64);
    const jpeg = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i);
    const [ancho, alto] = size.split("x").map(Number);
    const url = await deps.vistas.guardar(m.id, color, jpeg, { ancho, alto }, null);
    return responder(200, { ok: true, modelo: m.id, color, origen: origen.id, url, imagen: `data:image/jpeg;base64,${r.datos.b64}` });
  } catch (err) {
    const motivo = err instanceof Error ? err.message : String(err);
    console.error("[web-simulador] vista:", motivo);
    usos.forEach((u) => u.marcarError());
    await deps.vistas.guardar(m.id, color, null, null, motivo).catch(() => {});
    return responder(502, { error: motivo, modelo: m.id, color });
  } finally {
    await deps.registrar(usos, { disparador: "vistas", duracionMs: Date.now() - t0 }).catch(() => {});
  }
}
