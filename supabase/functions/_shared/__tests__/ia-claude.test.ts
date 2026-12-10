import { describe, expect, it } from "vitest";
import {
  analizarEsquema, aPeticionClaude, aRespuestaChat, aRespuestaError, aUsoChat, esErrorDeEsquema, esErrorDeRazonamiento, esModeloClaude,
  limpiarJson, MemoriaTurnos, MIN_TOKENS,
} from "../ia/claude";

const esquemaSimple = {
  type: "object",
  additionalProperties: false,
  required: ["titulo", "nota"],
  properties: { titulo: { type: "string" }, nota: { type: ["string", "null"] } },
};

describe("esModeloClaude", () => {
  it("solo los claude-…", () => {
    expect(esModeloClaude("claude-haiku-5-5")).toBe(true);
    expect(esModeloClaude(" Claude-sonnet-5-5 ")).toBe(true);
    expect(esModeloClaude("gpt-5.4-mini")).toBe(false);
    expect(esModeloClaude(null)).toBe(false);
  });
});

describe("aPeticionClaude · mensajes", () => {
  it("las instrucciones pasan a `system` y el resto conserva el orden", () => {
    const { params } = aPeticionClaude({
      model: "claude-sonnet-5-5",
      messages: [
        { role: "system", content: "Eres la secretaria." },
        { role: "user", content: "Hola" },
        { role: "assistant", content: "Buenas" },
        { role: "user", content: "¿Horario?" },
      ],
    });
    expect(params.system).toEqual([{ type: "text", text: "Eres la secretaria." }]);
    expect(params.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Hola" }] },
      { role: "assistant", content: [{ type: "text", text: "Buenas" }] },
      { role: "user", content: [{ type: "text", text: "¿Horario?" }] },
    ]);
  });

  it("nunca manda temperature ni parámetros de OpenAI, y el techo de tokens deja sitio al razonamiento", () => {
    const { params } = aPeticionClaude({
      model: "claude-haiku-5-5", temperature: 0.2, max_tokens: 300, reasoning_effort: "none",
      messages: [{ role: "user", content: "Hola" }],
    });
    expect(params).not.toHaveProperty("temperature");
    expect(params).not.toHaveProperty("reasoning_effort");
    expect(params).not.toHaveProperty("thinking");
    expect(params.max_tokens).toBe(MIN_TOKENS);
    expect(params.output_config).toEqual({ effort: "low" });
    expect(aPeticionClaude({ model: "claude-haiku-5-5", max_completion_tokens: 32000, messages: [{ role: "user", content: "x" }] }).params.max_tokens).toBe(32000);
  });

  it("el esfuerzo de la función manda sobre el de la petición; sin ninguno, el del modelo", () => {
    const cuerpo = { model: "claude-sonnet-5-5", reasoning_effort: "none", messages: [{ role: "user", content: "x" }] };
    expect(aPeticionClaude(cuerpo, { esfuerzo: "medium" }).params.output_config).toEqual({ effort: "medium" });
    expect(aPeticionClaude({ model: "claude-sonnet-5-5", messages: [{ role: "user", content: "x" }] }).params).not.toHaveProperty("output_config");
  });

  it("imágenes en base64 y por URL, y PDF como documento", () => {
    const { params } = aPeticionClaude({
      model: "claude-haiku-5-5",
      messages: [{ role: "user", content: [
        { type: "file", file: { filename: "f.pdf", file_data: "data:application/pdf;base64,JVBERi0=" } },
        { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0=", detail: "original" } },
        { type: "image_url", image_url: { url: "https://ejemplo.test/foto.jpg?token=1", detail: "low" } },
        { type: "text", text: "Léelo" },
      ] }],
    });
    expect(params.messages[0].content).toEqual([
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" } },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0=" } },
      { type: "image", source: { type: "url", url: "https://ejemplo.test/foto.jpg?token=1" } },
      { type: "text", text: "Léelo" },
    ]);
  });

  it("empieza siempre por el usuario y nunca termina en el asistente", () => {
    const { params } = aPeticionClaude({ model: "claude-haiku-5-5", messages: [{ role: "assistant", content: "Antes dije esto" }] });
    expect(params.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("caché: punto en las instrucciones o automática", () => {
    const cuerpo = { model: "claude-haiku-5-5", messages: [{ role: "system", content: "Reglas largas" }, { role: "user", content: "x" }] };
    expect(aPeticionClaude(cuerpo, { cache: "sistema" }).params.system[0].cache_control).toEqual({ type: "ephemeral" });
    const auto = aPeticionClaude(cuerpo, { cache: "auto" }).params;
    expect(auto.cache_control).toEqual({ type: "ephemeral" });
    expect(auto.system[0]).not.toHaveProperty("cache_control");
    expect(aPeticionClaude(cuerpo).params).not.toHaveProperty("cache_control");
  });
});

describe("aPeticionClaude · herramientas", () => {
  const herramientas = [{ type: "function", function: { name: "buscar_lineas", description: "Busca líneas", parameters: { type: "object", properties: { texto: { type: "string" } } } } }];

  it("traduce la definición, las llamadas del asistente y sus resultados", () => {
    const { params } = aPeticionClaude({
      model: "claude-sonnet-5-5",
      tools: herramientas,
      messages: [
        { role: "user", content: "¿Cuánto costó el vidrio?" },
        { role: "assistant", content: null, tool_calls: [
          { id: "toolu_1", type: "function", function: { name: "buscar_lineas", arguments: '{"texto":"vidrio"}' } },
          { id: "toolu_2", type: "function", function: { name: "buscar_lineas", arguments: "no es json" } },
        ] },
        { role: "tool", tool_call_id: "toolu_1", content: "3 líneas" },
        { role: "tool", tool_call_id: "toolu_2", content: "" },
      ],
    });
    expect(params.tools).toEqual([{ name: "buscar_lineas", description: "Busca líneas", input_schema: { type: "object", properties: { texto: { type: "string" } } } }]);
    expect(params).not.toHaveProperty("tool_choice");
    expect(params.messages[1]).toEqual({ role: "assistant", content: [
      { type: "tool_use", id: "toolu_1", name: "buscar_lineas", input: { texto: "vidrio" } },
      { type: "tool_use", id: "toolu_2", name: "buscar_lineas", input: {} },
    ] });
    // Los dos resultados van en UN solo mensaje del usuario.
    expect(params.messages[2]).toEqual({ role: "user", content: [
      { type: "tool_result", tool_use_id: "toolu_1", content: "3 líneas" },
      { type: "tool_result", tool_use_id: "toolu_2", content: "(sin resultado)" },
    ] });
  });

  it("devuelve tal cual los bloques guardados del turno (razonamiento firmado incluido)", () => {
    const memoria = new MemoriaTurnos();
    const original = [
      { type: "thinking", thinking: "", signature: "firma-1" },
      { type: "text", text: "Voy a buscarlo." },
      { type: "tool_use", id: "toolu_9", name: "buscar_lineas", input: { texto: "espejo" } },
    ];
    const chat = aRespuestaChat({ content: original, stop_reason: "tool_use", usage: {} }, { memoria });
    const mensajes = [
      { role: "user", content: "¿Y el espejo?" },
      { role: "assistant", content: chat.choices[0].message.content, tool_calls: chat.choices[0].message.tool_calls },
      { role: "tool", tool_call_id: "toolu_9", content: "1 línea" },
    ];
    const cuerpo = { model: "claude-sonnet-5-5", tools: herramientas, messages: mensajes };
    expect(aPeticionClaude(cuerpo, { memoria }).params.messages[1].content).toEqual(original);
    // Recuperación tras un 400 de firma: los mismos bloques sin el razonamiento.
    expect(aPeticionClaude(cuerpo, { memoria, sinRazonamiento: true }).params.messages[1].content).toEqual(original.slice(1));
    // Sin memoria se reconstruye con texto y herramientas.
    expect(aPeticionClaude(cuerpo).params.messages[1].content).toEqual(original.slice(1));
  });
});

describe("aPeticionClaude · JSON", () => {
  it("esquema dentro de los límites: output_config.format con el esquema adaptado", () => {
    const p = aPeticionClaude({
      model: "claude-haiku-5-5",
      response_format: { type: "json_schema", json_schema: { name: "propuesta", strict: true, schema: esquemaSimple } },
      messages: [{ role: "user", content: "x" }],
    }, { transformarEsquema: (e) => ({ ...e, adaptado: true }), esfuerzo: "medium" });
    expect(p.modoJson).toBe("formato");
    expect(p.nombreEsquema).toBe("propuesta");
    expect(p.params.output_config).toEqual({ effort: "medium", format: { type: "json_schema", schema: { ...esquemaSimple, adaptado: true } } });
    expect(p.params).not.toHaveProperty("system");
  });

  it("esquema que pasa de los límites (más de 16 campos unión): viaja en las instrucciones", () => {
    const propiedades = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`c${i}`, { type: ["string", "null"] }]));
    const grande = { type: "object", additionalProperties: false, required: Object.keys(propiedades), properties: propiedades };
    expect(analizarEsquema(grande)).toEqual({ opcionales: 0, uniones: 20, apto: false });
    const p = aPeticionClaude({
      model: "claude-haiku-5-5",
      response_format: { type: "json_schema", json_schema: { name: "documento", schema: grande } },
      messages: [{ role: "system", content: "Lee la factura." }, { role: "user", content: "x" }],
    });
    expect(p.modoJson).toBe("prompt");
    expect(p.params).not.toHaveProperty("output_config");
    expect(p.params.system[0].text).toContain("Lee la factura.");
    expect(p.params.system[0].text).toContain("<esquema_json>");
    expect(p.params.system[0].text).toContain('"c19"');
  });

  it("cuenta opcionales y uniones en objetos anidados y listas", () => {
    const e = { type: "object", required: ["a"], properties: {
      a: { type: "array", items: { type: "object", required: [], properties: { x: { type: "string" }, y: { anyOf: [{ type: "string" }, { type: "null" }] } } } },
      b: { type: "string" },
    } };
    expect(analizarEsquema(e)).toEqual({ opcionales: 3, uniones: 1, apto: true });
  });

  it("json_object y esquemaEnPrompt piden el JSON en las instrucciones", () => {
    const a = aPeticionClaude({ model: "claude-haiku-5-5", response_format: { type: "json_object" }, messages: [{ role: "user", content: "x" }] });
    expect(a.modoJson).toBe("prompt");
    expect(a.params.system[0].text).toMatch(/objeto JSON válido/);
    const b = aPeticionClaude({
      model: "claude-haiku-5-5", response_format: { type: "json_schema", json_schema: { name: "p", schema: esquemaSimple } },
      messages: [{ role: "user", content: "x" }],
    }, { esquemaEnPrompt: true });
    expect(b.modoJson).toBe("prompt");
    expect(b.params).not.toHaveProperty("output_config");
  });

  it("si el adaptador del SDK no puede con el esquema, cae a las instrucciones", () => {
    const p = aPeticionClaude({
      model: "claude-haiku-5-5", response_format: { type: "json_schema", json_schema: { name: "p", schema: esquemaSimple } },
      messages: [{ role: "user", content: "x" }],
    }, { transformarEsquema: () => { throw new Error("no soportado"); } });
    expect(p.modoJson).toBe("prompt");
  });
});

