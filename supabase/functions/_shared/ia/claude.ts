// ============================================================================
//  IA · traducción entre el formato interno del panel y la API de Claude
// ----------------------------------------------------------------------------
//  Todas las funciones de IA del panel montan su petición con la forma de
//  «chat/completions» (messages, tools, response_format…) y leen la respuesta
//  con esa misma forma (choices[0].message, usage.prompt_tokens…). Para que
//  hablen con Claude sin reescribir cada una, este fichero traduce:
//
//    aPeticionClaude(cuerpo)   petición interna  → parámetros de Messages API
//    aRespuestaChat(mensaje)   respuesta de Claude → forma interna
//    aRespuestaError(error)    error del SDK       → cuerpo de error interno
//
//  Quien llama de verdad a Claude (SDK oficial, clave, reintentos) es
//  ./proveedor.ts. Aquí no hay red, ni Deno, ni imports remotos: se prueba con
//  vitest tal cual.
//
//  Reglas de la API de Claude que se respetan aquí (modelos 5.x):
//    · Sin temperature/top_p/top_k (dan 400) y sin «prefill» del asistente.
//    · El razonamiento va siempre encendido y cuenta dentro de max_tokens: por
//      eso el techo nunca baja de MIN_TOKENS. La profundidad se regula con
//      output_config.effort.
//    · JSON con esquema: output_config.format si el esquema cabe en los
//      límites de la API (24 campos opcionales, 16 de tipo unión); si no, el
//      esquema viaja en las instrucciones y la respuesta se limpia y se parsea.
//    · tool_choice forzado da 400 en Sonnet/Opus 5.5: siempre «auto».
//    · Una negativa llega con HTTP 200 y stop_reason «refusal».
//    · Los bloques de razonamiento de un turno con herramientas se devuelven
//      TAL CUAL en la siguiente llamada (memoria por id de herramienta).
// ============================================================================

export type Esfuerzo = "low" | "medium" | "high" | "xhigh" | "max";
export type ModoCache = "sistema" | "auto" | false;

/** Techo mínimo de salida: el razonamiento sale de aquí, 300 tokens no le dejan sitio. */
export const MIN_TOKENS = 4096;
/** Límites de la API para esquemas en output_config.format. */
export const MAX_OPCIONALES = 24;
export const MAX_UNIONES = 16;

export function esModeloClaude(modelo: unknown): modelo is string {
  return typeof modelo === "string" && /^claude-/i.test(modelo.trim());
}

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export interface OpcionesConversion {
  /** Profundidad de razonamiento; sin valor, la que pida la petición o la del modelo. */
  esfuerzo?: Esfuerzo | null;
  /** "sistema": punto de caché tras las instrucciones; "auto": caché automática de toda la petición. */
  cache?: ModoCache;
  /** Fuerza el esquema dentro de las instrucciones (sin output_config.format). */
  esquemaEnPrompt?: boolean;
  /** Adapta el esquema a lo que admite la API (lo inyecta proveedor.ts con el SDK). */
  transformarEsquema?: (esquema: Json) => Json;
  /** Bloques originales de turnos con herramientas (ver MemoriaTurnos). */
  memoria?: MemoriaTurnos;
  /** No devolver bloques de razonamiento guardados (recuperación tras un 400 de firma). */
  sinRazonamiento?: boolean;
}

export interface PeticionClaude {
  params: Record<string, Json>;
  /** Cómo se pidió el JSON: "formato" (output_config), "prompt" (en las instrucciones) o null. */
  modoJson: "formato" | "prompt" | null;
  nombreEsquema: string | null;
}

// ─── Memoria de turnos con herramientas ─────────────────────────────────────

/**
 * Guarda los bloques ORIGINALES de cada respuesta de Claude que pide
 * herramientas, por el id de la primera. Al volver a enviar ese turno se
 * devuelven tal cual (con su razonamiento firmado). Acotada: solo vive lo que
 * dura un bucle de herramientas dentro de una petición.
 */
