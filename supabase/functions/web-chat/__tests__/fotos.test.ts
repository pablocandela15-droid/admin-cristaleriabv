// @vitest-environment node
/**
 * Fotos del chat de la web con la base de conocimiento real (catálogo Profiltek 2026/27): cuándo se enseñan, qué se
 * entiende de la pregunta (color, perfilería, apertura, forma, medidas, sin guía…) y qué fotos salen. Si alguien cambia
 * el catálogo o las palabras clave y una de estas conversaciones deja de dar lo esperado, el test lo dice.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error módulo .mjs sin tipos (lo usa también scripts/conocimiento-a-sql.mjs)
import { filasCatalogo } from "../../../conocimiento/filas.mjs";
import {
  aMilimetros, bloqueFotos, describirFoto, elegirFotos, extraerFiltros, extraerMedidas, fotoDeBook, fotoDeCatalogo, fotoParaWeb,
  hayQueEnsenar, productoParaWeb, MAX_FOTOS, type FotoConocimiento,
} from "../fotos.ts";

const CATALOGO = JSON.parse(readFileSync(resolve(__dirname, "../../../conocimiento/profiltek--catalogo-seleccion-2026-27.json"), "utf8"));
const FOTOS: FotoConocimiento[] = filasCatalogo(CATALOGO).map((f: Record<string, unknown>) => fotoDeCatalogo(f)!);
const porId = new Map(FOTOS.map((f) => [f.id, f]));

/** Conversación alterna cliente / asistente empezando por el cliente. */
const conv = (...textos: string[]) => textos.map((content, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content }));
const elegir = (...textos: string[]) => elegirFotos(conv(...textos), FOTOS);
const fotosDe = (...textos: string[]) => (elegir(...textos)?.fotos ?? []).map((f) => porId.get(f.id)!);

describe("base de conocimiento", () => {
  it("todas las fotos del catálogo tienen modelo, categoría, imagen y atributos básicos", () => {
    expect(FOTOS.length).toBe(CATALOGO.fotos.length);
    for (const f of FOTOS) {
      expect(f.categoria).toBe("mamparas");
      expect(f.url).toMatch(/^\/conocimiento\/mamparas\/[a-z0-9-]+\.webp$/);
      expect(f.url + f.id).not.toMatch(/profiltek/i);
      expect(f.apertura, f.id).toBeTruthy();
      expect(f.configuracion, f.id).toBeTruthy();
      expect(f.color, f.id).toBeTruthy();
      expect(f.perfileria, f.id).toBeTruthy();
      expect(f.ancho && f.alto, f.id).toBeTruthy();
    }
  });

  it("no lleva precios ni tarifas", () => {
    const texto = JSON.stringify({ modelos: CATALOGO.modelos, fotos: CATALOGO.fotos });
    expect(texto).not.toMatch(/€|precio|tarifa|pvp/i);
  });

  it("cada foto apunta a un modelo que existe", () => {
    const modelos = new Set(CATALOGO.modelos.map((m: { id: string }) => m.id));
    for (const f of CATALOGO.fotos) expect(modelos.has(f.modelo), f.id).toBe(true);
  });
});

describe("medidas", () => {
  it.each([
    ["120x80", [1200, 800], null],
    ["90 x 90", [900, 900], null],
    ["1,40 m", [1400], null],
    ["de 160 cm", [1600], null],
    ["corredera de 1,60", [1600], null],
    ["un hueco de 1200 mm", [1200], null],
    ["mampara de 2,10 m de alto", [], 2100],
    ["de 80 de ancho", [800], null],
  ])("«%s»", (texto, anchos, alto) => {
    const m = extraerMedidas(texto);
    expect(m.anchos).toEqual(anchos);
    expect(m.alto).toBe(alto);
  });

  it("no confunde hojas, años ni grosores con medidas", () => {
    expect(extraerMedidas("mampara de 2 hojas").anchos).toEqual([]);
    expect(extraerMedidas("la puse hace 10 años").anchos).toEqual([]);
    expect(extraerMedidas("vidrio de 6 mm").anchos).toEqual([]);
  });

  it("pasa a milímetros según la unidad o el tamaño del número", () => {
    expect(aMilimetros("1,2")).toBe(1200);
    expect(aMilimetros("90")).toBe(900);
    expect(aMilimetros("1500")).toBe(1500);
    expect(aMilimetros("90", "cm")).toBe(900);
    expect(aMilimetros("20")).toBeNull();
  });
});

