// ============================================================================
//  ¿Llama el panel central de OficiosOsIA con la clave de servicio del proyecto?
// ----------------------------------------------------------------------------
//  El Super Admin se gestiona desde el panel de OficiosOsIA (Clientes › …): su
//  servidor guarda, cifrada, la clave secreta de este Supabase y llama a
//  algunas Edge Functions con ella en `Authorization: Bearer …`. Esa clave ya
//  da acceso total a la base de datos, así que no abre nada nuevo: solo deja
//  que esas funciones acepten a quien ya la tiene, igual que hoy aceptan la
//  service role (sync-google-reviews) o el secreto del cron.
//
//  Vale tanto la service role antigua (JWT, se compara con
//  SUPABASE_SERVICE_ROLE_KEY en tiempo constante) como una clave secreta nueva
//  (`sb_secret_…`): esa se comprueba preguntando a Auth admin de ESTE proyecto,
//  que solo responde 200 a una clave secreta válida. Falla cerrado.
//  Un JWT de usuario nunca pasa por aquí como servicio (no es igual a la
//  service role y no empieza por sb_secret_), y no se hace ninguna llamada.
// ============================================================================

import { tokenBearer } from "./autorizacion.ts";
import { compararTiempoConstante } from "./tiempo-constante.ts";

export interface DepsClaveServicio {
  env?: (nombre: string) => string | undefined;
  fetch?: typeof fetch;
}

function envDeDeno(nombre: string): string | undefined {
  return (globalThis as typeof globalThis & { Deno?: { env: { get(n: string): string | undefined } } }).Deno?.env.get(nombre);
}

export async function esClaveDeServicio(req: Request, deps: DepsClaveServicio = {}): Promise<boolean> {
  const env = deps.env ?? envDeDeno;
  const token = tokenBearer(req);
  if (!token) return false;
  const servicio = env("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (servicio && compararTiempoConstante(token, servicio)) return true;
  if (!/^sb_secret_[A-Za-z0-9_-]{20,200}$/.test(token)) return false;
  const base = (env("SUPABASE_URL") ?? "").replace(/\/+$/, "");
  if (!base) return false;
  try {
    const r = await (deps.fetch ?? fetch)(`${base}/auth/v1/admin/users?page=1&per_page=1`, {
      headers: { apikey: token, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    await r.body?.cancel().catch(() => undefined);
    return r.ok;
  } catch {
    return false;
  }
}
