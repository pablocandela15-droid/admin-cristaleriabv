// @vitest-environment node
/**
 * Simulador «Así quedará tu baño» (web-simulador): catálogo con los datos reales (Profiltek 2026/27), validación de la
 * petición, tamaño de salida, cuándo se rechaza una foto, lo que lleva el prompt y el recorrido completo de la función
 * con OpenAI simulado (análisis + edición), límites, prueba del panel y registro del gasto.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("https://esm.sh/@supabase/supabase-js@2.57.4", () => ({ createClient: vi.fn() }));
// @ts-expect-error módulo .mjs sin tipos (lo usa también scripts/conocimiento-a-sql.mjs)
import { filasCatalogo } from "../../../conocimiento/filas.mjs";
import {
  catalogoParaWeb, cuerpoEdicion, fotoDeFila, fotosOfrecidas, manejarSimulador, MODELO_IMAGEN_POR_DEFECTO, validarGenerar,
  vistasPendientes, type DependenciasSimulador, type FotoCatalogo, type Reserva, type VistaColor,
} from "../logica.ts";
import { fichaProducto, leerEscena, promptAcabado, promptEdicion, tamanoSalida, veredicto, type Escena } from "../prompt.ts";

const CATALOGO = JSON.parse(readFileSync(resolve(__dirname, "../../../conocimiento/profiltek--catalogo-seleccion-2026-27.json"), "utf8"));
const FOTOS: FotoCatalogo[] = filasCatalogo(CATALOGO).map((f: Record<string, unknown>) => fotoDeFila(f)!);
const foto = (id: string) => FOTOS.find((f) => f.id === id)!;
const FOTO_CLIENTE = "data:image/jpeg;base64," + "A".repeat(4000);

const ESCENA_OK: Escena = {
  es_bano: true, hay_personas: false, zona: "plato", mampara_existente: false, cortina: true, esquina: false,
  ubicacion: "Shower tray on the right, closed by walls on three sides; the glass goes along the front edge.",
  luz: "Warm ceiling light from the top left.", camara: "Eye level, wide lens.", motivo_rechazo: "",
};

describe("catálogo", () => {
  it("todas las fotos del catálogo real se entienden, con su modelo", () => {
    expect(FOTOS.every(Boolean)).toBe(true);
    expect(FOTOS.length).toBe(CATALOGO.fotos.length);
    const f = foto("profiltek-hp307-negro");
    expect(f.modelo.perfileria).toBe("minima");
    expect(f.modelo.acabados).toContain("negro");
    expect(f.url).toBe("/conocimiento/profiltek/profiltek-hp307-negro.webp");
  });

  it("la web recibe un elemento por modelo con todas sus fotos y sin precios", () => {
    const modelos = catalogoParaWeb(FOTOS);
    expect(modelos.length).toBe(new Set(CATALOGO.fotos.map((f: { modelo: string }) => f.modelo)).size);
    const ec226 = modelos.find((m) => m.id.endsWith(":ecus-ec226") || m.fotos.some((x) => x.id === "profiltek-ec226-plata-2"))!;
    expect(ec226.fotos.map((x) => x.id)).toEqual(expect.arrayContaining(["profiltek-ec226-plata", "profiltek-ec226-plata-2"]));
    expect(JSON.stringify(modelos)).not.toMatch(/€|precio|tarifa/i);
  });

  it("solo los catálogos elegidos (vacío = todos)", () => {
    expect(fotosOfrecidas(FOTOS, []).length).toBe(FOTOS.length);
    expect(fotosOfrecidas(FOTOS, ["otro"]).length).toBe(0);
  });
});

describe("validarGenerar", () => {
  const base = { foto: FOTO_CLIENTE, ancho: 1500, alto: 2000, foto_id: "profiltek-hp307-negro" };
  it("acepta una petición correcta y limpia la nota", () => {
    const r = validarGenerar({ ...base, acabado: "oro", nota: "  a la\nizquierda  " });
    expect(r.ok && r.e).toMatchObject({ acabado: "oro", vidrio: null, nota: "a la izquierda", prueba: false, modelo: null });
  });
  it("rechaza fotos que no son imágenes, pequeñas o sin mampara", () => {
    expect(validarGenerar({ ...base, foto: "data:text/html;base64,AAAA" }).ok).toBe(false);
    expect(validarGenerar({ ...base, ancho: 100 }).ok).toBe(false);
    expect(validarGenerar({ ...base, foto_id: "../x" }).ok).toBe(false);
  });
  it("el modelo y la calidad solo cuentan en la prueba, y solo modelos de imagen", () => {
    const visitante = validarGenerar({ ...base, modelo: "gpt-image-2", calidad: "max" });
    expect(visitante.ok && [visitante.e.modelo, visitante.e.calidad]).toEqual([null, null]);
    expect(validarGenerar({ ...base, prueba: true, modelo: "gpt-5.4-mini" }).ok).toBe(false);
    const p = validarGenerar({ ...base, prueba: true, modelo: "gpt-image-2.6-flare", calidad: "xhigh" });
    expect(p.ok && [p.e.modelo, p.e.calidad]).toEqual(["gpt-image-2.6-flare", "xhigh"]);
  });
});

describe("tamaño de salida", () => {
  it("conserva la proporción de la foto con lados múltiplos de 16", () => {
    for (const [w, h] of [[3024, 4032], [4032, 3024], [1080, 1920], [2000, 2000], [500, 4000]]) {
      const [sw, sh] = tamanoSalida(w, h).split("x").map(Number);
      expect(sw % 16).toBe(0);
      expect(sh % 16).toBe(0);
      expect(sw * sh).toBeGreaterThanOrEqual(655_360);
      const r = Math.min(3, Math.max(1 / 3, w / h));
      expect(Math.abs(sw / sh - r) / r).toBeLessThan(0.03);
    }
  });
});

describe("veredicto de la foto", () => {
  const ducha = foto("profiltek-hp307-negro").modelo;
  const banera = FOTOS.find((f) => f.modelo.ubicacion === "banera")!.modelo;
  const angular = FOTOS.find((f) => f.modelo.configuracion === "angular")!.modelo;
  it("rechaza lo que no es un baño, con personas o sin ducha", () => {
    expect(veredicto({ ...ESCENA_OK, es_bano: false, motivo_rechazo: "Es una cocina." }, ducha)).toEqual({ ok: false, mensaje: "Es una cocina." });
    expect(veredicto({ ...ESCENA_OK, hay_personas: true }, ducha).ok).toBe(false);
    expect(veredicto({ ...ESCENA_OK, zona: "ninguna" }, ducha).ok).toBe(false);
  });
  it("no pone una mampara de bañera en un plato (ni al revés)", () => {
    expect(veredicto(ESCENA_OK, banera).ok).toBe(false);
    expect(veredicto({ ...ESCENA_OK, zona: "banera" }, ducha).ok).toBe(false);
    expect(veredicto({ ...ESCENA_OK, zona: "banera" }, banera)).toEqual({ ok: true, aviso: null });
  });
  it("un modelo de esquina en un hueco de tres paredes se hace, con aviso", () => {
    const v = veredicto(ESCENA_OK, angular);
    expect(v.ok && v.aviso).toMatch(/esquina/);
  });
  it("sin análisis, se hace", () => {
    expect(veredicto(null, ducha)).toEqual({ ok: true, aviso: null });
    expect(leerEscena("no es json")).toBeNull();
    expect(leerEscena(JSON.stringify(ESCENA_OK))).toEqual(ESCENA_OK);
  });
});

describe("prompt", () => {
  const m = foto("profiltek-hp307-negro").modelo;
  it("lleva la ficha exacta del modelo, el acabado y el vidrio elegidos", () => {
    const ficha = fichaProducto(m, "oro", "satinado");
    expect(ficha).toContain(m.nombre);
    expect(ficha).toMatch(/gold/);
    expect(ficha).toMatch(/frosted/);
    if (m.guia_inferior === false) expect(ficha).toMatch(/NO bottom track/);
  });
  it("dice dónde va, qué quitar, y avisa si el acabado de la foto del catálogo es otro", () => {
    const p = promptEdicion(m, "oro", "transparente", [{ color: "negro", vidrio: "transparente" }], ESCENA_OK, "a la derecha");
    expect(p).toContain(ESCENA_OK.ubicacion);
    expect(p).toMatch(/shower curtain/);
    expect(p).toMatch(/different finish/);
    expect(p).not.toMatch(/different glass/);
    expect(p).toMatch(/Keep everything else in Image 1 exactly/);
    expect(p).toContain("a la derecha");
    expect(p).toMatch(/Image 2: official catalogue photo/);
    expect(p).not.toMatch(/\n{3,}/);
  });
  it("el cuerpo de la edición pide JPEG con la foto del cliente primero", () => {
    const c = cuerpoEdicion("gpt-image-2.6-sunburst", "high", "p", [FOTO_CLIENTE, "data:image/webp;base64,BBBB"], "1024x1536");
    expect(c).toMatchObject({ model: "gpt-image-2.6-sunburst", quality: "high", output_format: "jpeg", size: "1024x1536" });
    expect((c.images as { image_url: string }[])[0].image_url).toBe(FOTO_CLIENTE);
  });
});

// ─── La función entera, con OpenAI simulado ─────────────────────────────────

function preparar(opciones: { activo?: boolean; reserva?: Reserva; escena?: Escena | null; imagen?: { status: number; cuerpo: unknown }[]; clave?: string; vistas?: VistaColor[]; ocupadas?: string[] } = {}) {
  const llamadas: { url: string; cuerpo: Record<string, unknown> | null }[] = [];
  const respuestasImagen = [...(opciones.imagen ?? [{ status: 200, cuerpo: { data: [{ b64_json: "Z".repeat(2000) }], usage: { input_tokens: 3000, output_tokens: 6000 } } }])];
  const fetchFalso = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const cuerpo = init?.body ? JSON.parse(String(init.body)) : null;
    llamadas.push({ url: u, cuerpo });
    if (u.includes("/conocimiento/")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/webp" } });
    if (u.endsWith("/chat/completions")) {
      if (opciones.escena === null) return new Response("{}", { status: 500 });
      return Response.json({ choices: [{ message: { content: JSON.stringify(opciones.escena ?? ESCENA_OK) } }], usage: { prompt_tokens: 900, completion_tokens: 200 } });
    }
    if (u.endsWith("/images/edits")) {
      const r = respuestasImagen.shift() ?? { status: 500, cuerpo: {} };
      return new Response(JSON.stringify(r.cuerpo), { status: r.status });
    }
    return new Response("no", { status: 404 });
  });
  const registrar = vi.fn(async () => {});
  const marcar = vi.fn(async () => {});
  const reclamar = vi.fn(async (modelo: string, color: string, _origen: string) => !(opciones.ocupadas ?? []).includes(`${modelo}|${color}`));
  const guardar = vi.fn(async (_m: string, _c: string, jpeg: Uint8Array | null, _t: unknown, _e: string | null) => (jpeg ? "https://sb/vista.jpg" : null));
  const reservar = vi.fn(async () => opciones.reserva ?? ({ ok: true, id: 7, modelo: MODELO_IMAGEN_POR_DEFECTO, calidad: "high" } as Reserva));
  const deps: DependenciasSimulador = {
    clave: opciones.clave ?? "sk-test",
    fetch: fetchFalso as unknown as typeof fetch,
    ip: () => "1.2.3.4",
    sal: "sal",
    urlWeb: "https://web.example",
    autorizarPrueba: async (req) => (req.headers.get("authorization") === "Bearer bueno"
      ? { ok: true, userId: "u1" }
      : { ok: false, response: new Response(JSON.stringify({ error: "No" }), { status: 401 }) }),
    estado: async () => ({ activo: opciones.activo ?? true, catalogos: [] }),
    fotos: async () => FOTOS,
    reservar,
    marcar,
    registrar,
    autorizarServidor: (req) => (req.headers.get("x-ocr-secret") === "secreto" ? null : new Response("{}", { status: 401 })),
    vistas: { listar: async () => opciones.vistas ?? [], reclamar, guardar },
  };
  return { deps, llamadas, registrar, marcar, reservar, reclamar, guardar };
}

const pedir = (cuerpo: unknown, cabeceras: Record<string, string> = {}) =>
  new Request("https://x/functions/v1/web-simulador", { method: "POST", body: JSON.stringify(cuerpo), headers: cabeceras });
const generar = (extra: Record<string, unknown> = {}) =>
  pedir({ accion: "generar", foto: FOTO_CLIENTE, ancho: 3024, alto: 4032, foto_id: "profiltek-hp307-negro", ...extra });

describe("manejarSimulador", () => {
  it("catálogo: apagado no enseña modelos; encendido, sí", async () => {
    let { deps } = preparar({ activo: false });
    expect(await (await manejarSimulador(pedir({ accion: "catalogo" }), deps)).json()).toEqual({ activo: false, modelos: [] });
    ({ deps } = preparar());
    const r = await (await manejarSimulador(pedir({ accion: "catalogo" }), deps)).json();
    expect(r.activo).toBe(true);
    expect(r.modelos.length).toBeGreaterThan(10);
  });

  it("genera: analiza, descarga las fotos del modelo, edita con la foto del cliente primero y registra el gasto", async () => {
    const { deps, llamadas, registrar, marcar } = preparar();
    const res = await manejarSimulador(generar({ acabado: "oro" }), deps);
    const datos = await res.json();
    expect(res.status).toBe(200);
    expect(datos.imagen).toMatch(/^data:image\/jpeg;base64,Z+$/);
    expect(datos.acabado).toBe("oro");
    expect(datos.prompt).toBeUndefined();
    const edicion = llamadas.find((l) => l.url.endsWith("/images/edits"))!.cuerpo!;
    expect(edicion.size).toBe(tamanoSalida(3024, 4032));
    expect((edicion.images as { image_url: string }[])[0].image_url).toBe(FOTO_CLIENTE);
    expect((edicion.images as unknown[]).length).toBeGreaterThan(1);
    expect(String(edicion.prompt)).toContain(ESCENA_OK.ubicacion);
    expect(llamadas.some((l) => l.url === "https://web.example/conocimiento/profiltek/profiltek-hp307-negro.webp")).toBe(true);
    expect(marcar).not.toHaveBeenCalled();
    const usos = (registrar.mock.calls[0] as unknown[])[0] as { modelo: string; prompt: number; completion: number }[];
    expect(usos.map((u) => [u.modelo, u.prompt, u.completion])).toEqual([["gpt-5.4-mini", 900, 200], [MODELO_IMAGEN_POR_DEFECTO, 3000, 6000]]);
  });

  it("rechaza la foto sin gastar la imagen", async () => {
    const { deps, llamadas, marcar } = preparar({ escena: { ...ESCENA_OK, hay_personas: true } });
    const res = await manejarSimulador(generar(), deps);
    expect(res.status).toBe(422);
    expect((await res.json()).rechazada).toBe(true);
    expect(llamadas.some((l) => l.url.endsWith("/images/edits"))).toBe(false);
    expect(marcar).toHaveBeenCalledWith(7, "rechazada");
  });

  it("si el análisis falla, la imagen se hace igual", async () => {
    const { deps } = preparar({ escena: null });
    expect((await manejarSimulador(generar(), deps)).status).toBe(200);
  });

  it("en un límite no llama a OpenAI y da un mensaje para el cliente", async () => {
    const { deps, llamadas } = preparar({ reserva: { ok: false, motivo: "limite_ip" } });
    const datos = await (await manejarSimulador(generar(), deps)).json();
    expect(datos).toMatchObject({ ok: false, motivo: "limite_ip" });
    expect(datos.mensaje).toMatch(/máximo/);
    expect(llamadas.filter((l) => l.url.includes("openai")).length).toBe(0);
  });

  it("si OpenAI falla, lo apunta como error y no enseña detalles al cliente", async () => {
    const { deps, marcar } = preparar({ imagen: [{ status: 500, cuerpo: { error: { message: "boom interno" } } }] });
    const res = await manejarSimulador(generar(), deps);
    expect(res.status).toBe(502);
    expect((await res.json()).error).not.toMatch(/boom/);
    expect(marcar).toHaveBeenCalledWith(7, "error");
  });

  it("si el modelo elegido no existe, prueba con el de por defecto", async () => {
    const { deps, llamadas } = preparar({
      reserva: { ok: true, id: 1, modelo: "gpt-image-9", calidad: "high" },
      imagen: [{ status: 404, cuerpo: { error: { code: "model_not_found", message: "does not exist" } } }, { status: 200, cuerpo: { data: [{ b64_json: "Q".repeat(2000) }] } }],
    });
    const datos = await (await manejarSimulador(generar(), deps)).json();
    expect(datos.modelo).toBe(MODELO_IMAGEN_POR_DEFECTO);
    expect(llamadas.filter((l) => l.url.endsWith("/images/edits")).map((l) => l.cuerpo!.model)).toEqual(["gpt-image-9", MODELO_IMAGEN_POR_DEFECTO]);
  });

  it("la prueba del panel exige sesión con permiso y devuelve el prompt y el análisis", async () => {
    const { deps, reservar } = preparar({ activo: false });
    expect((await manejarSimulador(generar({ prueba: true }), deps)).status).toBe(401);
    const res = await manejarSimulador(generar({ prueba: true, calidad: "medium" }), { ...deps });
    expect(res.status).toBe(401);
    const ok = await manejarSimulador(
      new Request("https://x", { method: "POST", headers: { authorization: "Bearer bueno" }, body: JSON.stringify({ accion: "generar", foto: FOTO_CLIENTE, ancho: 2000, alto: 1500, foto_id: "profiltek-hp307-negro", prueba: true, calidad: "medium" }) }),
      deps,
    );
    const datos = await ok.json();
    expect(ok.status).toBe(200);
    expect(datos.prompt).toMatch(/PHOTOREALISM/);
    expect(datos.escena).toEqual(ESCENA_OK);
    expect(reservar).toHaveBeenLastCalledWith(expect.any(String), true);
  });

  it("una mampara que no está en el catálogo no se acepta", async () => {
    const { deps } = preparar();
    expect((await manejarSimulador(generar({ foto_id: "no-existe" }), deps)).status).toBe(400);
  });

  it("sin clave de OpenAI, para el visitante es como apagado", async () => {
    const { deps } = preparar({ clave: "" });
    expect(await (await manejarSimulador(generar(), deps)).json()).toMatchObject({ ok: false, motivo: "apagado" });
  });
});

// ─── Vistas por color ───────────────────────────────────────────────────────

describe("vistas por color", () => {
  const modeloDe = (fotoId: string) => foto(fotoId).modelo;

  it("faltan los acabados de cada modelo que no tienen foto real ni vista hecha", () => {
    const pend = vistasPendientes(FOTOS, []);
    const sa310 = modeloDe("profiltek-sa310-negro");
    const colores = pend.filter((p) => p.modelo.id === sa310.id).map((p) => p.color);
    expect(colores).toEqual(["plata"]);
    const hecha: VistaColor = { modelo_id: sa310.id, color: "plata", estado: "ok", url: "https://sb/a.jpg", ancho: 1024, alto: 1536 };
    expect(vistasPendientes(FOTOS, [hecha]).some((p) => p.modelo.id === sa310.id)).toBe(false);
    // Una con error se vuelve a intentar.
    expect(vistasPendientes(FOTOS, [{ ...hecha, estado: "error", url: null }]).some((p) => p.modelo.id === sa310.id)).toBe(true);
  });

  it("el catálogo de la web lleva las vistas hechas, no las que fallaron ni las de colores con foto real", () => {
    const sa310 = modeloDe("profiltek-sa310-negro");
    const vistas: VistaColor[] = [
      { modelo_id: sa310.id, color: "plata", estado: "ok", url: "https://sb/plata.jpg", ancho: 1024, alto: 1536 },
      { modelo_id: sa310.id, color: "negro", estado: "ok", url: "https://sb/negro.jpg", ancho: 1024, alto: 1536 },
      { modelo_id: sa310.id, color: "oro", estado: "error", url: null, ancho: null, alto: null },
    ];
    const m = catalogoParaWeb(FOTOS, vistas).find((x) => x.id === sa310.id)!;
    expect(m.vistas).toEqual([{ color: "plata", url: "https://sb/plata.jpg", ancho: 1024, alto: 1536 }]);
    expect(catalogoParaWeb(FOTOS).every((x) => x.vistas.length === 0)).toBe(true);
  });

  it("el prompt cambia solo el metal de la mampara", () => {
    const p = promptAcabado(modeloDe("profiltek-sa310-negro"), "negro", "plata");
    expect(p).toMatch(/Current finish of the metal: Negro mate/);
    expect(p).toMatch(/New finish: Plata/);
    expect(p).toMatch(/pixel-identical/);
  });

  it("sin la cabecera del servidor no genera nada", async () => {
    const { deps, llamadas } = preparar();
    expect((await manejarSimulador(pedir({ accion: "vista" }), deps)).status).toBe(401);
    expect(llamadas.length).toBe(0);
  });

  it("genera el siguiente color que falta a partir de la foto real y la guarda", async () => {
    const pend = vistasPendientes(FOTOS, []);
    const { deps, llamadas, guardar, registrar } = preparar({ ocupadas: [`${pend[0].modelo.id}|${pend[0].color}`] });
    const res = await manejarSimulador(pedir({ accion: "vista" }, { "x-ocr-secret": "secreto" }), deps);
    const datos = await res.json();
    expect(res.status).toBe(200);
    // La primera estaba cogida por otra llamada: hace la segunda.
    expect(datos).toMatchObject({ ok: true, modelo: pend[1].modelo.id, color: pend[1].color, url: "https://sb/vista.jpg" });
    const edicion = llamadas.find((l) => l.url.endsWith("/images/edits"))!.cuerpo!;
    expect((edicion.images as unknown[]).length).toBe(1);
    expect(String(edicion.prompt)).toContain("ONLY change is the finish");
    expect(guardar).toHaveBeenCalledWith(pend[1].modelo.id, pend[1].color, expect.any(Uint8Array), expect.objectContaining({ ancho: expect.any(Number) }), null);
    expect((registrar.mock.calls[0] as unknown[])[1]).toMatchObject({ disparador: "vistas" });
  });

  it("si OpenAI falla, la marca como error", async () => {
    const { deps, guardar } = preparar({ imagen: [{ status: 500, cuerpo: { error: { message: "boom" } } }] });
    const res = await manejarSimulador(pedir({ accion: "vista" }, { "x-ocr-secret": "secreto" }), deps);
    expect(res.status).toBe(502);
    expect(guardar).toHaveBeenCalledWith(expect.any(String), expect.any(String), null, null, expect.any(String));
  });

  it("si no falta ninguna, no gasta", async () => {
    const vistas = vistasPendientes(FOTOS, []).map((p) => ({ modelo_id: p.modelo.id, color: p.color, estado: "ok" as const, url: "u", ancho: 1, alto: 1 }));
    const { deps, llamadas } = preparar({ vistas });
    expect(await (await manejarSimulador(pedir({ accion: "vista" }, { "x-ocr-secret": "secreto" }), deps)).json()).toEqual({ ok: true, pendientes: 0 });
    expect(llamadas.length).toBe(0);
  });
});
