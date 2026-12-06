// Archivos que se suben al chat: qué tipos valen, cómo se leen los de texto, Excel y fotos, y los errores que se enseñan.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ invoke: vi.fn(), leerTextoPdf: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: h.invoke } } }));
vi.mock("@/lib/pintarPdf", () => ({ leerTextoPdf: h.leerTextoPdf }));

import { entradaDesde, escribirZip } from "../../../../supabase/functions/_shared/xlsx-celdas";
import {
  adjuntoParaEnviar, decodificarTexto, detallePendiente, ErrorArchivo, leerArchivo, MAX_BYTES_ARCHIVO, MAX_LETRAS_ARCHIVO, rangos, resumenAdjunto, tamanoLegible, tipoDeArchivo,
} from "../archivosChat";

const cod = new TextEncoder();
const fichero = (partes: BlobPart[], nombre: string, tipo = "") => new File(partes, nombre, { type: tipo });

beforeEach(() => {
  h.invoke.mockReset();
  h.leerTextoPdf.mockReset();
});

describe("tipo de archivo", () => {
  it("lo saca de la extensión o del tipo, y explica los que no se pueden leer", () => {
    expect(tipoDeArchivo({ name: "Tarifa 2026.PDF", type: "" })).toBe("pdf");
    expect(tipoDeArchivo({ name: "precios.xlsx", type: "" })).toBe("excel");
    expect(tipoDeArchivo({ name: "sin-extension", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).toBe("excel");
    expect(tipoDeArchivo({ name: "carta.docx", type: "" })).toBe("word");
    expect(tipoDeArchivo({ name: "IMG_0012.HEIC", type: "" })).toBe("imagen");
    expect(tipoDeArchivo({ name: "foto", type: "image/png" })).toBe("imagen");
    expect(tipoDeArchivo({ name: "movimientos.csv", type: "" })).toBe("texto");
    expect(() => tipoDeArchivo({ name: "antiguo.xls", type: "" })).toThrow(/formato antiguo \(\.xls\)/);
    expect(() => tipoDeArchivo({ name: "carta.doc", type: "" })).toThrow(/\.docx o como PDF/);
    expect(() => tipoDeArchivo({ name: "hoja.numbers", type: "" })).toThrow(/Expórtalo a PDF/);
    expect(() => tipoDeArchivo({ name: "video.mp4", type: "video/mp4" })).toThrow(ErrorArchivo);
  });
});

describe("textos de ayuda", () => {
  it("tamaños, resúmenes, rangos de páginas y lo que se enseña bajo el nombre", () => {
    expect(tamanoLegible(340 * 1024)).toBe("340 KB");
    expect(tamanoLegible(1.25 * 1024 * 1024)).toBe("1,3 MB");
    expect(resumenAdjunto({ tipo: "pdf", paginas: 1 })).toBe("PDF · 1 página");
    expect(resumenAdjunto({ tipo: "pdf", paginas: 12, conIA: true })).toBe("PDF · 12 páginas · leído con IA");
    expect(resumenAdjunto({ tipo: "excel", hojas: ["A", "B"] })).toBe("Excel · 2 hojas");
    expect(resumenAdjunto({ tipo: "imagen" })).toBe("Foto · leída con IA");
    expect(rangos([9, 3, 4, 5, 4])).toBe("3-5 y 9");
    expect(rangos([13, 14, 20, 22])).toBe("13-14, 20 y 22");
    expect(detallePendiente({ id: "1", nombre: "a.pdf", tamano: 10, tipo: "pdf", estado: "leyendo" })).toBe("Leyendo…");
    expect(detallePendiente({ id: "1", nombre: "a.pdf", tamano: 10, tipo: "pdf", estado: "error", error: "Está protegido." })).toBe("Está protegido.");
    expect(detallePendiente({ id: "1", nombre: "a.pdf", tamano: 2048, tipo: "pdf", estado: "listo", adjunto: { id: "1", nombre: "a.pdf", tipo: "pdf", tamano: 2048, texto: "x", paginas: 20, avisos: ["Faltan páginas."] } }))
      .toBe("PDF · 20 páginas · 2 KB · leído en parte");
  });

  it("los ficheros de texto se leen en UTF-8 y, si no lo son, como los de Windows (los CSV de Excel)", () => {
    expect(decodificarTexto(cod.encode("Señor;1,50 €"))).toBe("Señor;1,50 €");
    expect(decodificarTexto(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toBe("A");
    expect(decodificarTexto(new Uint8Array([0x53, 0x65, 0xf1, 0x6f, 0x72, 0x3b, 0x80]))).toBe("Señor;€");
    expect(decodificarTexto(new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0xf1, 0x00]))).toBe("Añ");
  });
});

describe("leerArchivo", () => {
  it("un CSV entra tal cual, con los saltos de línea normalizados", async () => {
    const avances: string[] = [];
    const a = await leerArchivo(fichero(["ref;precio\r\nVL-44;45,30\r\n"], "tarifa.csv", "text/csv"), { alAvance: (t) => avances.push(t) });
    expect(a).toMatchObject({ nombre: "tarifa.csv", tipo: "texto", texto: "ref;precio\nVL-44;45,30" });
    expect(a.recortado).toBeUndefined();
    expect(avances).toEqual(["Leyendo el archivo…"]);
    expect(adjuntoParaEnviar(a)).toEqual({ nombre: "tarifa.csv", tipo: "texto", texto: "ref;precio\nVL-44;45,30" });
  });

  it("un texto larguísimo se recorta y avisa", async () => {
    const a = await leerArchivo(fichero(["a".repeat(MAX_LETRAS_ARCHIVO + 10)], "enorme.txt"));
    expect(a.texto).toHaveLength(MAX_LETRAS_ARCHIVO);
    expect(a).toMatchObject({ recortado: true, avisos: ["Es muy largo: solo se ha leído el principio."] });
    expect(adjuntoParaEnviar(a).recortado).toBe(true);
  });

  it("un Excel de verdad se pasa a texto con sus hojas", async () => {
    const xml = (t: string) => entradaDesde(t.split("|")[0], cod.encode(t.split("|")[1]));
    const zip = escribirZip(await Promise.all([
      xml(`xl/workbook.xml|<workbook xmlns:r="x"><sheets><sheet name="Tarifa" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      xml(`xl/_rels/workbook.xml.rels|<Relationships><Relationship Id="rId1" Type="http://x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
      xml(`xl/worksheets/sheet1.xml|<worksheet><sheetData><row r="1"><c r="A1" t="str"><v>Templado 10 mm</v></c><c r="B1"><v>58.75</v></c></row></sheetData></worksheet>`),
    ]));
    const a = await leerArchivo(fichero([zip], "tarifa.xlsx"));
    expect(a).toMatchObject({ tipo: "excel", hojas: ["Tarifa"], texto: "=== Hoja «Tarifa» ===\n1: Templado 10 mm | 58,75" });
  });

  it("un PDF con páginas escaneadas las lee con IA y avisa de las que se quedan sin leer", async () => {
    h.invoke.mockResolvedValue({ data: { texto: "TOTAL 1.531,86" }, error: null });
    h.leerTextoPdf.mockImplementation(async (_datos: ArrayBuffer, op: { leerEscaneada: (jpeg: Blob, hoja: number, total: number) => Promise<string>; alAvance: (h: number, t: number, ia: boolean) => void }) => {
      op.alAvance(1, 20, false);
      op.alAvance(2, 20, true);
      const leida = await op.leerEscaneada(new Blob(["jpeg"], { type: "image/jpeg" }), 2, 20);
      return { total: 20, hojas: [{ n: 1, texto: "Presupuesto 2026-014", conIA: false }, { n: 2, texto: leida, conIA: true }, { n: 3, texto: "", conIA: false }], sinLeer: [3, 14, 15, 16], recortado: false };
    });
    const avances: string[] = [];
    const a = await leerArchivo(fichero(["%PDF-1.4"], "presupuesto.pdf", "application/pdf"), { alAvance: (t) => avances.push(t) });
    expect(a).toMatchObject({ tipo: "pdf", paginas: 20, conIA: true, texto: "=== Página 1 ===\nPresupuesto 2026-014\n\n=== Página 2 ===\nTOTAL 1.531,86" });
    expect(a.avisos?.[0]).toMatch(/Las páginas 3 y 14-16 están escaneadas y no se han leído/);
    expect(avances).toEqual(["Abriendo el PDF…", "Leyendo la página 1 de 20…", "Leyendo con IA la página 2 de 20 (está escaneada)…"]);
    expect(h.invoke).toHaveBeenCalledWith("proyectos-chat", { body: { accion: "leer_imagen", imagen: "anBlZw==", tipo: "image/jpeg", nombre: "presupuesto.pdf", pagina: 2 } });
  });

  it("explica los PDF con contraseña, los dañados y los que no tienen nada que leer", async () => {
    h.leerTextoPdf.mockRejectedValueOnce(Object.assign(new Error("No password given"), { name: "PasswordException" }));
    await expect(leerArchivo(fichero(["%PDF"], "a.pdf"))).rejects.toThrow(/protegido con contraseña/);
    h.leerTextoPdf.mockRejectedValueOnce(new Error("Invalid PDF structure"));
    await expect(leerArchivo(fichero(["%PDF"], "a.pdf"))).rejects.toThrow(/puede que esté dañado/);
    h.leerTextoPdf.mockResolvedValueOnce({ total: 1, hojas: [{ n: 1, texto: " ", conIA: false }], sinLeer: [1], recortado: false });
    await expect(leerArchivo(fichero(["%PDF"], "a.pdf"))).rejects.toThrow(/No se ha podido leer nada del PDF/);
    h.leerTextoPdf.mockRejectedValueOnce(new ErrorArchivo("Falta la clave de OpenAI del chat."));
    await expect(leerArchivo(fichero(["%PDF"], "a.pdf"))).rejects.toThrow("Falta la clave de OpenAI del chat.");
  });

  it("no acepta archivos vacíos, enormes ni lo que no es un Excel aunque lo parezca", async () => {
    await expect(leerArchivo(fichero([], "vacio.csv"))).rejects.toThrow("El archivo está vacío.");
    const enorme = fichero(["x"], "enorme.pdf");
    Object.defineProperty(enorme, "size", { value: MAX_BYTES_ARCHIVO + 1 });
    await expect(leerArchivo(enorme)).rejects.toThrow(/el máximo son 25 MB/);
    await expect(leerArchivo(fichero(["no es un zip"], "falso.xlsx"))).rejects.toThrow(/No se ha podido abrir el Excel/);
    await expect(leerArchivo(fichero(["  \n "], "blanco.txt"))).rejects.toThrow("El archivo no tiene texto.");
  });
});
