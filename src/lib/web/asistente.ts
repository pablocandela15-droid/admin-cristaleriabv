// ============================================================================
//  Web › Asistente: el chat de la web con IA (sin React)
// ----------------------------------------------------------------------------
//  Ajustes de la tabla web_asistente (una fila) y lo que se enseña en la
//  pestaña. Los usa la Edge Function web-chat; si el asistente está apagado o
//  se pasa de un límite, la web responde en local con las preguntas frecuentes.
// ============================================================================

export interface AjustesAsistente {
  activo: boolean;
  modelo: string;
  instrucciones: string;
  max_mensajes_dia: number;
  max_mensajes_ip_hora: number;
  gasto_max_mes_usd: number;
}

export interface ResumenAsistente {
  hoy_ia: number;
  hoy_error: number;
  hoy_limitadas: number;
  mes_ia: number;
  mes_error: number;
  mes_limitadas: number;
  mes_pruebas: number;
  gasto_mes_usd: number;
}

export interface ModeloAsistente {
  id: string;
  nombre: string;
  nota: string;
  /** Dólares por millón de tokens (entrada / salida), de ia_precios. */
  entrada: number;
  salida: number;
  /** Los gpt-5 razonan un poco antes de responder (tokens de salida extra). */
  razona: boolean;
}

/** Modelos «mini» y baratos de OpenAI que tienen sentido para un chat de web. El primero es el recomendado. */
export const MODELOS_ASISTENTE: ModeloAsistente[] = [
  { id: "gpt-5.4-mini", nombre: "GPT-5.4 mini", nota: "Recomendado: el «mini» más reciente, buen equilibrio entre calidad y precio.", entrada: 0.25, salida: 2, razona: true },
  { id: "gpt-5.4-nano", nombre: "GPT-5.4 nano", nota: "Aún más barato y rápido; algo menos fino con preguntas raras.", entrada: 0.2, salida: 1.25, razona: true },
  { id: "gpt-4.1-mini", nombre: "GPT-4.1 mini", nota: "Generación anterior, sin razonamiento: responde muy rápido.", entrada: 0.4, salida: 1.6, razona: false },
  { id: "gpt-4o-mini", nombre: "GPT-4o mini", nota: "El clásico más barato; correcto para preguntas sencillas.", entrada: 0.15, salida: 0.6, razona: false },
  { id: "gpt-5-mini", nombre: "GPT-5 mini", nota: "Generación anterior del 5.4 mini, mismo precio.", entrada: 0.25, salida: 2, razona: true },
];

export const MODELO_RECOMENDADO = MODELOS_ASISTENTE[0].id;
export const MAX_INSTRUCCIONES = 4000;
export const LIMITES = {
  dia: { min: 1, max: 5000 },
  ipHora: { min: 1, max: 200 },
  gasto: { min: 0.5, max: 1000 },
} as const;

/**
 * Coste orientativo (USD) de 1.000 preguntas: ~3.500 tokens de entrada (reglas, datos del negocio y la conversación)
 * y ~150 de respuesta (+ ~250 de razonamiento en los gpt-5). Es una estimación: el gasto real sale en Costes.
 */
export function costePorMil(m: Pick<ModeloAsistente, "entrada" | "salida" | "razona">): number {
  const salida = 150 + (m.razona ? 250 : 0);
  return ((3500 * m.entrada + salida * m.salida) / 1_000_000) * 1000;
}

export function modeloAsistente(id: string): ModeloAsistente | null {
  return MODELOS_ASISTENTE.find((m) => m.id === id) ?? null;
}

const NOMBRE_MODELO = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,119}$/;

/** Primer error del formulario (o null). Mismas reglas que los CHECK de web_asistente. */
export function errorAjustes(a: AjustesAsistente): string | null {
  if (!NOMBRE_MODELO.test(a.modelo.trim())) return "Elige un modelo.";
  if (a.instrucciones.length > MAX_INSTRUCCIONES) return `Las instrucciones no pueden pasar de ${MAX_INSTRUCCIONES} caracteres.`;
  const entero = (n: number, l: { min: number; max: number }) => Number.isInteger(n) && n >= l.min && n <= l.max;
  if (!entero(a.max_mensajes_dia, LIMITES.dia)) return `Mensajes al día: entre ${LIMITES.dia.min} y ${LIMITES.dia.max}.`;
  if (!entero(a.max_mensajes_ip_hora, LIMITES.ipHora)) return `Mensajes por visitante y hora: entre ${LIMITES.ipHora.min} y ${LIMITES.ipHora.max}.`;
  if (!Number.isFinite(a.gasto_max_mes_usd) || a.gasto_max_mes_usd < LIMITES.gasto.min || a.gasto_max_mes_usd > LIMITES.gasto.max) {
    return `Gasto máximo al mes: entre ${LIMITES.gasto.min} y ${LIMITES.gasto.max} $.`;
  }
  return null;
}

export function mismosAjustes(a: AjustesAsistente, b: AjustesAsistente): boolean {
  return a.activo === b.activo && a.modelo === b.modelo && a.instrucciones === b.instrucciones
    && a.max_mensajes_dia === b.max_mensajes_dia && a.max_mensajes_ip_hora === b.max_mensajes_ip_hora
    && Number(a.gasto_max_mes_usd) === Number(b.gasto_max_mes_usd);
}

/** Resumen de la base (jsonb) con ceros donde falte algo. */
export function leerResumen(v: unknown): ResumenAsistente {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const n = (k: string) => {
    const x = Number(o[k]);
    return Number.isFinite(x) ? x : 0;
  };
  return {
    hoy_ia: n("hoy_ia"), hoy_error: n("hoy_error"), hoy_limitadas: n("hoy_limitadas"),
    mes_ia: n("mes_ia"), mes_error: n("mes_error"), mes_limitadas: n("mes_limitadas"), mes_pruebas: n("mes_pruebas"),
    gasto_mes_usd: n("gasto_mes_usd"),
  };
}

/** «0,0123 $» con los decimales justos para cantidades pequeñas. */
export function formatoDolares(n: number): string {
  const dec = n > 0 && n < 0.1 ? 4 : 2;
  return `${n.toLocaleString("es-ES", { minimumFractionDigits: dec, maximumFractionDigits: dec })} $`;
}
