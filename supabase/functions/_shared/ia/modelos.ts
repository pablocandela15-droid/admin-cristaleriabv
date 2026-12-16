// ============================================================================
//  IA · qué modelo y qué proveedor usa cada función (10-dic-2026)
// ----------------------------------------------------------------------------
//  El dueño pidió pasar toda la IA de texto y lectura a la API de Claude. Este
//  fichero es el ÚNICO sitio donde se decide el reparto:
//
//    · MODELO_CLAUDE_POR_FUNCION: el modelo de Claude de cada función (cambiar
//      el reparto es cambiar esta tabla). Super Admin › Servicios › Modelos
//      (tabla ia_modelo_funcion) sigue mandando si hay un modelo elegido.
//    · AJUSTES_IA_POR_FUNCION: esfuerzo de razonamiento, caché y reintentos.
//    · configModeloIA(): el modelo que de verdad se puede usar AHORA, según
//      las claves que existan:
//        - Hay ANTHROPIC_API_KEY  → Claude; de respaldo, el modelo de OpenAI
//          de siempre (si su clave existe), por si Claude falla.
//        - No la hay (o IA_PROVEEDOR=openai) → todo sigue como antes, en
//          OpenAI. Desplegar esto sin la clave no cambia nada.
//    · claveIA(): la «clave» que comprueban las funciones para saber si hay IA.
//
//  Lo que Claude NO hace y sigue en OpenAI: generar imágenes (simulador de
//  mamparas) y pasar voz a texto (dictado del chat). Ver docs/IA-CLAUDE.md.
//
//  Sin Deno ni imports remotos: el entorno se inyecta (tests con vitest).
// ============================================================================

import { claveOpenAI, type ProcesoOpenAI } from "../clave-openai.ts";
import { configModeloFuncion, type ModeloElegido, type OpcionesModelo } from "../modelo-funcion.ts";
import { esModeloClaude, type Esfuerzo, type ModoCache } from "./claude.ts";

export const CLAUDE_HAIKU = "claude-haiku-5-5";
export const CLAUDE_SONNET = "claude-sonnet-5-5";
export const CLAUDE_OPUS = "claude-opus-5-5";

/**
 * Reparto «equilibrado»: Haiku para leer y clasificar (mucho volumen, tarea
 * mecánica) y Sonnet para conversar y redactar (poco volumen, se nota la
 * calidad). Las claves son el nombre de la función en ia_uso / ia_modelo_funcion.
 */
export const MODELO_CLAUDE_POR_FUNCION: Readonly<Record<string, string>> = {
  // Lectura de documentos y tareas mecánicas
  "procesar-factura": CLAUDE_HAIKU,
  "ocr-trabajo": CLAUDE_HAIKU,
  "clasificar-productos": CLAUDE_HAIKU,
  "procesar-logs-web": CLAUDE_HAIKU,
  "resumen-logs-web": CLAUDE_HAIKU,
  "web-simulador": CLAUDE_HAIKU, // solo el análisis de la foto; la imagen la genera OpenAI
  // Conversación y redacción
  "web-chat": CLAUDE_SONNET,
  "chat-facturas": CLAUDE_SONNET,
  "rrss-ia": CLAUDE_SONNET,
  "newsletter-ia": CLAUDE_SONNET,
  "analizar-peticion": CLAUDE_SONNET,
  "visitas-ia": CLAUDE_SONNET,
  // Contabilidad: elegir la cuenta de cada factura (poco volumen, se nota el criterio)
  "conta-cuentas-ia": CLAUDE_SONNET,
};

export interface AjustesIA {
  /** Profundidad de razonamiento (output_config.effort). Sin valor, la del modelo. */
  esfuerzo?: Esfuerzo;
  cache?: ModoCache;
  /** Reintentos del SDK ante 429/5xx/red (por defecto 2). */
  reintentos?: number;
}

export const AJUSTES_IA_POR_FUNCION: Readonly<Record<string, AjustesIA>> = {
  // Instrucciones largas y estables, y lecturas en ráfaga: la caché de las instrucciones se amortiza.
  // El cliente del OCR ya reintenta por su cuenta (postConReintento): aquí solo una vez.
  "procesar-factura": { cache: "sistema", reintentos: 1 },
  "ocr-trabajo": { cache: "sistema", reintentos: 1 },
  "clasificar-productos": {},
  "procesar-logs-web": { esfuerzo: "low" },
  "resumen-logs-web": { esfuerzo: "low" },
  "web-simulador": { esfuerzo: "low" },
  // Chat de la web: respuestas cortas con los datos delante; que conteste rápido.
  "web-chat": { esfuerzo: "low" },
  // Bucle de herramientas: cada paso relee lo anterior, la caché automática lo abarata.
  "chat-facturas": { esfuerzo: "medium", cache: "auto" },
  "rrss-ia": { esfuerzo: "medium" },
  "newsletter-ia": { esfuerzo: "medium" },
  "analizar-peticion": { esfuerzo: "medium" },
  "visitas-ia": { esfuerzo: "low" },
  "conta-cuentas-ia": { esfuerzo: "low" },
};

export function modeloClaudeDe(funcion: string): string | null {
  return MODELO_CLAUDE_POR_FUNCION[funcion] ?? null;
}

// ─── Entorno ────────────────────────────────────────────────────────────────

