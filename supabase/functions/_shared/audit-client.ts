import { AsyncLocalStorage } from "node:async_hooks";
import { ipCliente } from "./ip-cliente.ts";
import { enSegundoPlano, mensajeDeRespuesta, registrarErrorServidor } from "./logs-web/servidor.ts";

type Actor = { id: string; email?: string | null };
type Contexto = { fuente: string; peticionId: string; actor: Actor | null; userAgent: string; deviceId: string; ip: string };
const contexto = new AsyncLocalStorage<Contexto>();

// Conserva las firmas genéricas de las versiones de supabase-js usadas por
// las funciones. El contexto nunca se toma de un UUID enviado por el cliente.
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fabrica = (...args: any[]) => any;
type Opciones = { global?: { headers?: Record<string, string>; fetch?: typeof fetch }; [key: string]: unknown };

function env(nombre: string): string {
  return (globalThis as typeof globalThis & { Deno?: { env: { get(n: string): string | undefined } } })
    .Deno?.env.get(nombre) ?? "";
}

/** Clientes globales y tareas en segundo plano leen el contexto de SU petición. */
export function clienteConAuditoria<T extends Fabrica>(fabrica: T, fuente: string): T {
  return ((url: string, key: string, opciones: Opciones = {}) => {
    const global = opciones.global ?? {};
    const transporte: typeof fetch = global.fetch ?? fetch;
    return fabrica(url, key, {
      ...opciones,
      global: {
        ...global,
        headers: { ...global.headers, "x-audit-source": fuente },
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          const headers = new Headers(input instanceof Request ? input.headers : undefined);
          new Headers(init?.headers).forEach((valor, nombre) => headers.set(nombre, valor));
          const actual = contexto.getStore();
          headers.set("x-audit-source", actual?.fuente ?? fuente);
          if (actual) {
            headers.set("x-audit-request-id", actual.peticionId);
            headers.set("x-audit-user-agent", actual.userAgent);
            headers.set("x-audit-device-id", actual.deviceId);
            headers.set("x-audit-ip", actual.ip);
            // Un contexto sin usuario NO hereda la identidad de otra llamada.
            headers.delete("x-audit-actor-id");
            headers.delete("x-audit-actor-email");
            if (actual.actor) {
              headers.set("x-audit-actor-id", actual.actor.id);
              headers.set("x-audit-actor-email", actual.actor.email ?? "");
            }
          }
          return transporte(input, { ...init, headers });
        },
      },
    });
  }) as T;
}

const SIN_EVENTO_PROPIO = new Set([
  "admin-create-user", "admin-delete-user", "admin-set-super-admin", "admin-update-user-password", "admin-set-user-access",
  "auditoria-revertir", "list-users", "leer-metricas", "registrar-metrica", "sync-trafico-web",
  // Solo LEE consumo (Super Admin › Servicios): cada visita no es una acción; los fallos sí se registran.
  "servicios-uso",
  // Registra su propio intento (iniciar/finalizar_cambio_contrasena) y el cambio lo audita el trigger de auth.users.
  "cambiar-mi-contrasena",
  // Newsletter: el panel pide el estado de la configuración al abrir la página (cada visita no es una acción); las
  // sincronizaciones quedan en newsletter_sincronizaciones_resend con quién las lanzó. Los fallos sí se registran.
  "newsletter-sync-resend",
  // RRSS: el panel pide el estado de la conexión al abrir la página; conectar y desconectar quedan en la auditoría de
  // rrss_meta_cuenta (sin tokens). Los fallos sí se registran.
  "rrss-conexion",
]);

// Funciones que pueden ejecutarse SIN usuario ni service role porque tienen
// autenticación propia (secreto en tiempo constante, firma, HMAC) o son
// públicas a propósito con su propio control de abuso. Cada entrada DEBE
// figurar en `_shared/__tests__/admite-integracion.test.ts` con el mecanismo
// que la protege; el test falla si se añade una sin él (CT-REM-FN-01).
// `traducir-contenido` salió de aquí: su modo bulk usa la service role, que ya
// pasa este envoltorio, y la excepción dejaba sus otras ramas abiertas a anon.
export const ADMITE_INTEGRACION: ReadonlySet<string> = new Set([
  "sincronizar-costes-openai", "ia-modelos-openai",
  // Avisos por Telegram: pg_cron con x-ocr-secret o un super admin.
  "avisos-telegram",
  // Facturas: la lectura en segundo plano (pg_net desde Postgres, solo x-ocr-secret) y la clasificación del
  // catálogo (pg_cron con x-ocr-secret o un usuario con «Editar» en Facturas).
  "ocr-trabajo", "clasificar-productos",
  // Facturas › Correo: la revisión de los buzones (pg_cron con x-ocr-secret) o un usuario con «Editar» en Facturas.
  "correo-facturas",
  // Tráfico web: la sincronización nocturna con Vercel (pg_cron con x-ocr-secret).
  "sync-trafico-web",
  // Super Admin › Logs: la ingesta la llama cualquier visitante de la web (origen
  // permitido + tope de tamaño + límite por IP con HMAC + cupo diario en la RPC);
  // el proceso, pg_cron con x-ocr-secret o un super admin.
  "registrar-actividad-web", "procesar-logs-web",
  // Newsletter: el alta de la web (origen permitido + campo trampa + consentimiento + límite por IP con HMAC en la
  // RPC), la baja (token aleatorio por suscriptor; también el botón one-click, sin cabeceras), los eventos de Resend
  // (firma svix) y la lista de envío (pg_cron con x-ocr-secret o un usuario con la sección).
  "newsletter-alta", "newsletter-baja", "resend-webhook", "newsletter-sync-resend",
  // RRSS: la vuelta del OAuth de Meta (state aleatorio de un solo uso ligado al usuario que lo pidió), el programador
  // (pg_cron con x-ocr-secret o service role) y las métricas (pg_cron con x-ocr-secret o un usuario con «Editar»).
  "rrss-oauth", "rrss-programador", "rrss-metricas",
]);

