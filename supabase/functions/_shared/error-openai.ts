/**
 * Motivo legible de un error de la IA (OpenAI o Claude) para enseñarlo en el panel (03-11-2026:
 * la demo decía «No se pudo leer la etiqueta» cuando en realidad la cuenta de
 * OpenAI se había quedado sin saldo: 429 insufficient_quota).
 */
export const MENSAJE_SIN_SALDO_OPENAI =
  "La cuenta de OpenAI se ha quedado sin saldo: añade crédito en platform.openai.com → Billing";
export const MENSAJE_SIN_SALDO_CLAUDE =
  "La cuenta de Claude (Anthropic) se ha quedado sin saldo: añade crédito en platform.claude.com → Billing";

/** Indica si el texto de un error de OpenAI o de Claude es el de «sin saldo». */
export function esSinSaldoOpenAI(texto: string): boolean {
  return /insufficient_quota|credit_balance|credit balance|no credits|exceeded your current quota|billing/i.test(texto);
}

/** Los errores de Claude llegan marcados por _shared/ia/claude.ts (aRespuestaError). */
export function esErrorDeClaude(cuerpo: string): boolean {
  return /"proveedor"\s*:\s*"anthropic"/.test(cuerpo);
}

/** Motivo legible de un error de la IA (OpenAI o Claude, según de quién venga el cuerpo). */
export function motivoErrorOpenAI(status: number, cuerpo: string): string {
  const claude = esErrorDeClaude(cuerpo);
  const quien = claude ? "Claude" : "OpenAI";
  if (esSinSaldoOpenAI(cuerpo)) return claude ? MENSAJE_SIN_SALDO_CLAUDE : MENSAJE_SIN_SALDO_OPENAI;
  if (status === 401) return claude ? "La clave de Claude falta, no es válida o ha caducado (secreto ANTHROPIC_API_KEY)" : "La clave de OpenAI no es válida o ha caducado";
  if (status === 429) return `${quien} está recibiendo demasiadas peticiones: espera un minuto y prueba otra vez`;
  if (claude && status === 529) return "Claude está saturado ahora mismo: prueba otra vez en un minuto";
  let detalle = "";
  try {
    const m = (JSON.parse(cuerpo) as { error?: { message?: unknown } })?.error?.message;
    if (typeof m === "string") detalle = m;
  } catch {
    /* cuerpo no JSON */
  }
  detalle = detalle.replace(/\s+/g, " ").trim().slice(0, 160);
  return `${quien} respondió ${status}${detalle ? `: ${detalle}` : ""}`;
}
