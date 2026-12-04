// ============================================================================
//  visitas-panel · lógica (sin Deno: se prueba con vitest)
// ----------------------------------------------------------------------------
//  Lo que hace el panel en Visitas técnicas y necesita el service role (para
//  que Google Calendar quede siempre al día). JWT + sección «visitas»:
//  «Ver» para consultar (estado, huecos, envio_manual) y «Editar» para el resto.
//
//    { accion: "estado" }                                  → conexiones y qué falta
//    { accion: "huecos", direccion, poblacion, tipo, fecha?, excluir? }
//    { accion: "crear", fecha, hora, tipo, nombre, telefono, email?, direccion, poblacion, notas?, notas_internas?,
//      forzar?, presupuesto_web_id?, cliente_id?, proyecto_id? }
//    { accion: "editar", id, cambios: { fecha?, hora?, tipo?, nombre?, telefono?, email?, direccion?, poblacion?,
//      notas?, estado?, motivo? }, forzar? }
//    { accion: "sincronizar", id? }                        → reintenta Google (una o las pendientes)
//    { accion: "optimizar", fecha, simular? }              → orden más corto (simular = solo calcular)
//    { accion: "ruta", desde, hasta, trazado? }            → km y minutos entre visitas de cada día (y su trazado)
//    { accion: "envio_manual", propuesta_id }              → { enlace, mensaje, whatsapp }
//    { accion: "marcar_enviada", propuesta_id }
//    { accion: "anular_propuesta", propuesta_id }
//    { accion: "google_conectar", volver_a }               → { url } (pantalla de permiso de Google)
//    { accion: "google_desconectar" }
// ============================================================================

