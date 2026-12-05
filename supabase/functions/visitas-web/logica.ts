// ============================================================================
//  visitas-web · lógica (sin Deno: se prueba con vitest)
// ----------------------------------------------------------------------------
//  La web (cristaleriabv) reserva aquí las visitas técnicas y el cliente
//  responde a los cambios de hora. PÚBLICA (verify_jwt = false, CORS abierto
//  sin credenciales). Se defiende con el campo trampa `website`, la validación
//  de cada campo y límites por huella de IP (visitas_pasar_limite).
//
//    POST { accion: "config" }
//      → { activo, tipos: [{clave, nombre, minutos}], antelacion: {min, max} }
//    POST { accion: "huecos", direccion, poblacion, tipo }
//      → { dias: [{fecha, horas: ["08:00", …]}], direccion_mapa }
//    POST { accion: "ubicacion", lat, lng } → { direccion, poblacion }
//    POST { accion: "reservar", fecha, hora, tipo, nombre, telefono, email?, direccion, poblacion, notas?,
//           presupuesto?, consent: true, website? }
//      → { referencia, fecha, hora, tipo }   (409 si la hora se acaba de ocupar)
//    POST { accion: "propuesta", codigo }
//      → { estado, fecha, hora_actual, hora_propuesta, tipo, poblacion, nombre, caduca_en, aplicada }
//    POST { accion: "responder", codigo, acepta: boolean }
//      → { estado, aplicada, hora }
//  Errores: 4xx/5xx { error }. Con las reservas apagadas: 503 { error, apagado: true }.
// ============================================================================

import { esFecha, esHora } from "../_shared/visitas/horario.ts";
import { huellaIp, leerCodigo } from "../_shared/visitas/claves.ts";
import {
  aplicarAceptadas, depsRutas, ErrorVisitas, huecos, leerConfig, primerNombre, reservar, type ConfigVisitas, type Contexto,
} from "../_shared/visitas/servicio.ts";
import { direccionDe, esPunto } from "../_shared/visitas/rutas.ts";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

export const LIMITES = { huecos: 40, reservar: 5, responder: 20 } as const;
const MAX_CUERPO = 16 * 1024;