export class MemoriaTurnos {
  private turnos = new Map<string, Json[]>();
  constructor(private readonly maximo = 200) {}
  guardar(id: string, bloques: Json[]): void {
    if (!id) return;
    if (this.turnos.size >= this.maximo) {
      const primero = this.turnos.keys().next().value;
      if (primero !== undefined) this.turnos.delete(primero);
    }
    this.turnos.set(id, bloques);
  }
  leer(id: string): Json[] | null {
    return this.turnos.get(id) ?? null;
  }
}

// ─── Esquemas JSON ──────────────────────────────────────────────────────────

/** Cuenta lo que la API limita en un esquema: campos opcionales y campos de tipo unión. */
export function analizarEsquema(esquema: Json): { opcionales: number; uniones: number; apto: boolean } {
  let opcionales = 0;
  let uniones = 0;
  const visitar = (n: Json): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visitar);
    if ((Array.isArray(n.type) && n.type.length > 1) || Array.isArray(n.anyOf) || Array.isArray(n.oneOf)) uniones++;
    if (n.properties && typeof n.properties === "object") {
      const requeridos = new Set<string>(Array.isArray(n.required) ? n.required : []);
      for (const [clave, hijo] of Object.entries(n.properties)) {
        if (!requeridos.has(clave)) opcionales++;
        visitar(hijo);
      }
    }
    if (n.items) visitar(n.items);
    for (const k of ["anyOf", "oneOf", "allOf"]) if (Array.isArray(n[k])) n[k].forEach(visitar);
    for (const k of ["$defs", "definitions"]) if (n[k] && typeof n[k] === "object") Object.values(n[k]).forEach(visitar);
  };
  visitar(esquema);
  return { opcionales, uniones, apto: opcionales <= MAX_OPCIONALES && uniones <= MAX_UNIONES };
}

const INSTRUCCION_JSON =
  "Responde ÚNICAMENTE con un objeto JSON válido: sin texto antes ni después y sin bloques de código.";

function instruccionEsquema(esquema: Json): string {
  return [
    INSTRUCCION_JSON,
    "El objeto tiene que cumplir exactamente este esquema JSON: incluye todas las claves de «required», no añadas " +
      "claves que no estén en el esquema y usa null donde el esquema lo permita y no haya dato.",
    "<esquema_json>",
    JSON.stringify(esquema),
    "</esquema_json>",
  ].join("\n");
}

