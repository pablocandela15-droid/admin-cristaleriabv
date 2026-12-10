// @vitest-environment node
// Prueba el conector de punta a punta con el SDK REAL de Anthropic y un fetch
// simulado: lo que sale hacia api.anthropic.com y lo que vuelve a la función.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearFetchIA, listarModelosClaude } from "../ia/proveedor";
import { MARCA_CLAVE_CLAUDE } from "../ia/modelos";

const OPENAI = "https://api.openai.com/v1/chat/completions";
const env = (valores: Record<string, string>) => (n: string) => valores[n];
const CON_CLAVE = env({ ANTHROPIC_API_KEY: "sk-ant-de-prueba", OPENAI_API_KEY: "sk-openai" });

type Llamada = { url: string; cabeceras: Headers; cuerpo: Record<string, unknown> | null };

function redSimulada(respuestas: Array<{ status?: number; cuerpo: unknown; cabeceras?: Record<string, string> }>) {
  const llamadas: Llamada[] = [];
  const cola = [...respuestas];
  const f = vi.fn(async (entrada: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : (entrada as Request).url;
    const cuerpo = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    llamadas.push({ url, cabeceras: new Headers(init?.headers ?? {}), cuerpo });
    const r = cola.shift() ?? { status: 500, cuerpo: { type: "error", error: { type: "api_error", message: "sin respuesta simulada" } } };
    return new Response(JSON.stringify(r.cuerpo), { status: r.status ?? 200, headers: { "content-type": "application/json", ...(r.cabeceras ?? {}) } });
  });
  return { f: f as unknown as typeof fetch, llamadas, espia: f };
}

const mensajeClaude = (extra: Record<string, unknown> = {}) => ({
  id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "end_turn", stop_sequence: null,
  content: [{ type: "text", text: "Hola" }],
  usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  ...extra,
});