import { esFecha, esHora } from "../_shared/visitas/horario.ts";
import { aleatorio, sha256Hex } from "../_shared/visitas/claves.ts";
import { appGoogle, urlAutorizacion } from "../_shared/visitas/google-calendar.ts";
import { configWhatsApp } from "../_shared/visitas/whatsapp.ts";
import { panelPermitido } from "../_shared/rrss/config.ts";
import {
  envioManual, ErrorVisitas, huecos, leerConfig, leerVisita, optimizarFecha, reservar, rutasDias, sincronizar, sincronizarPendientes,
  tipoDe, ubicar, type Contexto,
} from "../_shared/visitas/servicio.ts";
import { validarReserva } from "../visitas-web/logica.ts";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const responder = (status: number, datos: unknown) =>
  new Response(JSON.stringify(datos), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

const SOLO_VER = new Set(["estado", "huecos", "envio_manual", "ruta"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const esObjeto = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const uuidO = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);

export interface DependenciasPanel {
  ctx: Contexto;
  autorizar: (req: Request, modo: "view" | "edit") => Promise<{ ok: true; userId: string } | { ok: false; response: Response }>;
  /** URL de vuelta del OAuth de Google (la función visitas-google-oauth). */
  redirectUri: string;
}

export async function manejarVisitasPanel(req: Request, deps: DependenciasPanel): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return responder(405, { error: "Método no permitido." });
  let c: unknown;
  try {
    c = await req.json();
  } catch {
    return responder(400, { error: "La petición no es válida." });
  }
  if (!esObjeto(c) || typeof c.accion !== "string") return responder(400, { error: "La petición no es válida." });
  const auth = await deps.autorizar(req, SOLO_VER.has(c.accion) ? "view" : "edit");
  if (!auth.ok) return auth.response;
  const ctx = deps.ctx;
  const env = ctx.env;

  try {
    const cfg = await leerConfig(ctx);
    switch (c.accion) {
      case "estado": {
        const { data: g } = await ctx.db.from("visitas_google").select("conectado, email, conectado_en, comprobado_en, error").eq("id", 1).maybeSingle();
        const { count } = await ctx.db.from("visitas_tecnicas").select("id", { count: "exact", head: true }).in("google_estado", ["pendiente", "error"]);
        return responder(200, {
          google: { app: Boolean(appGoogle(env)), ...(g ?? { conectado: false }), redirect_uri: deps.redirectUri, pendientes: count ?? 0 },
          whatsapp_api: Boolean(configWhatsApp(env)),
          rutas: (env("ORS_API_KEY") ?? "").trim() ? "ors" : "osrm",
          ia: Boolean((env("OPENAI_API_KEY") ?? "").trim()),
        });
      }

      case "huecos": {
        if (typeof c.direccion !== "string" || typeof c.poblacion !== "string" || typeof c.tipo !== "string") return responder(400, { error: "Falta la dirección, la población o el tipo." });
        if (c.fecha !== undefined && !esFecha(c.fecha)) return responder(400, { error: "Fecha no válida." });
        const r = await huecos(ctx, cfg, {
          direccion: c.direccion.slice(0, 250), poblacion: c.poblacion.slice(0, 120), tipo: c.tipo, desdeHoy: true,
          fecha: c.fecha as string | undefined, excluir: uuidO(c.excluir) ?? undefined,
        });
        return responder(200, { dias: r.dias, direccion_mapa: r.etiqueta, fuente: r.fuente });
      }

      case "crear": {
        const v = validarReserva({ ...c, consent: true });
        if (!v.ok) return responder(400, { error: v.error });
        const d = v.datos;
        const r = await reservar(ctx, cfg, {
          fecha: d.fecha, hora: d.hora, tipo: d.tipo, nombre: d.nombre, telefono: d.telefono, email: d.email, direccion: d.direccion,
          poblacion: d.poblacion, notas: d.notas, origen: "panel", usuario: auth.userId, forzar: c.forzar === true,
          notasInternas: typeof c.notas_internas === "string" ? c.notas_internas.slice(0, 2000) : null,
          presupuestoWebId: uuidO(c.presupuesto_web_id), clienteId: uuidO(c.cliente_id), proyectoId: uuidO(c.proyecto_id),
        });
        return responder(200, r);
      }

      case "editar":
        return responder(200, await editar(ctx, c, cfg));

      case "sincronizar": {
        const id = uuidO(c.id);
        if (id) return responder(200, { resultado: await sincronizar(ctx, id) });
        return responder(200, { resultado: await sincronizarPendientes(ctx, 50) });
      }

      case "optimizar": {
        if (!esFecha(c.fecha)) return responder(400, { error: "Elige el día." });
        return responder(200, { franjas: await optimizarFecha(ctx, cfg, c.fecha, { simular: c.simular === true, manual: true }) });
      }

      case "ruta": {
        if (!esFecha(c.desde) || !esFecha(c.hasta) || c.hasta < c.desde) return responder(400, { error: "Elige las fechas." });
        const dias = (Date.parse(`${c.hasta}T12:00:00Z`) - Date.parse(`${c.desde}T12:00:00Z`)) / 86_400_000;
        if (dias > 42) return responder(400, { error: "Como mucho seis semanas." });
        // El trazado por carretera (una llamada a OSRM por día) solo para una semana como mucho.
        return responder(200, await rutasDias(ctx, cfg, c.desde, c.hasta, c.trazado === true && dias <= 7));
      }

      case "envio_manual": {
        const id = uuidO(c.propuesta_id);
        if (!id) return responder(400, { error: "Falta la propuesta." });
        return responder(200, await envioManual(ctx, cfg, id));
      }

      case "marcar_enviada":
      case "anular_propuesta": {
        const id = uuidO(c.propuesta_id);
        if (!id) return responder(400, { error: "Falta la propuesta." });
        const campos = c.accion === "marcar_enviada"
          ? { enviada_por: "manual", enviada_en: new Date().toISOString(), envio_error: null }
          : { estado: "anulada" };
        const q = ctx.db.from("visitas_propuestas").update(campos).eq("id", id);
        const { error } = await (c.accion === "anular_propuesta" ? q.eq("estado", "pendiente") : q);
        if (error) throw new Error(error.message);
        return responder(200, { ok: true });
      }

      case "google_conectar": {
        const app = appGoogle(env);
        if (!app) return responder(400, { error: "Falta configurar la app de Google (GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET)." });
        const panel = panelPermitido(typeof c.volver_a === "string" ? c.volver_a : null, env);
        if (!panel) return responder(400, { error: "Este panel no está en la lista de paneles permitidos (PANEL_URL / PANEL_URL_DEMO)." });
        const state = aleatorio(32);
        const { error } = await ctx.db.from("visitas_oauth_estados").insert({ hash: await sha256Hex(state), usuario_id: auth.userId, volver_a: panel });
        if (error) throw new Error(error.message);
        return responder(200, { url: urlAutorizacion(app, deps.redirectUri, state) });
      }

      case "google_desconectar": {
        await ctx.db.from("visitas_google_tokens").update({ refresh_token: null, actualizado_en: new Date().toISOString() }).eq("id", 1);
        await ctx.db.from("visitas_google").update({ conectado: false, email: null, error: null, actualizado_en: new Date().toISOString() }).eq("id", 1);
        return responder(200, { ok: true });
      }

      default:
        return responder(400, { error: "Acción no válida." });
    }
  } catch (e) {
    if (e instanceof ErrorVisitas) return responder(e.estado, { error: e.message });
    console.error("[visitas-panel]", (e as Error).message);
    return responder(500, { error: `No se ha podido completar: ${(e as Error).message}`.slice(0, 300) });
  }
}

const ESTADOS = new Set(["reservada", "hecha", "cancelada", "no_presentado"]);

async function editar(ctx: Contexto, c: Record<string, unknown>, cfg: Awaited<ReturnType<typeof leerConfig>>) {
  const id = uuidO(c.id);
  if (!id || !esObjeto(c.cambios)) throw new ErrorVisitas("Falta la visita o los cambios.");
  const v = await leerVisita(ctx, id);
  if (!v) throw new ErrorVisitas("La visita ya no existe.", 404);
  const k = c.cambios;
  const campos: Record<string, unknown> = {};
  const txt = (x: unknown, max: number, min = 1) => {
    if (typeof x !== "string") throw new ErrorVisitas("Hay un dato no válido.");
    const t = x.replace(/\s+/g, " ").trim();
    if (t.length < min || t.length > max) throw new ErrorVisitas("Hay un dato demasiado corto o largo.");
    return t;
  };
  if (k.nombre !== undefined) campos.cliente_nombre = txt(k.nombre, 120, 2);
  if (k.telefono !== undefined) campos.cliente_telefono = txt(k.telefono, 30, 6);
  if (k.email !== undefined) campos.cliente_email = k.email ? txt(k.email, 200) : null;
  if (k.notas !== undefined) campos.notas = k.notas ? String(k.notas).trim().slice(0, 1000) : null;
  if (k.direccion !== undefined) campos.direccion = txt(k.direccion, 250, 3);
  if (k.poblacion !== undefined) campos.poblacion = txt(k.poblacion, 120, 2);
  if (k.estado !== undefined) {
    if (typeof k.estado !== "string" || !ESTADOS.has(k.estado)) throw new ErrorVisitas("Estado no válido.");
    campos.estado = k.estado;
    if (k.estado === "cancelada") campos.motivo_cancelacion = typeof k.motivo === "string" ? k.motivo.slice(0, 500) : null;
  }
  if (k.tipo !== undefined) {
    const t = tipoDe(cfg, String(k.tipo));
    campos.tipo_clave = t.clave;
    campos.tipo_nombre = t.nombre;
    campos.duracion_min = t.minutos;
  }
  if (k.fecha !== undefined) {
    if (!esFecha(k.fecha)) throw new ErrorVisitas("Fecha no válida.");
    campos.fecha = k.fecha;
  }
  if (k.hora !== undefined) {
    if (!esHora(k.hora)) throw new ErrorVisitas("Hora no válida.");
    campos.hora_inicio = k.hora;
  }
  const direccion = (campos.direccion as string) ?? v.direccion;
  const poblacion = (campos.poblacion as string) ?? v.poblacion;
  if (campos.direccion !== undefined || campos.poblacion !== undefined) {
    const lugar = await ubicar(ctx, direccion, poblacion);
    campos.lat = lugar?.punto.lat ?? null;
    campos.lng = lugar?.punto.lng ?? null;
    campos.direccion_mapa = lugar?.etiqueta?.slice(0, 400) ?? null;
  }
  const mueve = campos.fecha !== undefined || campos.hora_inicio !== undefined || campos.tipo_clave !== undefined || campos.lat !== undefined;
  if (mueve && (campos.estado ?? v.estado) === "reservada" && c.forzar !== true) {
    const fecha = (campos.fecha as string) ?? v.fecha;
    const hora = ((campos.hora_inicio as string) ?? v.hora_inicio).slice(0, 5);
    const r = await huecos(ctx, cfg, { direccion, poblacion, tipo: (campos.tipo_clave as string) ?? v.tipo_clave, fecha, desdeHoy: true, excluir: id });
    if (!r.dias.some((d) => d.fecha === fecha && d.horas.includes(hora))) {
      throw new ErrorVisitas("A esa hora no da tiempo (choca con otra visita, con el calendario o con el viaje). Marca «Guardar igualmente» si quieres forzarla.", 409);
    }
  }
  if (!Object.keys(campos).length) return { ok: true, google: v.google_estado };
  const { error } = await ctx.db.from("visitas_tecnicas").update(campos).eq("id", id);
  if (error) throw new Error(error.message);
  // Si se mueve a mano, la propuesta que tuviera abierta ya no vale.
  if (mueve || campos.estado === "cancelada") {
    await ctx.db.from("visitas_propuestas").update({ estado: "anulada" }).eq("visita_id", id).eq("estado", "pendiente");
  }
  return { ok: true, google: await sincronizar(ctx, id) };
}
