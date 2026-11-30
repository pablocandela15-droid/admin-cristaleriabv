// ============================================================================
//  visitas-google-oauth · vuelta de «Conectar Google Calendar» (sin Deno: vitest)
// ----------------------------------------------------------------------------
//    GET ${SUPABASE_URL}/functions/v1/visitas-google-oauth?code=…&state=…  (o ?error=…)
//  Es la «URI de redirección autorizada» del cliente OAuth de Google. Pública
//  (verify_jwt = false): la abre el navegador al volver de Google. La protege
//  el state aleatorio de un solo uso (visitas_oauth_estados, solo su sha256,
//  15 minutos), creado por visitas-panel para alguien con «Editar» en visitas.
//  El refresh token se guarda CIFRADO; vuelve al panel con
//  /visitas?pestana=ajustes&google=ok|cancelada|error.
// ============================================================================
import { sha256Hex, cifrar } from "../_shared/visitas/claves.ts";
import { canjearCodigo, ErrorCalendar, type AppGoogle } from "../_shared/visitas/google-calendar.ts";
import type { Db } from "../_shared/visitas/servicio.ts";

export interface DependenciasOauth {
  db: Db;
  app: AppGoogle | null;
  claveTokens: string;
  redirectUri: string;
  panelPorDefecto: string;
  fetch?: typeof fetch;
}

const RE_STATE = /^[A-Za-z0-9_-]{32,128}$/;

function volver(panel: string, resultado: string): Response {
  const u = new URL("/visitas", panel);
  u.searchParams.set("pestana", "ajustes");
  u.searchParams.set("google", resultado);
  return new Response(null, { status: 302, headers: { Location: u.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

export async function manejarOauthGoogle(req: Request, d: DependenciasOauth): Promise<Response> {
  if (req.method !== "GET") return new Response("Método no permitido", { status: 405 });
  const url = new URL(req.url);
  const state = url.searchParams.get("state") ?? "";
  if (!RE_STATE.test(state)) return volver(d.panelPorDefecto, "caducado");
  const hash = await sha256Hex(state);
  const { data: est } = await d.db.from("visitas_oauth_estados").select("usuario_id, volver_a, caduca_en, usado_en").eq("hash", hash).maybeSingle();
  if (!est || est.usado_en || Date.parse(est.caduca_en) <= Date.now()) return volver(d.panelPorDefecto, "caducado");
  await d.db.from("visitas_oauth_estados").update({ usado_en: new Date().toISOString() }).eq("hash", hash);
  const panel = est.volver_a as string;

  const code = url.searchParams.get("code") ?? "";
  if (url.searchParams.get("error") || !code) return volver(panel, "cancelada");
  if (!d.app || code.length > 2048) return volver(panel, "error");
  try {
    const r = await canjearCodigo(d.app, code, d.redirectUri, d.fetch);
    const cifrado = await cifrar(r.refreshToken, d.claveTokens);
    const ahora = new Date().toISOString();
    const { error: e1 } = await d.db.from("visitas_google_tokens").update({ refresh_token: cifrado, actualizado_en: ahora }).eq("id", 1);
    if (e1) throw new Error(e1.message);
    await d.db.from("visitas_google").update({
      conectado: true, email: r.email, conectado_en: ahora, conectado_por: est.usuario_id, comprobado_en: ahora, error: null, actualizado_en: ahora,
    }).eq("id", 1);
    // Las visitas que estaban «sin conexión» pasan a pendientes: el programador las sube al calendario.
    await d.db.from("visitas_tecnicas").update({ google_estado: "pendiente", google_intentos: 0 }).eq("google_estado", "sin_conexion");
    return volver(panel, "ok");
  } catch (e) {
    const m = e instanceof ErrorCalendar ? e.message : "No se pudo completar la conexión con Google.";
    console.error("[visitas-google-oauth]", (e as Error).message);
    await d.db.from("visitas_google").update({ error: m.slice(0, 500), actualizado_en: new Date().toISOString() }).eq("id", 1);
    return volver(panel, "error");
  }
}
