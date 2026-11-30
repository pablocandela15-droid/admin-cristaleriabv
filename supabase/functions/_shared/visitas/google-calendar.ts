// ============================================================================
//  Visitas técnicas · Google Calendar de la cristalería (sin Deno: fetch inyectable)
// ----------------------------------------------------------------------------
//  OAuth con la misma app de Google que Facturas (GOOGLE_CLIENT_ID y
//  GOOGLE_CLIENT_SECRET), pero con su propio permiso: la cuenta de la
//  cristalería lo da una vez con «Conectar Google Calendar» en el panel y el
//  refresh token se guarda CIFRADO en la base (visitas_google_tokens, solo
//  service role). Alcance mínimo: calendar.events (ver, crear y cambiar
//  eventos) y el email de la cuenta, para enseñarlo en el panel.
//
//   · Cada visita es un evento con extendedProperties.private.visita_id: así se
//     distinguen de lo que el jefe apunta a mano, que bloquea esas horas.
//   · Los eventos marcados como «Disponible» (transparentes) o rechazados no
//     bloquean nada.
//   · Nunca se registra ni se devuelve un token.
// ============================================================================

import { partesMadrid, type Ocupado } from "./horario.ts";

export const ALCANCES_CALENDAR = ["openid", "email", "https://www.googleapis.com/auth/calendar.events"];
export const URL_AUTORIZAR = "https://accounts.google.com/o/oauth2/v2/auth";
export const URL_TOKEN = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";
export const ZONA = "Europe/Madrid";

export class ErrorCalendar extends Error {
  override readonly name = "ErrorCalendar";
  constructor(mensaje: string, readonly estado = 0, readonly motivo: "sin_conexion" | "token" | "permiso" | "respuesta" | "red" = "respuesta") {
    super(mensaje);
  }
}

export interface AppGoogle {
  clientId: string;
  clientSecret: string;
}

export function appGoogle(env: (n: string) => string | undefined): AppGoogle | null {
  const clientId = (env("GOOGLE_CLIENT_ID") ?? "").trim();
  const clientSecret = (env("GOOGLE_CLIENT_SECRET") ?? "").trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

async function detalle(r: Response): Promise<string> {
  const t = await r.text().catch(() => "");
  try {
    const j = JSON.parse(t) as { error?: string | { message?: string }; error_description?: string };
    if (typeof j.error === "string") return `${j.error}${j.error_description ? `: ${j.error_description}` : ""}`.slice(0, 300);
    if (j.error?.message) return j.error.message.slice(0, 300);
  } catch {
    /* no es JSON */
  }
  return t.replace(/\s+/g, " ").slice(0, 200);
}

export function urlAutorizacion(app: AppGoogle, redirectUri: string, state: string): string {
  const u = new URL(URL_AUTORIZAR);
  u.searchParams.set("client_id", app.clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", ALCANCES_CALENDAR.join(" "));
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("state", state);
  return u.toString();
}

/** Email del id_token (sin verificar la firma: viene directo de Google por HTTPS y solo se enseña en el panel). */
export function emailDeIdToken(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const parte = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const j = JSON.parse(atob(parte + "=".repeat((4 - (parte.length % 4)) % 4))) as { email?: unknown };
    return typeof j.email === "string" ? j.email.slice(0, 200) : null;
  } catch {
    return null;
  }
}

/** Cambia el `code` de la vuelta del OAuth por el refresh token. */
export async function canjearCodigo(
  app: AppGoogle,
  code: string,
  redirectUri: string,
  f: typeof fetch = fetch,
): Promise<{ refreshToken: string; email: string | null; alcances: string[] }> {
  const r = await f(URL_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  });
  if (!r.ok) throw new ErrorCalendar(`Google no aceptó el permiso: ${await detalle(r)}`, r.status, "token");
  const j = (await r.json()) as { refresh_token?: string; id_token?: string; scope?: string };
  if (!j.refresh_token) throw new ErrorCalendar("Google no devolvió el permiso permanente. Quita el acceso de la app en tu cuenta de Google y vuelve a conectar.", 400, "token");
  const alcances = (j.scope ?? "").split(" ").filter(Boolean);
  if (!alcances.includes("https://www.googleapis.com/auth/calendar.events")) {
    throw new ErrorCalendar("Falta marcar el permiso del calendario en la pantalla de Google. Vuelve a conectar y marca todas las casillas.", 400, "permiso");
  }
  return { refreshToken: j.refresh_token, email: emailDeIdToken(j.id_token), alcances };
}