describe("qué entiende de la pregunta", () => {
  it("perfilería mínima en negro", () => {
    const f = extraerFiltros("Quiero una mampara negra con la perfilería mínima");
    expect(f).toMatchObject({ categoria: "mamparas", colores: ["negro"], perfileria: "minima" });
  });

  it("sinónimos de color, apertura y forma", () => {
    expect(extraerFiltros("mampara en dorado").colores).toEqual(["oro"]);
    expect(extraerFiltros("mampara cromada").colores).toEqual(["cromo"]);
    expect(extraerFiltros("mampara de puertas que se abren hacia fuera").apertura).toBe("abatible");
    expect(extraerFiltros("mampara de esquina").configuracion).toBe("angular");
    expect(extraerFiltros("mampara para la bañera").ubicacion).toBe("banera");
    expect(extraerFiltros("mampara con cristal mate").vidrio).toBe("satinado");
    expect(extraerFiltros("mampara negro mate").vidrio).toBeNull();
  });

  it("sin guía abajo", () => {
    expect(extraerFiltros("corredera sin guía abajo").sinGuia).toBe(true);
    expect(extraerFiltros("que no tenga carril en el suelo").sinGuia).toBe(true);
    expect(extraerFiltros("corredera negra").sinGuia).toBe(false);
  });
});

describe("cuándo enseña fotos", () => {
  it.each([
    ["quiero una mampara negra con la perfilería mínima"],
    ["enséñame mamparas abatibles"],
    ["fotos de mamparas"],
    ["tenéis mamparas de esquina 90x90?"],
    ["busco mampara para el plato de ducha"],
    // Erratas al escribir deprisa (09/12/2026: «maparas» no enseñaba fotos).
    ["que me de fotos de maparas con perfileria minima"],
    ["fotos de manparas negras"],
    ["quiero ver mamaparas correderas"],
    ["enséñame mampras de esquina"],
  ])("sí: «%s»", (texto) => {
    expect(hayQueEnsenar(conv(texto))).not.toBeNull();
  });

  it.each([
    ["¿cuánto cuesta una mampara?"],
    ["¿cómo limpio la mampara?"],
    ["quiero un espejo con luz"],
    ["hola, ¿qué horario tenéis?"],
    ["no me enseñes fotos de mamparas, solo dime el plazo"],
    ["correderas en blanco"], // sin decir mampara puede ser una ventana
    ["¿me mandáis el mapa para llegar?"],
  ])("no: «%s»", (texto) => {
    expect(hayQueEnsenar(conv(texto))).toBeNull();
  });

  it("sigue el hilo: «¿y en dorado?» después de pedir mamparas negras", () => {
    const f = hayQueEnsenar(conv("mampara negra con perfilería mínima", "Te enseño algunas.", "¿y en dorado?"));
    expect(f).toMatchObject({ colores: ["oro"], perfileria: "minima" });
  });
});