/** La autenticación y autorización de negocio siguen en cada handler. */
export function conAuditoriaDePeticion(
  fuente: string,
  fabrica: Fabrica,
  handler: (req: Request) => Response | Promise<Response>,
  resolverActor?: (token: string) => Promise<Actor | null>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === "OPTIONS") return handler(req);
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    let actor: Actor | null = null;
    if (token && token !== env("SUPABASE_SERVICE_ROLE_KEY") && token !== env("SUPABASE_ANON_KEY") && !token.startsWith("sb_publishable_")) {
      try {
        if (resolverActor) actor = await resolverActor(token);
        else {
          const cliente = fabrica(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
            auth: { persistSession: false, autoRefreshToken: false },
          });
          const { data, error } = await cliente.auth.getUser(token);
          if (!error) actor = data?.user ?? null;
        }
      } catch (error) {
        console.error("No se pudo verificar el autor de la petición:", error);
        return new Response(JSON.stringify({ success: false, error: "No se pudo verificar tu identidad. La acción no se ha ejecutado." }), {
          status: 503, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        });
      }
      // Un JWT de usuario inválido o no verificable nunca se degrada a una
      // identidad genérica de proceso con la clave de servicio del handler.
      if (!actor?.id) {
        return new Response(JSON.stringify({ success: false, error: "No se pudo verificar tu identidad. La acción no se ha ejecutado." }), {
          status: 401, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        });
      }
    }
    if (!actor && !(token && token === env("SUPABASE_SERVICE_ROLE_KEY")) && !ADMITE_INTEGRACION.has(fuente)) {
      return new Response(JSON.stringify({ success: false, error: "Se requiere un usuario autenticado para ejecutar esta acción." }), {
        status: 401, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      });
    }
    const info = req.headers.get("x-client-info")?.split("/") ?? [];
    const actual: Contexto = { fuente, actor, peticionId: crypto.randomUUID(),
      userAgent: req.headers.get("user-agent")?.slice(0, 1024) ?? "",
      deviceId: info[0] === "adminpanel" ? (info[1] ?? "").slice(0, 128) : "",
      // cf-connecting-ip o ÚLTIMO salto de XFF; el primero lo controla el cliente (CT-REM-FN-03).
      ip: ipCliente(req),
    };
    return contexto.run(actual, async () => {
      const inicio = Date.now();
      let response: Response;
      let excepcion: string | null = null;
      let pila: string | null = null;
      try { response = await handler(req); }
      catch (error) {
        console.error(`Error ejecutando ${fuente}:`, error);
        excepcion = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        pila = error instanceof Error ? error.stack ?? null : null;
        response = new Response(JSON.stringify({ success: false, error: "Error interno del servidor" }), {
          status: 500, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        });
      }
      // Super Admin › Logs: los 5xx y las excepciones quedan además como error_servidor (sin cuerpo ni datos del
      // usuario). Nunca rompe ni retrasa la respuesta (_shared/logs-web/servidor.ts).
      if (response.status >= 500) {
        if (!excepcion) console.error(`[${fuente}] ${response.status} en ${req.method} (${Date.now() - inicio} ms)`);
        const subruta = new URL(req.url).pathname.split(fuente).slice(1).join(fuente);
        const mensaje = excepcion ?? await mensajeDeRespuesta(response);
        await enSegundoPlano(registrarErrorServidor({ fuente, subruta, status: response.status, mensaje, duracionMs: Date.now() - inicio, metodo: req.method, pila, excepcion: excepcion !== null }));
      }
      // Efectos externos (envíos, sincronizaciones, OCR, publicación...) también
      // tienen un evento propio. Las mutaciones SQL se registran atómicamente
      // por trigger. No se guarda el cuerpo de la petición ni de la respuesta.
      if (actor && req.method !== "OPTIONS" && (!SIN_EVENTO_PROPIO.has(fuente) || !response.ok)) {
        let fallo = !response.ok;
        let cuerpo: Record<string, unknown> | null = null;
        if (response.headers.get("Content-Type")?.includes("application/json")) {
          cuerpo = await response.clone().json().catch(() => null);
          fallo ||= cuerpo?.success === false || cuerpo?.ok === false || !!cuerpo?.error;
        }
        const cliente = clienteConAuditoria(fabrica, fuente)(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
        const { error } = await cliente.rpc("registrar_accion_auditoria_panel", {
          p_operacion: fuente + new URL(req.url).pathname.split(fuente).slice(1).join(fuente),
          p_detalles: { resultado: fallo ? "fallida" : "completada", codigo_http: response.status },
        });
        if (error) {
          console.error("No se pudo registrar la acción del panel:", error);
          const headers = new Headers(response.headers);
          headers.set("Content-Type", "application/json");
          return new Response(JSON.stringify({ success: false, error: "La acción terminó, pero no se pudo verificar su registro de auditoría. Revisa el resultado antes de repetirla." }), {
            status: 500, headers,
          });
        }
      }
      return response;
    });
  };
}