export interface EventoGoogle {
  id: string;
  status?: string;
  summary?: string;
  transparency?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: Array<{ self?: boolean; responseStatus?: string }>;
  extendedProperties?: { private?: Record<string, string> };
}

export interface DatosEvento {
  visitaId: string;
  fecha: string;
  inicio: string; // "08:30"
  fin: string;
  titulo: string;
  descripcion: string;
  lugar: string;
}

export class ClienteCalendar {
  private token: { valor: string; caduca: number } | null = null;
  private readonly f: typeof fetch;

  constructor(private readonly app: AppGoogle, private readonly refreshToken: string, readonly calendarioId = "primary", f?: typeof fetch) {
    this.f = f ?? fetch;
  }

  private async acceso(): Promise<string> {
    if (this.token && this.token.caduca > Date.now() + 60_000) return this.token.valor;
    let r: Response;
    try {
      r = await this.f(URL_TOKEN, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: this.app.clientId, client_secret: this.app.clientSecret, refresh_token: this.refreshToken, grant_type: "refresh_token" }),
      });
    } catch (e) {
      throw new ErrorCalendar(`No se pudo contactar con Google: ${(e as Error).message}`, 0, "red");
    }
    if (!r.ok) {
      const d = await detalle(r);
      throw new ErrorCalendar(
        d.includes("invalid_grant") ? "El permiso de Google Calendar ha caducado o se ha quitado. Vuelve a conectar." : `Google rechazó el permiso: ${d}`,
        r.status,
        "token",
      );
    }
    const j = (await r.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new ErrorCalendar("Google no devolvió el token de acceso.", r.status, "token");
    this.token = { valor: j.access_token, caduca: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return j.access_token;
  }

  private async api(ruta: string, init: RequestInit = {}): Promise<unknown> {
    const token = await this.acceso();
    let r: Response;
    try {
      r = await this.f(`${API}${ruta}`, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    } catch (e) {
      throw new ErrorCalendar(`No se pudo contactar con Google Calendar: ${(e as Error).message}`, 0, "red");
    }
    if (r.status === 204) return null;
    if (r.status === 404 || r.status === 410) return { __noExiste: true };
    if (!r.ok) throw new ErrorCalendar(`Google Calendar: ${await detalle(r)}`, r.status, r.status === 403 ? "permiso" : r.status === 401 ? "token" : "respuesta");
    return r.json();
  }

  private ruta(sufijo = "") {
    return `/calendars/${encodeURIComponent(this.calendarioId)}/events${sufijo}`;
  }

  /** Eventos entre dos fechas (AAAA-MM-DD, la última incluida), con las repeticiones ya expandidas. */
  async eventos(desde: string, hasta: string): Promise<EventoGoogle[]> {
    const todos: EventoGoogle[] = [];
    let pagina: string | undefined;
    // timeMin/timeMax con margen de un día: luego se filtra por la fecha de España.
    const min = new Date(`${desde}T00:00:00Z`);
    min.setUTCDate(min.getUTCDate() - 1);
    const max = new Date(`${hasta}T00:00:00Z`);
    max.setUTCDate(max.getUTCDate() + 2);
    for (let i = 0; i < 20; i++) {
      const q = new URLSearchParams({ singleEvents: "true", orderBy: "startTime", maxResults: "250", timeMin: min.toISOString(), timeMax: max.toISOString(), timeZone: ZONA });
      if (pagina) q.set("pageToken", pagina);
      const j = (await this.api(this.ruta(`?${q}`))) as { items?: EventoGoogle[]; nextPageToken?: string };
      todos.push(...(j.items ?? []));
      pagina = j.nextPageToken;
      if (!pagina) break;
    }
    return todos;
  }

  async crear(d: DatosEvento): Promise<string> {
    const j = (await this.api(this.ruta(), { method: "POST", body: JSON.stringify(cuerpoEvento(d)) })) as { id?: string };
    if (!j?.id) throw new ErrorCalendar("Google Calendar no devolvió el evento creado.");
    return j.id;
  }

  /** Cambia el evento; si ya no existe (lo borraron a mano), lo vuelve a crear y devuelve el id nuevo. */
  async actualizar(eventoId: string, d: DatosEvento): Promise<string> {
    const j = (await this.api(this.ruta(`/${encodeURIComponent(eventoId)}`), { method: "PATCH", body: JSON.stringify(cuerpoEvento(d)) })) as
      | { id?: string; __noExiste?: boolean; status?: string };
    if (j?.__noExiste || j?.status === "cancelled") return this.crear(d);
    return j?.id ?? eventoId;
  }

  async borrar(eventoId: string): Promise<void> {
    await this.api(this.ruta(`/${encodeURIComponent(eventoId)}`), { method: "DELETE" });
  }
}

export function cuerpoEvento(d: DatosEvento): Record<string, unknown> {
  return {
    summary: d.titulo.slice(0, 250),
    description: d.descripcion.slice(0, 4000),
    location: d.lugar.slice(0, 500),
    start: { dateTime: `${d.fecha}T${d.inicio}:00`, timeZone: ZONA },
    end: { dateTime: `${d.fecha}T${d.fin}:00`, timeZone: ZONA },
    extendedProperties: { private: { visita_id: d.visitaId, origen: "cristaleriabv-visitas" } },
    reminders: { useDefault: true },
  };
}

/**
 * Lo que bloquea cada día (fecha → huecos ocupados en minutos), sin los eventos de las propias visitas, los
 * cancelados, los «Disponible» y los que el dueño del calendario ha rechazado. Un evento de día entero «Ocupado»
 * bloquea el día completo.
 */
export function ocupadosPorFecha(eventos: EventoGoogle[]): Map<string, Ocupado[]> {
  const mapa = new Map<string, Ocupado[]>();
  const meter = (fecha: string, o: Ocupado) => {
    if (o.fin <= o.inicio) return;
    const l = mapa.get(fecha) ?? [];
    l.push(o);
    mapa.set(fecha, l);
  };
  for (const e of eventos) {
    if (e.status === "cancelled" || e.transparency === "transparent") continue;
    if (e.extendedProperties?.private?.visita_id) continue;
    if (e.attendees?.some((a) => a.self && a.responseStatus === "declined")) continue;
    if (e.start?.date && e.end?.date) {
      // Día entero: end.date es el día siguiente al último.
      for (let f = e.start.date; f < e.end.date; ) {
        meter(f, { inicio: 0, fin: 24 * 60 });
        const d = new Date(`${f}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 1);
        f = d.toISOString().slice(0, 10);
      }
      continue;
    }
    if (!e.start?.dateTime || !e.end?.dateTime) continue;
    const a = partesMadrid(e.start.dateTime);
    const b = partesMadrid(e.end.dateTime);
    if (a.fecha === b.fecha) meter(a.fecha, { inicio: a.minutos, fin: b.minutos });
    else {
      meter(a.fecha, { inicio: a.minutos, fin: 24 * 60 });
      meter(b.fecha, { inicio: 0, fin: b.minutos });
    }
  }
  return mapa;
}