const peticion = (cuerpo: Record<string, unknown>, clave = "sk-openai"): RequestInit => ({
  method: "POST",
  headers: { Authorization: `Bearer ${clave}`, "Content-Type": "application/json" },
  body: JSON.stringify(cuerpo),
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("crearFetchIA · Claude", () => {
  it("un modelo claude-… va a la API de Claude con SU clave y vuelve con la forma interna", async () => {
    const red = redSimulada([{ cuerpo: mensajeClaude() }]);
    const fetchIA = crearFetchIA({ env: CON_CLAVE, fetch: red.f, funcion: "web-chat" });
    const res = await fetchIA(OPENAI, peticion({
      model: "claude-haiku-5-5", temperature: 0.3, max_tokens: 300,
      messages: [{ role: "system", content: "Eres el asistente." }, { role: "user", content: "Hola" }],
    }));
    expect(res.status).toBe(200);
    const datos = await res.json();
    expect(datos.choices[0].message.content).toBe("Hola");
    expect(datos.usage).toMatchObject({ prompt_tokens: 10, completion_tokens: 5 });

    expect(red.llamadas).toHaveLength(1);
    const ll = red.llamadas[0];
    expect(ll.url).toBe("https://api.anthropic.com/v1/messages");
    // El SDK (API 2026-10-21) manda la clave de Claude como Bearer; la de OpenAI que traía la petición NO viaja.
    expect(ll.cabeceras.get("authorization")).toBe("Bearer sk-ant-de-prueba");
    expect(JSON.stringify(ll.cuerpo)).not.toContain("sk-openai");
    expect(ll.cuerpo).toMatchObject({
      model: "claude-haiku-5-5", max_tokens: 4096,
      system: [{ type: "text", text: "Eres el asistente." }],
      messages: [{ role: "user", content: [{ type: "text", text: "Hola" }] }],
      output_config: { effort: "low" }, // ajuste de web-chat
    });
    expect(ll.cuerpo).not.toHaveProperty("temperature");
    expect(ll.cuerpo).not.toHaveProperty("stream");
  });

  it("admite max_tokens altos sin streaming (el OCR pide 32.000)", async () => {
    const red = redSimulada([{ cuerpo: mensajeClaude() }]);
    const fetchIA = crearFetchIA({ env: CON_CLAVE, fetch: red.f, funcion: "ocr-trabajo" });
    const res = await fetchIA(OPENAI, peticion({ model: "claude-haiku-5-5", max_completion_tokens: 32000, messages: [{ role: "system", content: "Lee." }, { role: "user", content: "x" }] }));
    expect(res.status).toBe(200);
    expect(red.llamadas[0].cuerpo).toMatchObject({ max_tokens: 32000, system: [{ type: "text", text: "Lee.", cache_control: { type: "ephemeral" } }] });
  });

  it("JSON con esquema: output_config.format; si la API lo rechaza, repite con el esquema en las instrucciones y lo recuerda", async () => {
    const esquema = { type: "object", additionalProperties: false, required: ["a"], properties: { a: { type: "string", minLength: 2 } } };
    const cuerpo = { model: "claude-haiku-5-5", response_format: { type: "json_schema", json_schema: { name: "prueba", strict: true, schema: esquema } }, messages: [{ role: "user", content: "x" }] };
    const red = redSimulada([
      { status: 400, cuerpo: { type: "error", error: { type: "invalid_request_error", message: "output_config.format.schema: Schema is too complex" } } },
      { cuerpo: mensajeClaude({ content: [{ type: "text", text: '```json\n{"a":"ok"}\n```' }] }) },
      { cuerpo: mensajeClaude({ content: [{ type: "text", text: '{"a":"otra"}' }] }) },
    ]);
    const fetchIA = crearFetchIA({ env: CON_CLAVE, fetch: red.f, reintentos: 0 });
    const res = await fetchIA(OPENAI, peticion(cuerpo));
    expect(res.status).toBe(200);
    expect((await res.json()).choices[0].message.content).toBe('{"a":"ok"}');
    // 1ª: formato nativo, con el esquema adaptado por el SDK (minLength pasa a la descripción).
    const formato = (red.llamadas[0].cuerpo as { output_config: { format: { type: string; schema: { properties: { a: Record<string, unknown> } } } } }).output_config.format;
    expect(formato.type).toBe("json_schema");
    expect(formato.schema.properties.a).not.toHaveProperty("minLength");
    // 2ª: sin formato y con el esquema en las instrucciones.
    expect(red.llamadas[1].cuerpo).not.toHaveProperty("output_config");
    expect(JSON.stringify(red.llamadas[1].cuerpo)).toContain("<esquema_json>");
    // Siguiente petición con el mismo esquema: directa en las instrucciones, sin el 400 previo.
    await fetchIA(OPENAI, peticion(cuerpo));
    expect(red.llamadas).toHaveLength(3);
    expect(red.llamadas[2].cuerpo).not.toHaveProperty("output_config");
  });

  it("bucle de herramientas: devuelve el razonamiento firmado tal cual; si la API lo rechaza, repite sin él", async () => {
    const turno = [
      { type: "thinking", thinking: "", signature: "firma" },
      { type: "tool_use", id: "toolu_1", name: "buscar", input: { q: "vidrio" } },
    ];
    const red = redSimulada([
      { cuerpo: mensajeClaude({ stop_reason: "tool_use", content: turno }) },
      { status: 400, cuerpo: { type: "error", error: { type: "invalid_request_error", message: "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation." } } },
      { cuerpo: mensajeClaude({ content: [{ type: "text", text: "Costó 12 €." }] }) },
    ]);
    const fetchIA = crearFetchIA({ env: CON_CLAVE, fetch: red.f, reintentos: 0 });
    const tools = [{ type: "function", function: { name: "buscar", parameters: { type: "object", properties: { q: { type: "string" } } } } }];
    const mensajes: Array<Record<string, unknown>> = [{ role: "user", content: "¿Cuánto costó el vidrio?" }];
    const r1 = await (await fetchIA(OPENAI, peticion({ model: "claude-sonnet-5-5", tools, messages: mensajes }))).json();
    const msg = r1.choices[0].message;
    expect(msg.tool_calls).toEqual([{ id: "toolu_1", type: "function", function: { name: "buscar", arguments: '{"q":"vidrio"}' } }]);
    mensajes.push({ role: "assistant", content: msg.content ?? null, tool_calls: msg.tool_calls }, { role: "tool", tool_call_id: "toolu_1", content: "12 €" });
    const r2 = await fetchIA(OPENAI, peticion({ model: "claude-sonnet-5-5", tools, messages: mensajes }));
    expect((await r2.json()).choices[0].message.content).toBe("Costó 12 €.");
    const enviados = (i: number) => (red.llamadas[i].cuerpo as { messages: Array<{ content: unknown }> }).messages[1].content;
    expect(enviados(1)).toEqual(turno);
    expect(enviados(2)).toEqual([turno[1]]);
  });

  it("un error de la API vuelve como respuesta HTTP con el proveedor y el retry-after (sin lanzar)", async () => {
    const red = redSimulada([{ status: 429, cuerpo: { type: "error", error: { type: "rate_limit_error", message: "Límite de peticiones" } }, cabeceras: { "retry-after": "3" } }]);
    const fetchIA = crearFetchIA({ env: CON_CLAVE, fetch: red.f, reintentos: 0 });
    const res = await fetchIA(OPENAI, peticion({ model: "claude-haiku-5-5", messages: [{ role: "user", content: "x" }] }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("3");
    expect(await res.json()).toEqual({ error: { message: "Límite de peticiones", type: "rate_limit_error", code: "rate_limit_error", proveedor: "anthropic" } });
  });

  it("sin ANTHROPIC_API_KEY responde 401 sin salir a la red", async () => {
    const red = redSimulada([]);
    const fetchIA = crearFetchIA({ env: env({ OPENAI_API_KEY: "sk-openai" }), fetch: red.f });
    const res = await fetchIA(OPENAI, peticion({ model: "claude-haiku-5-5", messages: [{ role: "user", content: "x" }] }));
    expect(res.status).toBe(401);
    expect((await res.json()).error.message).toMatch(/ANTHROPIC_API_KEY/);
    expect(red.espia).not.toHaveBeenCalled();
  });

  it("una petición cancelada lanza AbortError, como fetch", async () => {
    const control = new AbortController();
    const f = vi.fn((_e: unknown, init?: RequestInit) => new Promise<Response>((_, rechazar) => {
      init?.signal?.addEventListener("abort", () => rechazar(new DOMException("aborted", "AbortError")));
    })) as unknown as typeof fetch;
    const fetchIA = crearFetchIA({ env: CON_CLAVE, fetch: f, reintentos: 0 });
    const pendiente = fetchIA(OPENAI, { ...peticion({ model: "claude-haiku-5-5", messages: [{ role: "user", content: "x" }] }), signal: control.signal });
    setTimeout(() => control.abort(), 5);
    await expect(pendiente).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("crearFetchIA · OpenAI", () => {
  it("un modelo que no es de Claude sale tal cual hacia OpenAI", async () => {
    const red = redSimulada([{ cuerpo: { choices: [{ message: { content: "ok" } }] } }]);
    const fetchIA = crearFetchIA({ env: CON_CLAVE, fetch: red.f });
    const init = peticion({ model: "gpt-5.4-mini", messages: [{ role: "user", content: "x" }] });
    const res = await fetchIA(OPENAI, init);
    expect(res.status).toBe(200);
    expect(red.llamadas[0].url).toBe(OPENAI);
    expect(red.llamadas[0].cabeceras.get("authorization")).toBe("Bearer sk-openai");
    expect(JSON.stringify(red.llamadas[0].cuerpo)).not.toContain("sk-ant");
  });

  it("imágenes y dictado (no son chat) también pasan tal cual", async () => {
    const red = redSimulada([{ cuerpo: { data: [] } }]);
    const fetchIA = crearFetchIA({ env: CON_CLAVE, fetch: red.f });
    await fetchIA("https://api.openai.com/v1/images/edits", peticion({ model: "gpt-image-2.6-sunburst" }));
    expect(red.llamadas[0].url).toBe("https://api.openai.com/v1/images/edits");
  });

  it("con solo la clave de Claude, lo que sigue en OpenAI se corta con un 401 claro y sin salir a la red", async () => {
    const red = redSimulada([]);
    const fetchIA = crearFetchIA({ env: env({ ANTHROPIC_API_KEY: "sk-ant-de-prueba" }), fetch: red.f });
    const res = await fetchIA("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${MARCA_CLAVE_CLAUDE}` }, body: new FormData() });
    expect(res.status).toBe(401);
    expect((await res.json()).error.message).toMatch(/OpenAI/);
    expect(red.espia).not.toHaveBeenCalled();
  });
});

describe("listarModelosClaude", () => {
  it("pide la lista a la API de Claude con su clave y la devuelve con la forma del centro de modelos", async () => {
    const red = redSimulada([{
      cuerpo: {
        data: [
          { type: "model", id: "claude-sonnet-5-5", display_name: "Claude Sonnet 5.5", created_at: "2026-09-01T00:00:00Z" },
          { type: "model", id: "claude-haiku-5-5", display_name: "Claude Haiku 5.5", created_at: "no es fecha" },
        ],
        has_more: false, first_id: "claude-sonnet-5-5", last_id: "claude-haiku-5-5",
      },
    }]);
    const lista = await listarModelosClaude({ env: CON_CLAVE, fetch: red.f });
    expect(lista).toEqual([
      { id: "claude-sonnet-5-5", owned_by: "anthropic", created: 1788220800 },
      { id: "claude-haiku-5-5", owned_by: "anthropic", created: null },
    ]);
    expect(red.llamadas[0].url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/models\?/);
    expect(red.llamadas[0].cabeceras.get("authorization")).toBe("Bearer sk-ant-de-prueba");
  });

  it("sin clave o con error de la API lanza un mensaje sin la clave", async () => {
    await expect(listarModelosClaude({ env: env({}), fetch: redSimulada([]).f })).rejects.toThrow(/ANTHROPIC_API_KEY/);
    const red = redSimulada([
      { status: 401, cuerpo: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } },
    ]);
    const error = await listarModelosClaude({ env: CON_CLAVE, fetch: red.f }).catch((e) => e as Error);
    expect(error.message).toMatch(/^Claude 401/);
    expect(error.message).not.toContain("sk-ant");
  });
});