describe("qué fotos salen", () => {
  it("mampara negra con la perfilería mínima: solo negras de perfilería mínima, de modelos distintos", () => {
    const fotos = fotosDe("quiero una mampara negra con la perfileria minima");
    expect(fotos.length).toBeGreaterThanOrEqual(3);
    expect(fotos.length).toBeLessThanOrEqual(MAX_FOTOS);
    for (const f of fotos) expect([f.color, f.perfileria]).toEqual(["negro", "minima"]);
    expect(new Set(fotos.map((f) => f.grupo)).size).toBe(fotos.length);
  });

  it("corredera negra de 1,60 sin guía abajo: correderas negras sin guía donde caben 160 cm", () => {
    const e = elegir("mampara corredera de 1,60 negra sin guía abajo")!;
    expect(e.aflojado).toEqual([]);
    for (const f of e.fotos) {
      expect(f).toMatchObject({ apertura: "corredera", color: "negro", guia_inferior: false });
      const m = f.medidas!;
      expect(m.tipo).toBe("frontal");
      if (m.tipo === "frontal") {
        expect(1600).toBeGreaterThanOrEqual(m.min);
        expect(1600).toBeLessThanOrEqual(m.max);
      }
    }
  });

  it("esquina 90x90: solo angulares", () => {
    const fotos = fotosDe("tenéis mamparas de esquina 90x90?");
    expect(fotos.length).toBeGreaterThan(0);
    for (const f of fotos) expect(f.configuracion).toBe("angular");
  });

  it("bañera: solo de bañera; sin pedirla, ninguna de bañera delante", () => {
    for (const f of fotosDe("mampara para bañera")) expect(f.ubicacion).toBe("banera");
    expect(fotosDe("fotos de mamparas")[0].ubicacion).not.toBe("banera");
  });

  it("abatibles en dorado", () => {
    const fotos = fotosDe("enséñame mamparas abatibles en dorado");
    expect(fotos.length).toBeGreaterThan(0);
    for (const f of fotos) expect([f.apertura, f.color]).toEqual(["abatible", "oro"]);
  });

  it("perfil completo en blanco", () => {
    for (const f of fotosDe("mampara con perfilería completa en blanco")) expect([f.perfileria, f.color]).toEqual(["completa", "blanco"]);
  });

  it("al cambiar de color en el hilo cambian las fotos", () => {
    for (const f of fotosDe("mampara negra perfileria minima", "Claro, aquí tienes", "¿y en dorado?")) expect(f.color).toBe("oro");
  });

  it("si nada lo cumple todo, afloja lo menos importante y lo dice", () => {
    const e = elegir("quiero una mampara de 80 de ancho, fija, cristal mate")!;
    expect(e.fotos.length).toBeGreaterThan(0);
    expect(e.aflojado).toEqual(["vidrio"]);
    for (const f of e.fotos) expect(f.configuracion).toBe("fijo"); // panel fijo (ducha abierta), con o sin deflector
    expect(bloqueFotos(e, "catalogos")).toContain("no encajan el vidrio");
  });

  it("no repite lo que ya ha visto si hay otras que encajan", () => {
    const primera = elegir("quiero una mampara negra con la perfileria minima")!.fotos.map((f) => f.id);
    const segunda = elegirFotos(conv("quiero una mampara negra con la perfileria minima"), FOTOS, { vistas: primera })!.fotos.map((f) => f.id);
    expect(segunda[0]).not.toBe(primera[0]);
  });

  it("recuerda el color aunque ya haya visto las fotos de ese color: no enseña negras", () => {
    const primera = elegir("quiero una mampara dorada")!;
    for (const f of primera.fotos) expect(f.color).toBe("oro");
    const vistas = primera.fotos.map((f) => f.id);
    for (const siguiente of ["enséñame más", "¿y correderas?", "¿tenéis más modelos?"]) {
      const e = elegirFotos(conv("quiero una mampara dorada", "Te enseño algunas.", siguiente), FOTOS, { vistas })!;
      expect(e.filtros.colores, siguiente).toEqual(["oro"]);
      expect(e.fotos.length, siguiente).toBeGreaterThan(0);
      for (const f of e.fotos) expect(porId.get(f.id)!.color, siguiente).toBe("oro");
    }
  });

  it("recuerda lo dicho muchos mensajes atrás, hasta que se habla de otra cosa", () => {
    const largo = conv("busco una mampara dorada", "Mira estas.", "¿cómo se limpian?", "Con agua y jabón.", "¿la visita es gratis?", "Sí, en Crevillente.", "vale, ¿y correderas?");
    expect(hayQueEnsenar(largo)).toMatchObject({ colores: ["oro"], apertura: "corredera" });
    const otroTema = conv("busco una mampara dorada", "Mira estas.", "¿y espejos para el baño?", "Sí, a medida.", "vale, ¿y mamparas correderas?");
    expect(hayQueEnsenar(otroTema)).toMatchObject({ colores: [], apertura: "corredera" });
  });

  it("sin pregunta de mamparas no sale nada", () => {
    expect(elegir("¿cuánto cuesta una mampara?")).toBeNull();
  });
});