describe("limpiarJson", () => {
  it("quita el bloque de código y el texto de alrededor", () => {
    expect(limpiarJson('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(limpiarJson('Aquí tienes:\n{"a":{"b":2}}\nEspero que sirva.')).toBe('{"a":{"b":2}}');
    expect(limpiarJson('{"a":1}')).toBe('{"a":1}');
  });
  it("si no hay JSON válido devuelve el texto tal cual", () => {
    expect(limpiarJson("no hay nada")).toBe("no hay nada");
    expect(limpiarJson('{"cortado": ')).toBe('{"cortado": ');
  });
});

describe("aRespuestaChat", () => {
  it("texto, fin y consumo con la caché dentro de prompt_tokens", () => {
    const r = aRespuestaChat({
      id: "msg_1", model: "claude-haiku-5-5", stop_reason: "end_turn",
      content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: "Hola, " }, { type: "text", text: "Pablo." }],
      usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 50, output_tokens: 40 },
    });
    expect(r.choices[0]).toEqual({ index: 0, message: { role: "assistant", content: "Hola, Pablo." }, finish_reason: "stop" });
    expect(r.usage).toEqual({ prompt_tokens: 1050, completion_tokens: 40, total_tokens: 1090, prompt_tokens_details: { cached_tokens: 900, cache_write_tokens: 50 } });
    expect(r.proveedor).toBe("anthropic");
  });

  it("herramientas → tool_calls con los argumentos en texto", () => {
    const r = aRespuestaChat({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_1", name: "buscar", input: { q: "vidrio" } }], usage: {} });
    expect(r.choices[0].finish_reason).toBe("tool_calls");
    expect(r.choices[0].message).toEqual({ role: "assistant", content: null, tool_calls: [{ id: "toolu_1", type: "function", function: { name: "buscar", arguments: '{"q":"vidrio"}' } }] });
  });

  it("corte por tokens → length; negativa → refusal sin contenido", () => {
    expect(aRespuestaChat({ stop_reason: "max_tokens", content: [{ type: "text", text: '{"a":' }], usage: {} }).choices[0].finish_reason).toBe("length");
    const n = aRespuestaChat({ stop_reason: "refusal", stop_details: { category: "cyber" }, content: [{ type: "text", text: "parcial" }], usage: {} });
    expect(n.choices[0].finish_reason).toBe("content_filter");
    expect(n.choices[0].message.content).toBeNull();
    expect(n.choices[0].message.refusal).toMatch(/rechazado.*cyber/);
  });

  it("en modo prompt limpia el JSON de la respuesta", () => {
    const r = aRespuestaChat({ stop_reason: "end_turn", content: [{ type: "text", text: '```json\n{"ok":true}\n```' }], usage: {} }, { modoJson: "prompt" });
    expect(r.choices[0].message.content).toBe('{"ok":true}');
  });

  it("aUsoChat no lanza con basura", () => {
    expect(aUsoChat(null)).toEqual({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } });
  });
});