export const responder = (status: number, datos: unknown) =>
  new Response(JSON.stringify(datos), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

const esObjeto = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const texto = (v: unknown, max: number): string | null => {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t.length > max ? null : t;
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ReservaValidada = {
  fecha: string; hora: string; tipo: string; nombre: string; telefono: string; email: string | null;
  direccion: string; poblacion: string; notas: string | null; presupuesto: string | null;
};

export function validarReserva(c: Record<string, unknown>): { ok: true; datos: ReservaValidada } | { ok: false; error: string } {
  if (c.consent !== true) return { ok: false, error: "Debes aceptar la política de privacidad." };
  if (!esFecha(c.fecha) || !esHora(c.hora)) return { ok: false, error: "Elige el día y la hora de la visita." };
  if (typeof c.tipo !== "string" || !/^[a-z0-9_]{1,40}$/.test(c.tipo)) return { ok: false, error: "Elige el tipo de visita." };
  const nombre = texto(c.nombre, 120);
  if (!nombre || nombre.length < 2) return { ok: false, error: "Escribe tu nombre." };
  const telefono = texto(c.telefono, 30);
  if (!telefono || !/^[0-9+().\s-]+$/.test(telefono) || (telefono.match(/\d/g) ?? []).length < 9) return { ok: false, error: "El teléfono no es válido." };
  const email = texto(c.email, 200);
  if (email === null || (email && !EMAIL.test(email))) return { ok: false, error: "El email no es válido." };
  const direccion = texto(c.direccion, 250);
  if (!direccion || direccion.length < 3) return { ok: false, error: "Escribe la dirección de la visita (calle y número)." };
  const poblacion = texto(c.poblacion, 120);
  if (!poblacion || poblacion.length < 2) return { ok: false, error: "Escribe la población." };
  const notas = typeof c.notas === "string" ? c.notas.replace(/\r\n?/g, "\n").trim().slice(0, 1000) : "";
  const presupuesto = typeof c.presupuesto === "string" && /^[A-Za-z0-9-]{1,40}$/.test(c.presupuesto) ? c.presupuesto : null;
  return { ok: true, datos: { fecha: c.fecha, hora: c.hora, tipo: c.tipo, nombre, telefono, email: email || null, direccion, poblacion, notas: notas || null, presupuesto } };
}

export interface DependenciasWeb {
  ctx: Contexto;
  ip: (req: Request) => string;
  /** visitas_pasar_limite(huella, accion, max). */
  limite: (ipHash: string, accion: keyof typeof LIMITES, max: number) => Promise<boolean>;
}

export async function manejarVisitasWeb(req: Request, deps: DependenciasWeb): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return responder(405, { error: "Método no permitido." });
  const crudo = await req.text();
  if (crudo.length > MAX_CUERPO) return responder(413, { error: "La petición es demasiado grande." });
  let c: unknown;
  try {
    c = JSON.parse(crudo);
  } catch {
    return responder(400, { error: "La petición no es válida." });
  }
  if (!esObjeto(c)) return responder(400, { error: "La petición no es válida." });
  const ctx = deps.ctx;
  const pasar = async (accion: keyof typeof LIMITES) => deps.limite(await huellaIp(deps.ip(req), ctx.sal), accion, LIMITES[accion]);

  try {
    const cfg: ConfigVisitas = await leerConfig(ctx);
    const apagado = () => responder(503, { error: "Las reservas online no están disponibles ahora mismo. Escríbenos por WhatsApp.", apagado: true });

    switch (c.accion) {
      case "config":
        return responder(200, {
          activo: cfg.activo,
          tipos: cfg.activo ? cfg.tipos : [],
          antelacion: { min: cfg.antelacion_min_dias, max: cfg.antelacion_max_dias },
        });

      case "huecos": {
        if (!cfg.activo) return apagado();
        const direccion = texto(c.direccion, 250);
        const poblacion = texto(c.poblacion, 120);
        if (!direccion || direccion.length < 3 || !poblacion || poblacion.length < 2) return responder(400, { error: "Escribe la dirección y la población." });
        if (typeof c.tipo !== "string") return responder(400, { error: "Elige el tipo de visita." });
        if (!(await pasar("huecos"))) return responder(429, { error: "Demasiadas consultas seguidas. Espera un poco o escríbenos por WhatsApp." });
        const r = await huecos(ctx, cfg, { direccion, poblacion, tipo: c.tipo });
        return responder(200, { dias: r.dias, direccion_mapa: r.etiqueta });
      }

      case "ubicacion": {
        // «Usar mi ubicación»: de las coordenadas del móvil a calle y población (el cliente las puede corregir).
        if (!cfg.activo) return apagado();
        const p = { lat: Number(c.lat), lng: Number(c.lng) };
        if (!esPunto(p)) return responder(400, { error: "No hemos recibido tu ubicación." });
        if (!(await pasar("huecos"))) return responder(429, { error: "Demasiadas consultas seguidas. Espera un poco o escríbenos por WhatsApp." });
        const d = await direccionDe(p, depsRutas(ctx));
        if (!d) return responder(422, { error: "No hemos encontrado una dirección en tu ubicación. Escríbela a mano." });
        return responder(200, d);
      }

      case "reservar": {
        if (!cfg.activo) return apagado();
        // Campo trampa: si viene relleno, OK sin guardar nada.
        if (typeof c.website === "string" && c.website.trim()) return responder(200, { referencia: "VT-00000", fecha: c.fecha, hora: c.hora });
        const v = validarReserva(c);
        if (!v.ok) return responder(400, { error: v.error });
        if (!(await pasar("reservar"))) return responder(429, { error: "Has hecho varias reservas seguidas. Llámanos o escríbenos por WhatsApp." });
        const d = v.datos;
        const r = await reservar(ctx, cfg, {
          fecha: d.fecha, hora: d.hora, tipo: d.tipo, nombre: d.nombre, telefono: d.telefono, email: d.email, direccion: d.direccion,
          poblacion: d.poblacion, notas: d.notas, presupuestoNumero: d.presupuesto, origen: "web",
        });
        const tipo = cfg.tipos.find((t) => t.clave === d.tipo)!;
        return responder(200, { referencia: r.referencia, fecha: d.fecha, hora: d.hora, tipo: tipo.nombre, minutos: tipo.minutos });
      }

      case "propuesta":
      case "responder": {
        const id = await leerCodigo(c.codigo, ctx.sal);
        if (!id) return responder(404, { error: "El enlace no es válido. Revisa que esté completo o llámanos." });
        if (c.accion === "responder") {
          if (typeof c.acepta !== "boolean") return responder(400, { error: "Falta la respuesta." });
          if (!(await pasar("responder"))) return responder(429, { error: "Demasiados intentos. Espera un poco." });
          const { data, error } = await ctx.db.rpc("visitas_responder_propuesta", { p_id: id, p_acepta: c.acepta });
          if (error) throw new Error(error.message);
          if (data?.ok === false) return responder(404, { error: "Esta propuesta ya no existe." });
          if (data.estado === "aceptada" && !data.aplicada) await aplicarAceptadas(ctx, cfg, data.fecha);
        }
        return responder(200, await leerPropuesta(ctx, id));
      }

      default:
        return responder(400, { error: "Acción no válida." });
    }
  } catch (e) {
    if (e instanceof ErrorVisitas) return responder(e.estado, { error: e.message });
    console.error("[visitas-web]", (e as Error).message);
    return responder(500, { error: "No se ha podido completar. Inténtalo de nuevo o escríbenos por WhatsApp." });
  }
}

async function leerPropuesta(ctx: Contexto, id: string) {
  const { data: p, error } = await ctx.db.from("visitas_propuestas")
    .select("estado, aplicada, sin_aplicar, hora_actual, hora_propuesta, caduca_en, visitas_tecnicas(fecha, hora_inicio, tipo_nombre, poblacion, cliente_nombre, estado)")
    .eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!p) throw new ErrorVisitas("Esta propuesta ya no existe.", 404);
  const v = p.visitas_tecnicas as { fecha: string; hora_inicio: string; tipo_nombre: string; poblacion: string; cliente_nombre: string; estado: string };
  let estado = p.estado as string;
  if (estado === "pendiente" && Date.parse(p.caduca_en) <= (ctx.ahora ? ctx.ahora() : new Date()).getTime()) estado = "caducada";
  return {
    estado,
    aplicada: Boolean(p.aplicada),
    sin_aplicar: Boolean(p.sin_aplicar),
    fecha: v.fecha,
    hora: String(v.hora_inicio).slice(0, 5),
    hora_actual: String(p.hora_actual).slice(0, 5),
    hora_propuesta: String(p.hora_propuesta).slice(0, 5),
    tipo: v.tipo_nombre,
    poblacion: v.poblacion,
    nombre: primerNombre(v.cliente_nombre),
    caduca_en: p.caduca_en,
    cancelada: v.estado === "cancelada",
  };
}