export type LectorEnv = (nombre: string) => string | undefined;

export function envDeDeno(nombre: string): string | undefined {
  return (globalThis as typeof globalThis & { Deno?: { env: { get(n: string): string | undefined } } })
    .Deno?.env.get(nombre);
}

/** Clave de la API de Claude ("" si no existe). Nunca se escribe en logs ni sale del servidor. */
export function claveClaude(env: LectorEnv = envDeDeno): string {
  return (env("ANTHROPIC_API_KEY") ?? "").trim();
}

/** ¿Se puede usar Claude? Hay clave y no se ha forzado OpenAI con el secreto IA_PROVEEDOR=openai. */
export function claudeDisponible(env: LectorEnv = envDeDeno): boolean {
  if ((env("IA_PROVEEDOR") ?? "").trim().toLowerCase() === "openai") return false;
  return claveClaude(env) !== "";
}

/**
 * Lo que devuelve claveIA() cuando SOLO hay clave de Claude. No es un secreto:
 * es una marca para que las funciones sepan que hay IA. Si con ella se intenta
 * llamar a OpenAI, fetchIA corta antes de salir a la red.
 */
export const MARCA_CLAVE_CLAUDE = "clave-de-claude";

/**
 * «Clave» de IA de un proceso, para el `if (!clave)` de las funciones: la de
 * OpenAI del proceso si existe (se sigue mandando a OpenAI cuando el modelo es
 * suyo), la marca si solo hay Claude, y "" si no hay ninguna.
 */
export function claveIA(proceso: ProcesoOpenAI, env: LectorEnv = envDeDeno): string {
  const openai = claveOpenAI(proceso, env);
  if (openai) return openai;
  return claudeDisponible(env) ? MARCA_CLAVE_CLAUDE : "";
}

/** Texto para el aviso de «falta la clave» de las funciones. */
export const MENSAJE_FALTA_CLAVE_IA =
  "Falta la clave de la IA: añade el secreto ANTHROPIC_API_KEY en Supabase (Edge Functions › Secrets).";

// ─── Modelo utilizable ──────────────────────────────────────────────────────

export interface ClavesDisponibles {
  claude: boolean;
  openai: boolean;
}

/**
 * De lo elegido (tabla o código), el reparto de Claude y el modelo de OpenAI
 * de siempre, se queda con el primero cuyo proveedor tiene clave. El respaldo
 * es el elegido en la tabla si se puede usar o, si no, el primero del OTRO
 * proveedor: así un fallo de Claude cae a OpenAI mientras su clave exista.
 */
export function resolverModeloIA(funcion: string, elegido: ModeloElegido, legado: string, claves: ClavesDisponibles): ModeloElegido {
  const util = (m: string) => (esModeloClaude(m) ? claves.claude : claves.openai);
  const candidatos = [...new Set([elegido.modelo, elegido.respaldo, modeloClaudeDe(funcion), legado].filter((m): m is string => !!m))];
  const utiles = candidatos.filter(util);
  if (!utiles.length) return elegido; // sin ninguna clave: la función avisará de que falta
  const modelo = utiles[0];
  const respaldo =
    (elegido.respaldo && elegido.respaldo !== modelo && util(elegido.respaldo) ? elegido.respaldo : null) ??
    utiles.find((m) => m !== modelo && esModeloClaude(m) !== esModeloClaude(modelo)) ??
    null;
  return { modelo, respaldo, origen: modelo === elegido.modelo ? elegido.origen : "defecto" };
}

export interface OpcionesModeloIA extends OpcionesModelo {
  /** Proceso de OpenAI de la función (qué clave usa): decide si el modelo de siempre está disponible. */
  proceso?: ProcesoOpenAI;
  env?: LectorEnv;
}

/**
 * Modelo y respaldo de una función con el reparto de Claude aplicado. `legado`
 * es el modelo de OpenAI que la función usaba (secreto o valor de código).
 * Nunca lanza (como configModeloFuncion).
 */
export async function configModeloIA(funcion: string, legado: string, opciones: OpcionesModeloIA = {}): Promise<ModeloElegido> {
  const env = opciones.env ?? envDeDeno;
  const claude = modeloClaudeDe(funcion);
  const porDefecto = esModeloClaude(legado) ? legado : claude ?? legado;
  const elegido = await configModeloFuncion(funcion, porDefecto, opciones);
  return resolverModeloIA(funcion, elegido, legado, {
    claude: claudeDisponible(env),
    openai: claveOpenAI(opciones.proceso ?? "otros", env) !== "",
  });
}

/** Atajo: solo el nombre del modelo. */
export async function modeloIA(funcion: string, legado: string, opciones: OpcionesModeloIA = {}): Promise<string> {
  return (await configModeloIA(funcion, legado, opciones)).modelo;
}

/**
 * Para un modelo que NO sale de ia_modelo_funcion (el del asistente de la web,
 * que se elige en Web › Asistente): el mismo criterio de «utilizable».
 */
export function modeloUtilizable(funcion: string, pedido: string, legado: string, proceso: ProcesoOpenAI = "otros", env: LectorEnv = envDeDeno): ModeloElegido {
  return resolverModeloIA(funcion, { modelo: pedido, respaldo: null, origen: "tabla" }, legado, {
    claude: claudeDisponible(env),
    openai: claveOpenAI(proceso, env) !== "",
  });
}
