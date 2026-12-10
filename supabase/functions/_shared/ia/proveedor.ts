// ============================================================================
//  IA · conector con la API de Claude (SDK oficial de Anthropic)
// ----------------------------------------------------------------------------
//  crearFetchIA() devuelve un `fetch` que las funciones de IA usan en lugar del
//  global. Mira el modelo de la petición:
//
//    · claude-…  → la traduce (./claude.ts) y llama a la API de Claude con el
//      SDK oficial y la clave ANTHROPIC_API_KEY. La respuesta vuelve con la
//      forma interna de siempre, así que el resto de la función no cambia.
//    · otro      → sale tal cual hacia OpenAI (modelos de respaldo, imágenes del
//      simulador, dictado por voz).
//
//  La clave de Claude se lee del entorno en cada instancia, nunca se registra
//  en logs y nunca viaja a otro proveedor (ver MARCA_CLAVE_CLAUDE).
//
//  Único fichero de IA con import remoto (el SDK): en los tests, vitest lo
//  resuelve al paquete de npm con un alias (vitest.config.ts).
// ============================================================================

import Anthropic from "npm:@anthropic-ai/sdk@1.18.0";
import { jsonSchemaOutputFormat } from "npm:@anthropic-ai/sdk@1.18.0/helpers/json-schema";
import {
  aPeticionClaude, aRespuestaChat, aRespuestaError, esErrorDeEsquema, esErrorDeRazonamiento, esModeloClaude, MemoriaTurnos,
  type Esfuerzo, type ModoCache, type OpcionesConversion,
} from "./claude.ts";
import { AJUSTES_IA_POR_FUNCION, claveClaude, envDeDeno, MARCA_CLAVE_CLAUDE, type LectorEnv } from "./modelos.ts";

export interface OpcionesFetchIA {
  /** Nombre de la función (ia_uso): aplica sus ajustes de AJUSTES_IA_POR_FUNCION. */
  funcion?: string;
  esfuerzo?: Esfuerzo;
  cache?: ModoCache;
  /** Reintentos del SDK ante 429/5xx/red. */
  reintentos?: number;
  /** Tiempo máximo de UNA llamada a Claude (ms). Las Edge Functions no pasan de 400 s. */
  timeoutMs?: number;
  env?: LectorEnv;
  /** fetch real (tests). */
  fetch?: typeof fetch;
}

const JSON_CABECERAS = { "Content-Type": "application/json" };

function respuestaJson(status: number, cuerpo: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(cuerpo), { status, headers: { ...JSON_CABECERAS, ...extra } });
}

function urlDe(entrada: Parameters<typeof fetch>[0]): string {
  if (typeof entrada === "string") return entrada;
  if (entrada instanceof URL) return entrada.href;
  return (entrada as Request).url;
}