describe("errores", () => {
  it("error de la API → status, cuerpo con el proveedor y retry-after", () => {
    const t = aRespuestaError({
      status: 429, message: "429 rate limited",
      error: { type: "error", error: { type: "rate_limit_error", message: "Demasiadas peticiones" } },
      headers: new Headers({ "retry-after": "7" }),
    });
    expect(t).toEqual({ status: 429, cuerpo: { error: { message: "Demasiadas peticiones", type: "rate_limit_error", code: "rate_limit_error", proveedor: "anthropic" } }, reintentarEn: "7" });
  });
  it("modelo que no existe → code model_not_found", () => {
    const t = aRespuestaError({ status: 404, error: { type: "error", error: { type: "not_found_error", message: "model: claude-inventado" } } });
    expect(t?.cuerpo.error.code).toBe("model_not_found");
  });
  it("sin respuesta HTTP (red, corte) no hay traducción", () => {
    expect(aRespuestaError(new Error("fetch failed"))).toBeNull();
    expect(aRespuestaError(null)).toBeNull();
  });
  it("reconoce los 400 de esquema y de razonamiento", () => {
    expect(esErrorDeEsquema(400, "output_config.format.schema: Schema is too complex")).toBe(true);
    expect(esErrorDeEsquema(400, "messages: at least one message is required")).toBe(false);
    expect(esErrorDeEsquema(500, "schema")).toBe(false);
    expect(esErrorDeRazonamiento(400, "messages.5.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.")).toBe(true);
    expect(esErrorDeRazonamiento(400, "max_tokens: too large")).toBe(false);
  });
});
