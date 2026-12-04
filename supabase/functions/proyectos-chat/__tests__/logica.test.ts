// @vitest-environment node
/**
 * Edge Function proyectos-chat sin red: OpenAI y la base simulados. Comprueba el permiso, la validación, que la IA
 * usa las herramientas (catálogos con sus fuentes, facturas con fechas válidas), el respaldo de modelo y que sin
 * clave lo dice con el nombre del secreto.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("https://esm.sh/@supabase/supabase-js@2.57.4", () => ({ createClient: vi.fn() }));

import { MAX_PASOS, calendario, ejecutarHerramienta, hoyEnEspana, manejarChat, sistema, validarEntrada, type DependenciasChat, type Fuente } from "../logica.ts";

const pregunta = (texto = "¿Qué manillas oscilobatientes tiene VBH?") =>
  new Request("https://x/functions/v1/proyectos-chat", { method: "POST", body: JSON.stringify({ mensajes: [{ rol: "usuario", texto }] }) });
const respuestaOpenAI = (message: unknown, status = 200) =>
  new Response(JSON.stringify(status === 200 ? { choices: [{ message }], usage: { prompt_tokens: 10, completion_tokens: 5 } } : { error: message }), { status });

function deps(over: Partial<DependenciasChat> = {}): DependenciasChat {
  return {
    clave: "sk-prueba",
    autorizar: async () => ({ ok: true, userId: "u1" }),
    modelo: async () => ({ modelo: "gpt-5.4-mini", respaldo: null }),
    buscarCatalogos: vi.fn(async () => [{ catalogo_id: "vbh--ventana", proveedor: "VBH Iberia", titulo: "greenteQ ventana", url: "https://vbh/v.pdf", pagina: 3, uso_interno: false, texto: "Manillas…" }]),
    buscarReferencia: vi.fn(async () => []),
    buscarLineas: vi.fn(async () => []),
    buscarDocumentos: vi.fn(async () => []),
    resumenFacturas: vi.fn(async () => []),
    buscarProveedores: vi.fn(async () => []),
    buscarProyectos: vi.fn(async () => []),
    registrar: vi.fn(async () => {}),
    hoy: () => "2026-12-01",
    ...over,
  };
}

describe("validarEntrada", () => {
  it("pide una pregunta al final y recorta el historial", () => {
    expect(validarEntrada({})).toEqual({ ok: false, error: "Falta la pregunta." });
    expect(validarEntrada({ mensajes: [{ rol: "asistente", texto: "hola" }] })).toMatchObject({ ok: false });
    const muchos = Array.from({ length: 30 }, (_, i) => ({ rol: i % 2 ? "asistente" : "usuario", texto: `m${i}` }));
    muchos.push({ rol: "usuario", texto: "última" });
    const r = validarEntrada({ mensajes: muchos });
    expect(r.ok && r.mensajes.length).toBe(16);
  });
});

describe("herramientas", () => {
  it("buscar_catalogos guarda la fuente; buscar_facturas descarta fechas mal escritas", async () => {
    const d = deps();
    const fuentes = new Map<string, Fuente>();
    const salida = JSON.parse(await ejecutarHerramienta("buscar_catalogos", JSON.stringify({ consulta: "manilla" }), d, fuentes));
    expect(salida[0].ref).toBe("c1");
    expect([...fuentes.values()]).toEqual([{ ref: "c1", catalogo_id: "vbh--ventana", titulo: "greenteQ ventana", proveedor: "VBH Iberia", pagina: 3, url: "https://vbh/v.pdf", uso_interno: false }]);
    await ejecutarHerramienta("buscar_catalogos", JSON.stringify({ consulta: "manilla llave" }), d, fuentes);
    expect(fuentes.size).toBe(1); // la misma página conserva su referencia
    await ejecutarHerramienta("buscar_facturas", JSON.stringify({ producto: "laminado", desde: "2026-01-01", hasta: "ayer" }), d, fuentes);
    expect(d.buscarLineas).toHaveBeenCalledWith(expect.objectContaining({ texto: "laminado", proveedor: undefined, desde: "2026-01-01", hasta: undefined }));
    expect(await ejecutarHerramienta("otra", "{}", d, fuentes)).toMatch(/desconocida/);
  });

  it("mostrar_foto marca la página con las palabras a resaltar; con una referencia que no existe, avisa", async () => {
    const d = deps();
    const fuentes = new Map<string, Fuente>();
    await ejecutarHerramienta("buscar_catalogos", JSON.stringify({ consulta: "manilla" }), d, fuentes);
    expect(await ejecutarHerramienta("mostrar_foto", JSON.stringify({ ref: "c9" }), d, fuentes)).toMatch(/no es de ninguna/);
    expect(await ejecutarHerramienta("mostrar_foto", JSON.stringify({ ref: "c1", marcar: "Secustik 7015, de" }), d, fuentes)).toMatch(/Foto preparada/);
    expect([...fuentes.values()][0].foto).toEqual({ marcar: ["Secustik", "7015"] });
  });
});

describe("buscar_referencia", () => {
  it("busca el código en catálogos y facturas, y las páginas llevan marca para el enlace", async () => {
    const pagina = { catalogo_id: "aramar--catalogo-6-0", proveedor: "Aramar", titulo: "Catálogo 6.0", url: null, pagina: 12, uso_interno: false, texto: "G800 Guía…" };
    const d = deps({ buscarReferencia: vi.fn(async () => [pagina]), buscarLineas: vi.fn(async () => [{ producto: "Guía G800 inox" }]) });
    const fuentes = new Map<string, Fuente>();
    const salida = JSON.parse(await ejecutarHerramienta("buscar_referencia", JSON.stringify({ referencia: " G-800 " }), d, fuentes));
    expect(d.buscarReferencia).toHaveBeenCalledWith("G-800");
    expect(d.buscarLineas).toHaveBeenCalledWith({ texto: "G-800", orden: "reciente", limite: 15 });
    expect(salida.catalogos[0]).toMatchObject({ ref: "c1", pagina: 12 });
    expect(salida.facturas).toEqual([{ producto: "Guía G800 inox" }]);
    expect(fuentes.size).toBe(1);
  });

  it("sin coincidencias lo dice, y con menos de 3 letras o cifras no busca", async () => {
    const d = deps();
    expect(await ejecutarHerramienta("buscar_referencia", JSON.stringify({ referencia: "ZZ9999" }), d, new Map())).toMatch(/no aparece/);
    expect(await ejecutarHerramienta("buscar_referencia", JSON.stringify({ referencia: "a-1" }), d, new Map())).toMatch(/al menos 3/);
    expect(d.buscarReferencia).toHaveBeenCalledOnce();
  });

  it("las instrucciones piden dar siempre la referencia del producto y buscar por código", async () => {
    const { sistema } = await import("../logica.ts");
    expect(sistema("2026-12-01")).toMatch(/da siempre su referencia/);
    expect(sistema("2026-12-01")).toMatch(/buscar_referencia/);
  });
});

describe("manejarChat", () => {
  it("sin permiso responde lo que diga la autorización", async () => {
    const r = await manejarChat(pregunta(), deps({ autorizar: async () => ({ ok: false, response: new Response("no", { status: 403 }) }) }));
    expect(r.status).toBe(403);
  });

  it("sin clave dice qué secreto falta", async () => {
    const r = await manejarChat(pregunta(), deps({ clave: "" }));
    expect(r.status).toBe(503);
    expect((await r.json()).error).toMatch(/OPENAI_API_KEY_CHAT/);
  });

  it("usa la herramienta de catálogos y devuelve la respuesta con sus fuentes", async () => {
    const fetchSim = vi.fn()
      .mockResolvedValueOnce(respuestaOpenAI({ role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "buscar_catalogos", arguments: '{"consulta":"manilla oscilobatiente"}' } }] }))
      .mockResolvedValueOnce(respuestaOpenAI({ role: "assistant", content: "En VBH greenteQ ventana, pág. 3." }));
    const d = deps({ fetch: fetchSim as unknown as typeof fetch });
    const r = await manejarChat(pregunta(), d);
    expect(r.status).toBe(200);
    const cuerpo = await r.json();
    expect(cuerpo.respuesta).toBe("En VBH greenteQ ventana, pág. 3.");
    expect(cuerpo.fuentes).toHaveLength(1);
    const segunda = JSON.parse(fetchSim.mock.calls[1][1].body);
    expect(segunda.messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "t1" });
    expect(segunda.messages[0].content).toMatch(/Hoy es martes 2026-12-01/);
    expect(d.registrar).toHaveBeenCalledOnce();
  });

  it("si el modelo no existe prueba con el de respaldo", async () => {
    const fetchSim = vi.fn()
      .mockResolvedValueOnce(respuestaOpenAI({ code: "model_not_found", message: "The model does not exist" }, 404))
      .mockResolvedValueOnce(respuestaOpenAI({ role: "assistant", content: "Hola" }));
    const r = await manejarChat(pregunta(), deps({ fetch: fetchSim as unknown as typeof fetch, modelo: async () => ({ modelo: "gpt-raro", respaldo: "gpt-5.4-mini" }) }));
    expect((await r.json()).modelo).toBe("gpt-5.4-mini");
  });

  it("no da más de MAX_PASOS vueltas: la última va sin herramientas", async () => {
    const herramienta = respuestaOpenAI({ role: "assistant", content: null, tool_calls: [{ id: "t", type: "function", function: { name: "buscar_proyectos", arguments: "{}" } }] });
    const fetchSim = vi.fn(async (_u: string, init: { body: string }) =>
      JSON.parse(init.body).tools ? herramienta.clone() : respuestaOpenAI({ role: "assistant", content: "Fin" }));
    const r = await manejarChat(pregunta(), deps({ fetch: fetchSim as unknown as typeof fetch }));
    expect((await r.json()).respuesta).toBe("Fin");
    expect(fetchSim).toHaveBeenCalledTimes(MAX_PASOS);
  });
});

describe("facturas: herramientas nuevas", () => {
  it("buscar_facturas pasa patrón, precios, orden y límite, y descarta lo que no vale", async () => {
    const d = deps();
    await ejecutarHerramienta("buscar_facturas", JSON.stringify({ producto: "silicona", patron: "n-(16|25)", proveedor: "aramr", precio_min: "2,5", precio_max: 10, orden: "reciente", limite: 500 }), d, new Map());
    expect(d.buscarLineas).toHaveBeenCalledWith({ texto: "silicona", patron: "n-(16|25)", proveedor: "aramr", desde: undefined, hasta: undefined, precioMin: 2.5, precioMax: 10, orden: "reciente", limite: 100 });
    await ejecutarHerramienta("buscar_facturas", JSON.stringify({ producto: "x", orden: "lo que sea", desde: "2026-13-45" }), d, new Map());
    expect(d.buscarLineas).toHaveBeenLastCalledWith(expect.objectContaining({ orden: undefined, desde: undefined }));
  });

  it("sin resultados sugiere cómo seguir buscando", async () => {
    const salida = JSON.parse(await ejecutarHerramienta("buscar_facturas", JSON.stringify({ producto: "nada" }), deps(), new Map()));
    expect(salida.resultado).toMatch(/menos palabras/);
  });

  it("un regex roto vuelve como error explicado para que la IA lo corrija", async () => {
    const d = deps({ buscarLineas: vi.fn(async () => { throw new Error("invalid regular expression: parentheses () not balanced"); }) });
    const salida = JSON.parse(await ejecutarHerramienta("buscar_facturas", JSON.stringify({ patron: "(" }), d, new Map()));
    expect(salida.error).toMatch(/expresión regular válida/);
  });

  it("buscar_documentos, resumen_facturas y buscar_proveedores pasan sus filtros", async () => {
    const d = deps({ resumenFacturas: vi.fn(async () => [{ grupo: "TOTAL", total: 10 }]) });
    await ejecutarHerramienta("buscar_documentos", JSON.stringify({ numero: "FV-412", importe_min: 3000, estado: "con_alertas", orden: "importe_alto" }), d, new Map());
    expect(d.buscarDocumentos).toHaveBeenCalledWith(expect.objectContaining({ numero: "FV-412", importeMin: 3000, estado: "con_alertas", orden: "importe_alto" }));
    const r = JSON.parse(await ejecutarHerramienta("resumen_facturas", JSON.stringify({ agrupar: "mes", proveedor: "hierros", desde: "2026-01-01" }), d, new Map()));
    expect(r[0].grupo).toBe("TOTAL");
    expect(d.resumenFacturas).toHaveBeenCalledWith({ agrupar: "mes", proveedor: "hierros", producto: undefined, patron: undefined, desde: "2026-01-01", hasta: undefined });
    await ejecutarHerramienta("buscar_proveedores", JSON.stringify({ texto: "herrajes elx" }), d, new Map());
    expect(d.buscarProveedores).toHaveBeenCalledWith("herrajes elx");
  });

  it("el calendario trae ya calculadas las fechas relativas", () => {
    const c = calendario("2026-12-04");
    expect(c).toContain("Hoy es viernes 2026-12-04");
    expect(c).toContain("el mes pasado 2026-11-01 a 2026-11-30");
    expect(c).toContain("el trimestre pasado (T3 de 2026) 2026-07-01 a 2026-09-30");
    expect(c).toContain("la semana pasada 2026-11-23 a 2026-11-29");
    expect(calendario("2026-01-15")).toContain("el trimestre pasado (T4 de 2025) 2025-10-01 a 2025-12-31");
    expect(calendario("2026-03-10")).toContain("el mes pasado 2026-02-01 a 2026-02-28");
  });

  it("la fecha de hoy es la de España, no la UTC", () => {
    expect(hoyEnEspana(new Date("2026-12-04T23:30:00Z"))).toBe("2026-12-05");
    expect(hoyEnEspana(new Date("2026-07-01T21:59:00Z"))).toBe("2026-07-01");
  });

  it("las instrucciones piden entender erratas, usar el resumen para totales y reintentar", () => {
    const s = sistema("2026-12-04");
    expect(s).toMatch(/No pidas que lo escriban exacto/);
    expect(s).toMatch(/Nunca sumes ni cuentes tú a mano/);
    expect(s).toMatch(/no te rindas a la primera/);
  });
});