function bearerDe(init: RequestInit | undefined): string {
  const h = new Headers(init?.headers ?? {});
  return (h.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
}

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function transformarEsquema(esquema: any): any {
  // deno-lint-ignore no-explicit-any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (jsonSchemaOutputFormat(esquema as any) as any).schema;
}

/** `fetch` con Claude dentro (ver cabecera). Una instancia por función. */
export function crearFetchIA(opciones: OpcionesFetchIA = {}): typeof fetch {
  const env = opciones.env ?? envDeDeno;
  const ajustes = { ...(opciones.funcion ? AJUSTES_IA_POR_FUNCION[opciones.funcion] ?? {} : {}) };
  const esfuerzo = opciones.esfuerzo ?? ajustes.esfuerzo ?? null;
  const cache = opciones.cache ?? ajustes.cache ?? false;
  const real: typeof fetch = (entrada, init) => (opciones.fetch ?? globalThis.fetch)(entrada, init);
  const memoria = new MemoriaTurnos();
  /** Esquemas que la API no aceptó en output_config.format: van ya siempre en las instrucciones. */
  const esquemasEnPrompt = new Set<string>();
  let cliente: Anthropic | null = null;
  let claveDelCliente = "";

  return async (entrada, init) => {
    const url = urlDe(entrada);
    // deno-lint-ignore no-explicit-any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let cuerpo: any = null;
    if (/\/chat\/completions(\?|$)/.test(url) && typeof init?.body === "string") {
      try {
        cuerpo = JSON.parse(init.body);
      } catch {
        cuerpo = null;
      }
    }

    // ── No es Claude: OpenAI tal cual (salvo que no haya clave suya) ──
    if (!cuerpo || !esModeloClaude(cuerpo.model)) {
      if (bearerDe(init) === MARCA_CLAVE_CLAUDE) {
        return respuestaJson(401, {
          error: {
            message: "Esta función sigue usando OpenAI y no hay clave de OpenAI configurada (secreto OPENAI_API_KEY).",
            type: "invalid_request_error",
            code: "invalid_api_key",
          },
        });
      }
      return real(entrada, init);
    }

    // ── Claude ──
    const clave = claveClaude(env);
    if (!clave) {
      return respuestaJson(401, {
        error: {
          message: "Falta la clave de Claude: añade el secreto ANTHROPIC_API_KEY en Supabase (Edge Functions › Secrets).",
          type: "authentication_error",
          code: "authentication_error",
          proveedor: "anthropic",
        },
      });
    }
    if (!cliente || claveDelCliente !== clave) {
      cliente = new Anthropic({
        apiKey: clave,
        // Fijo: el SDK leería ANTHROPIC_BASE_URL del entorno y la clave no debe poder acabar en otro host.
        baseURL: "https://api.anthropic.com",
        fetch: real,
        maxRetries: opciones.reintentos ?? ajustes.reintentos ?? 2,
        // Explícito: sin él, el SDK se niega a llamadas sin streaming con max_tokens altos (OCR: 32.000).
        timeout: opciones.timeoutMs ?? 380_000,
      });
      claveDelCliente = clave;
    }
    const sdk = cliente;
    const nombreEsquema = `${cuerpo.model}:${cuerpo.response_format?.json_schema?.name ?? ""}`;

    const pedir = async (extra: OpcionesConversion): Promise<Response> => {
      const p = aPeticionClaude(cuerpo, { esfuerzo, cache, memoria, transformarEsquema, esquemaEnPrompt: esquemasEnPrompt.has(nombreEsquema), ...extra });
      // deno-lint-ignore no-explicit-any
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mensaje = await sdk.messages.create(p.params as any, { signal: init?.signal ?? undefined });
      return respuestaJson(200, aRespuestaChat(mensaje, { modoJson: p.modoJson, memoria }));
    };

    try {
      try {
        return await pedir({});
      } catch (e) {
        const t = aRespuestaError(e);
        const mensaje = String(t?.cuerpo?.error?.message ?? "");
        if (t && cuerpo.response_format?.type === "json_schema" && !esquemasEnPrompt.has(nombreEsquema) && esErrorDeEsquema(t.status, mensaje)) {
          // La API no admite este esquema como formato de salida: el esquema pasa a las instrucciones.
          console.warn(`[ia] ${opciones.funcion ?? "?"}: esquema «${nombreEsquema}» fuera de los límites de Claude (${mensaje.slice(0, 160)}); se envía en las instrucciones.`);
          esquemasEnPrompt.add(nombreEsquema);
          return await pedir({ esquemaEnPrompt: true });
        }
        if (t && esErrorDeRazonamiento(t.status, mensaje)) {
          console.warn(`[ia] ${opciones.funcion ?? "?"}: razonamiento anterior no válido; se repite sin él.`);
          return await pedir({ sinRazonamiento: true });
        }
        throw e;
      }
    } catch (e) {
      if (e instanceof Anthropic.APIUserAbortError) throw new DOMException("La petición a Claude se ha cancelado.", "AbortError");
      if (e instanceof Anthropic.APIConnectionTimeoutError) throw new DOMException("Claude no ha respondido a tiempo.", "TimeoutError");
      const t = aRespuestaError(e);
      if (t) return respuestaJson(t.status, t.cuerpo, t.reintentarEn ? { "retry-after": t.reintentarEn } : {});
      throw new TypeError(`No se pudo hablar con Claude: ${(e as Error)?.message ?? e}`);
    }
  };
}

export interface ModeloClaudeListado {
  id: string;
  owned_by: string;
  /** Segundos desde 1970 (como `created` de OpenAI) o null. */
  created: number | null;
}

/**
 * Modelos de Claude de la cuenta (Models API del SDK, gratis). La usa el centro
 * de modelos (ia-modelos-openai) para juntarlos con los de OpenAI. Lanza si no
 * hay clave o la API falla: quien llama decide qué hacer.
 */
export async function listarModelosClaude(opciones: Pick<OpcionesFetchIA, "env" | "fetch" | "timeoutMs"> = {}): Promise<ModeloClaudeListado[]> {
  const clave = claveClaude(opciones.env ?? envDeDeno);
  if (!clave) throw new Error("Falta la clave de Claude (secreto ANTHROPIC_API_KEY).");
  const sdk = new Anthropic({
    apiKey: clave,
    baseURL: "https://api.anthropic.com",
    fetch: (entrada, init) => (opciones.fetch ?? globalThis.fetch)(entrada, init),
    maxRetries: 1,
    timeout: opciones.timeoutMs ?? 20_000,
  });
  const modelos: ModeloClaudeListado[] = [];
  try {
    for await (const m of sdk.models.list({ limit: 100 })) {
      const ms = Date.parse(String(m.created_at ?? ""));
      modelos.push({ id: m.id, owned_by: "anthropic", created: Number.isFinite(ms) ? Math.floor(ms / 1000) : null });
      if (modelos.length >= 1000) break;
    }
  } catch (e) {
    const t = aRespuestaError(e);
    if (t) throw new Error(`Claude ${t.status}: ${String(t.cuerpo.error.message ?? "").slice(0, 200)}`);
    throw new Error(`Claude no responde: ${(e as Error)?.name ?? "error"}`);
  }
  return modelos;
}