describe("lo que ve la IA y lo que recibe la web", () => {
  it("el bloque para la IA no lleva marca, modelos ni precios", () => {
    const bloque = bloqueFotos(elegir("quiero una mampara negra con la perfileria minima"), "catalogos")!;
    expect(bloque).toContain("FOTOS QUE VERÁ EL CLIENTE");
    expect(bloque).not.toMatch(/profiltek|hada|royal|fado|salma|€/i);
  });

  it("de un catálogo la web recibe solo la foto (sin título)", () => {
    const f = elegir("mampara negra")!.fotos[0];
    const web = fotoParaWeb(f);
    expect(web.titulo).toBeUndefined();
    expect(web.url).toBe(f.url);
    expect(web.alt).toBe(describirFoto(f));
    expect(web.alt).not.toMatch(/profiltek/i);
  });

  it("cada foto de catálogo lleva su producto para el presupuesto, con la referencia y lo que dijo el cliente", () => {
    const e = elegir("quiero una mampara negra corredera de 140 cm")!;
    const f = e.fotos[0];
    const web = fotoParaWeb(f, e.filtros);
    expect(web.producto).toMatchObject({ categoria: "mamparas", proveedor: "Profiltek", apertura: "corredera", color: "negro" });
    expect(web.producto!.referencia).toBe(`Profiltek · ${f.modelo}`);
    expect(web.producto!.pedido).toEqual({ anchos_mm: [1400] });
    expect(web.producto!.alto_mm).toBeGreaterThan(1000);
    expect(JSON.stringify(web.producto)).not.toMatch(/€|precio|tarifa/i);
    // Sin medidas en la conversación no hay «pedido».
    expect(productoParaWeb(f, { anchos: [], alto: null })!.pedido).toBeUndefined();
  });

  it("un book lleva como referencia su título; sin título no hay producto", () => {
    const book = fotoDeBook({ id: "f1", url: "https://x/f1.webp", titulo: "Mampara corredera negra" }, { id: "b1", servicio: "mamparas" });
    expect(productoParaWeb(book)).toMatchObject({ categoria: "mamparas", referencia: "Mampara corredera negra", apertura: "corredera", color: "negro" });
    expect(productoParaWeb(book)!.proveedor).toBeUndefined();
    const sinTitulo = fotoDeBook({ id: "f2", url: "https://x/f2.webp" }, { id: "b1", servicio: "mamparas" });
    expect(productoParaWeb(sinTitulo)).toBeNull();
  });

  it("de un book la web recibe la foto con su título, y puntúa por lo que dice el título", () => {
    const book = fotoDeBook({ id: "f1", url: "https://x/f1.webp", titulo: "Mampara corredera negra en Crevillente" }, { id: "b1", titulo: "Baños", servicio: "mamparas" });
    expect(book).toMatchObject({ categoria: "mamparas", apertura: "corredera", color: "negro" });
    expect(fotoParaWeb(book).titulo).toBe("Mampara corredera negra en Crevillente");
    const otro = fotoDeBook({ id: "f2", url: "https://x/f2.webp", titulo: "Mampara abatible blanca" }, { id: "b1", servicio: "mamparas" });
    const e = elegirFotos(conv("quiero una mampara corredera negra"), [otro, book])!;
    expect(e.fotos[0].id).toBe("book-f1");
  });
});