/** Saca el objeto JSON de un texto que puede traer bloque de código o frases alrededor. */
export function limpiarJson(texto: string): string {
  const t = texto.replace(/```(?:json)?/gi, "").trim();
  if (!t) return texto;
  try {
    JSON.parse(t);
    return t;
  } catch {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a >= 0 && b > a) {
      const dentro = t.slice(a, b + 1);
      try {
        JSON.parse(dentro);
        return dentro;
      } catch {
        /* se devuelve tal cual: quien llama dará su propio error de JSON */
      }
    }
    return texto;
  }
}

// ─── Petición ───────────────────────────────────────────────────────────────

const textoDe = (contenido: Json): string => {
  if (typeof contenido === "string") return contenido;
  if (Array.isArray(contenido)) return contenido.map((p) => (typeof p?.text === "string" ? p.text : "")).filter(Boolean).join("\n");
  return "";
};

const RE_DATA_URL = /^data:([^;,]+)?(?:;[^,]*)?;base64,(.*)$/s;

function bloqueDeParte(parte: Json): Json | null {
  if (!parte || typeof parte !== "object") return null;
  if (parte.type === "text") return typeof parte.text === "string" && parte.text ? { type: "text", text: parte.text } : null;
  if (parte.type === "image_url") {
    const url = typeof parte.image_url === "string" ? parte.image_url : parte.image_url?.url;
    if (typeof url !== "string" || !url) return null;
    const m = RE_DATA_URL.exec(url);
    if (m) return { type: "image", source: { type: "base64", media_type: m[1] || "image/jpeg", data: m[2] } };
    return { type: "image", source: { type: "url", url } };
  }
  if (parte.type === "file") {
    const dato = parte.file?.file_data;
    const m = typeof dato === "string" ? RE_DATA_URL.exec(dato) : null;
    if (!m) return null;
    const tipo = m[1] || "application/pdf";
    if (tipo.startsWith("image/")) return { type: "image", source: { type: "base64", media_type: tipo, data: m[2] } };
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data: m[2] } };
  }
  return null;
}

function bloquesDeUsuario(contenido: Json): Json[] {
  if (typeof contenido === "string") return contenido ? [{ type: "text", text: contenido }] : [];
  if (!Array.isArray(contenido)) return [];
  return contenido.map(bloqueDeParte).filter((b): b is Json => b !== null);
}

function argumentos(crudo: unknown): Json {
  if (crudo && typeof crudo === "object") return crudo;
  if (typeof crudo !== "string" || !crudo.trim()) return {};
  try {
    const v = JSON.parse(crudo);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function bloquesDeAsistente(mensaje: Json, opciones: OpcionesConversion): Json[] {
  const llamadas: Json[] = Array.isArray(mensaje.tool_calls) ? mensaje.tool_calls : [];
  if (llamadas.length && opciones.memoria) {
    const guardados = opciones.memoria.leer(String(llamadas[0]?.id ?? ""));
    if (guardados) {
      return opciones.sinRazonamiento ? guardados.filter((b) => b?.type !== "thinking" && b?.type !== "redacted_thinking") : guardados;
    }
  }
  const bloques: Json[] = [];
  const texto = textoDe(mensaje.content);
  if (texto.trim()) bloques.push({ type: "text", text: texto });
  for (const l of llamadas) {
    const nombre = l?.function?.name;
    if (typeof nombre !== "string" || !nombre) continue;
    bloques.push({ type: "tool_use", id: String(l.id ?? ""), name: nombre, input: argumentos(l.function?.arguments) });
  }
  return bloques;
}

/** Petición interna (forma chat/completions) → parámetros de `messages.create` de Claude. */
export function aPeticionClaude(cuerpo: Json, opciones: OpcionesConversion = {}): PeticionClaude {
  const entrada: Json[] = Array.isArray(cuerpo?.messages) ? cuerpo.messages : [];
  const instrucciones: string[] = [];
  const mensajes: Array<{ role: "user" | "assistant"; content: Json[] }> = [];
  const anadir = (role: "user" | "assistant", bloques: Json[]) => {
    if (!bloques.length) return;
    const ultimo = mensajes[mensajes.length - 1];
    // Dos mensajes seguidos del mismo papel se funden (resultados de varias herramientas, p. ej.).
    if (ultimo && ultimo.role === role) ultimo.content.push(...bloques);
    else mensajes.push({ role, content: [...bloques] });
  };

  for (const m of entrada) {
    if (!m || typeof m !== "object") continue;
    if (m.role === "system" || m.role === "developer") {
      const t = textoDe(m.content).trim();
      if (t) instrucciones.push(t);
    } else if (m.role === "user") {
      anadir("user", bloquesDeUsuario(m.content));
    } else if (m.role === "assistant") {
      anadir("assistant", bloquesDeAsistente(m, opciones));
    } else if (m.role === "tool") {
      anadir("user", [{ type: "tool_result", tool_use_id: String(m.tool_call_id ?? ""), content: textoDe(m.content) || "(sin resultado)" }]);
    }
  }
  // Claude exige empezar por el usuario y no admite terminar en el asistente («prefill»).
  if (mensajes[0]?.role === "assistant") mensajes.unshift({ role: "user", content: [{ type: "text", text: "(Sigue la conversación.)" }] });
  if (!mensajes.length || mensajes[mensajes.length - 1].role === "assistant") {
    mensajes.push({ role: "user", content: [{ type: "text", text: "Continúa." }] });
  }

  // ── JSON ──
  let modoJson: PeticionClaude["modoJson"] = null;
  let nombreEsquema: string | null = null;
  let formato: Json = null;
  const rf = cuerpo?.response_format;
  if (rf?.type === "json_schema") {
    const esquema = rf.json_schema?.schema ?? rf.schema;
    nombreEsquema = typeof rf.json_schema?.name === "string" ? rf.json_schema.name : null;
    if (esquema && typeof esquema === "object") {
      let adaptado: Json = null;
      if (!opciones.esquemaEnPrompt && esquema.type === "object" && analizarEsquema(esquema).apto) {
        try {
          adaptado = opciones.transformarEsquema ? opciones.transformarEsquema(esquema) : esquema;
        } catch {
          adaptado = null; // esquema que el SDK no sabe adaptar: va en las instrucciones
        }
      }
      if (adaptado) {
        modoJson = "formato";
        formato = { type: "json_schema", schema: adaptado };
      } else {
        modoJson = "prompt";
        instrucciones.push(instruccionEsquema(esquema));
      }
    } else {
      modoJson = "prompt";
      instrucciones.push(INSTRUCCION_JSON);
    }
  } else if (rf?.type === "json_object") {
    modoJson = "prompt";
    instrucciones.push(INSTRUCCION_JSON);
  }

  // ── Parámetros ──
  const pedido = Number(cuerpo?.max_completion_tokens ?? cuerpo?.max_tokens);
  const params: Record<string, Json> = {
    model: String(cuerpo?.model ?? "").trim(),
    max_tokens: Math.max(Number.isFinite(pedido) && pedido > 0 ? Math.round(pedido) : MIN_TOKENS, MIN_TOKENS),
    messages: mensajes,
  };
  const sistema = instrucciones.join("\n\n");
  if (sistema) {
    params.system = [{ type: "text", text: sistema, ...(opciones.cache === "sistema" ? { cache_control: { type: "ephemeral" } } : {}) }];
  }
  if (opciones.cache === "auto") params.cache_control = { type: "ephemeral" };

  const herramientas: Json[] = Array.isArray(cuerpo?.tools) ? cuerpo.tools : [];
  const tools = herramientas
    .map((h) => (h?.type === "function" && h.function?.name ? h.function : null))
    .filter((f): f is Json => !!f)
    .map((f) => ({
      name: String(f.name),
      ...(typeof f.description === "string" && f.description ? { description: f.description } : {}),
      input_schema: f.parameters && typeof f.parameters === "object" ? f.parameters : { type: "object", properties: {} },
    }));
  if (tools.length) {
    params.tools = tools;
    if (cuerpo?.tool_choice === "none") params.tool_choice = { type: "none" };
    else if (cuerpo?.parallel_tool_calls === false) params.tool_choice = { type: "auto", disable_parallel_tool_use: true };
  }

  const delCuerpo = typeof cuerpo?.reasoning_effort === "string" ? cuerpo.reasoning_effort : null;
  const esfuerzo: Esfuerzo | null =
    opciones.esfuerzo ??
    (delCuerpo === "none" || delCuerpo === "minimal" || delCuerpo === "low"
      ? "low"
      : delCuerpo === "medium" || delCuerpo === "high" || delCuerpo === "xhigh"
      ? (delCuerpo as Esfuerzo)
      : null);
  const salida: Record<string, Json> = {};
  if (esfuerzo) salida.effort = esfuerzo;
  if (formato) salida.format = formato;
  if (Object.keys(salida).length) params.output_config = salida;

  return { params, modoJson, nombreEsquema };
}

// ─── Respuesta ──────────────────────────────────────────────────────────────

const ent = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

/**
 * `usage` de Claude → el de chat/completions que entiende AcumuladorUso. En
 * Claude `input_tokens` NO incluye la caché (va aparte): aquí se suma, porque
 * en la forma interna la caché sale de dentro de prompt_tokens.
 */
export function aUsoChat(usage: Json): Record<string, Json> {
  const lectura = ent(usage?.cache_read_input_tokens);
  const escritura = ent(usage?.cache_creation_input_tokens);
  const entradaTotal = ent(usage?.input_tokens) + lectura + escritura;
  const salida = ent(usage?.output_tokens);
  return {
    prompt_tokens: entradaTotal,
    completion_tokens: salida,
    total_tokens: entradaTotal + salida,
    prompt_tokens_details: { cached_tokens: lectura, cache_write_tokens: escritura },
  };
}

const MOTIVO_FIN: Record<string, string> = {
  end_turn: "stop",
  stop_sequence: "stop",
  pause_turn: "stop",
  max_tokens: "length",
  model_context_window_exceeded: "length",
  tool_use: "tool_calls",
  refusal: "content_filter",
};

/** Respuesta de Claude (Message) → forma interna (chat/completions). */
export function aRespuestaChat(
  mensaje: Json,
  contexto: { modoJson?: PeticionClaude["modoJson"]; memoria?: MemoriaTurnos } = {},
): Record<string, Json> {
  const bloques: Json[] = Array.isArray(mensaje?.content) ? mensaje.content : [];
  let texto = bloques.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("");
  const usos = bloques.filter((b) => b?.type === "tool_use");
  const llamadas = usos.map((b) => ({
    id: String(b.id ?? ""),
    type: "function",
    function: { name: String(b.name ?? ""), arguments: JSON.stringify(b.input ?? {}) },
  }));
  if (llamadas.length && contexto.memoria) contexto.memoria.guardar(llamadas[0].id, bloques);
  if (contexto.modoJson === "prompt" && texto) texto = limpiarJson(texto);

  const negativa = mensaje?.stop_reason === "refusal";
  const message: Record<string, Json> = { role: "assistant", content: negativa ? null : texto || null };
  if (llamadas.length) message.tool_calls = llamadas;
  if (negativa) {
    const categoria = typeof mensaje?.stop_details?.category === "string" ? ` (${mensaje.stop_details.category})` : "";
    message.refusal = `Claude ha rechazado la petición${categoria}.`;
  }
  return {
    id: mensaje?.id ?? null,
    object: "chat.completion",
    model: mensaje?.model ?? null,
    proveedor: "anthropic",
    choices: [{ index: 0, message, finish_reason: MOTIVO_FIN[String(mensaje?.stop_reason)] ?? "stop" }],
    usage: aUsoChat(mensaje?.usage),
  };
}

// ─── Errores ────────────────────────────────────────────────────────────────

export interface ErrorTraducido {
  status: number;
  cuerpo: Record<string, Json>;
  reintentarEn: string | null;
}

/** ¿El 400 viene del esquema de output_config.format? (se reintenta con el esquema en las instrucciones) */
export function esErrorDeEsquema(status: number, mensaje: string): boolean {
  return status === 400 && /schema|output_config|output_format|too complex|json_schema/i.test(mensaje);
}

/** ¿El 400 viene de un bloque de razonamiento devuelto que ya no vale? (se reintenta sin ellos) */
export function esErrorDeRazonamiento(status: number, mensaje: string): boolean {
  return status === 400 && /thinking/i.test(mensaje) && /signature|bound to a different|block/i.test(mensaje);
}

/** Error de la API de Claude (APIError del SDK: status, error, headers, message) → error interno. */
export function aRespuestaError(error: Json): ErrorTraducido | null {
  const status = Number(error?.status);
  if (!Number.isFinite(status) || status < 400) return null; // sin respuesta HTTP: red, corte o tiempo
  const detalle = error?.error?.error ?? error?.error ?? {};
  const tipo = typeof detalle?.type === "string" ? detalle.type : "api_error";
  const mensaje = String(detalle?.message ?? error?.message ?? "Error de la API de Claude").slice(0, 600);
  const modeloNoExiste = status === 404 || (tipo === "not_found_error" && /model/i.test(mensaje));
  const cabecera = typeof error?.headers?.get === "function" ? error.headers.get("retry-after") : null;
  return {
    status,
    cuerpo: { error: { message: mensaje, type: tipo, code: modeloNoExiste ? "model_not_found" : tipo, proveedor: "anthropic" } },
    reintentarEn: typeof cabecera === "string" && cabecera ? cabecera : null,
  };
}
