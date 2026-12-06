// @vitest-environment node
// Texto de un Excel y de un Word para el chat: con un libro y un documento pequeños hechos aquí (zip de verdad).
import { describe, expect, it } from "vitest";
import { entradaDesde, ErrorXlsx, escribirZip } from "../../../../supabase/functions/_shared/xlsx-celdas";
import { clasesDeEstilo, numeroLlano, textoDeExcel, textoDeWord } from "../leerOffice";

const cod = new TextEncoder();
const zip = async (partes: Array<[string, string]>) => escribirZip(await Promise.all(partes.map(([nombre, xml]) => entradaDesde(nombre, cod.encode(xml)))));

const ESTILOS = `<styleSheet><numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="166" formatCode="[$-C0A]hh:mm"/></numFmts>` +
  `<cellXfs count="6"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="10"/><xf numFmtId="14"/><xf numFmtId="166"/></cellXfs></styleSheet>`;
const CADENAS = `<sst><si><t>Referencia</t></si><si><t>Descripción</t></si><si><t>Precio</t></si><si><t>Laminar 4+4 &amp; butiral</t></si><si><t>Dos\nlíneas</t></si></sst>`;
const LIBRO = `<workbook xmlns:r="x"><sheets><sheet name="Tarifa 2026" sheetId="1" r:id="rId1"/><sheet name="Vacía" sheetId="2" r:id="rId2"/><sheet name="Notas" sheetId="3" r:id="rId3"/></sheets></workbook>`;
const RELS = `<Relationships><Relationship Id="rId1" Type="http://x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://x/worksheet" Target="worksheets/sheet2.xml"/>` +
  `<Relationship Id="rId3" Type="http://x/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://x/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
const HOJA1 = `<worksheet><sheetData>` +
  `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>` +
  `<row r="2"><c r="A2" t="str"><v>VL-44</v></c><c r="B2" t="s"><v>3</v></c><c r="C2" s="2"><v>45.300000000000004</v></c><c r="D2" s="3"><v>0.21</v></c><c r="E2" s="1"><v>46339</v></c></row>` +
  `<row r="3"><c r="A3" s="2"/><c r="B3" s="2"/></row>` +
  `<row r="5"><c r="A5" t="s"><v>4</v></c><c r="C5"><f>C2*1000</f><v>45300</v></c><c r="D5" t="b"><v>1</v></c><c r="E5" s="5"><v>0.5</v></c><c r="F5" s="4"><v>46339.75</v></c></row>` +
  `</sheetData></worksheet>`;
const HOJA3 = `<worksheet><sheetData><row r="2"><c r="B2" t="inlineStr"><is><t>Precios sin IVA</t></is></c></row></sheetData></worksheet>`;

const excel = () => zip([
  ["[Content_Types].xml", "<Types/>"], ["xl/workbook.xml", LIBRO], ["xl/_rels/workbook.xml.rels", RELS], ["xl/styles.xml", ESTILOS], ["xl/sharedStrings.xml", CADENAS],
  ["xl/worksheets/sheet1.xml", HOJA1], ["xl/worksheets/sheet2.xml", "<worksheet><sheetData/></worksheet>"], ["xl/worksheets/sheet3.xml", HOJA3],
]);

describe("texto de un Excel", () => {
  it("saca todas las hojas con datos, fila a fila, con números, fechas, horas y porcentajes legibles", async () => {
    const r = await textoDeExcel(await excel());
    expect(r.hojas).toEqual(["Tarifa 2026", "Notas"]);
    expect(r.recortado).toBe(false);
    expect(r.texto).toBe([
      "=== Hoja «Tarifa 2026» ===",
      "1: Referencia | Descripción | Precio",
      "2: VL-44 | Laminar 4+4 & butiral | 45,3 | 21 % | 13/11/2026",
      "5: Dos líneas |  | 45300 | Sí | 12:00 | 13/11/2026 18:00",
      "",
      "=== Hoja «Notas» ===",
      "2:  | Precios sin IVA",
    ].join("\n"));
  });

  it("se para al llegar al tope de letras y lo dice", async () => {
    const r = await textoDeExcel(await excel(), 70);
    expect(r.recortado).toBe(true);
    expect(r.texto).toBe("=== Hoja «Tarifa 2026» ===\n1: Referencia | Descripción | Precio");
  });

  it("lo que no es un Excel da un error con su porqué", async () => {
    await expect(textoDeExcel(cod.encode("esto no es un zip"))).rejects.toBeInstanceOf(ErrorXlsx);
    await expect(textoDeExcel(await zip([["word/document.xml", "<w:document/>"]]))).rejects.toThrow(/no es un libro de excel/i);
  });

  it("reconoce los formatos de fecha, hora y porcentaje, y escribe los números como aquí", () => {
    expect(clasesDeEstilo(ESTILOS)).toEqual([null, "fecha", null, "porcentaje", "fecha", "hora"]);
    expect(clasesDeEstilo(`<numFmts><numFmt numFmtId="170" formatCode="mmmm"/><numFmt numFmtId="171" formatCode="0.0%"/><numFmt numFmtId="172" formatCode="#,##0 &quot;días&quot;"/></numFmts><cellXfs><xf numFmtId="170"/><xf numFmtId="171"/><xf numFmtId="172"/><xf numFmtId="20"/></cellXfs>`))
      .toEqual(["fecha", "porcentaje", null, "hora"]);
    expect(numeroLlano(1234.5)).toBe("1234,5");
    expect(numeroLlano(0.1 + 0.2)).toBe("0,3");
    expect(numeroLlano(-7)).toBe("-7");
    expect(numeroLlano(Number.NaN)).toBe("");
  });
});

const DOCUMENTO = `<w:document><w:body>` +
  `<w:p><w:r><w:t>Presupuesto </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">2026-014 &amp; anexos</w:t></w:r></w:p>` +
  `<w:p/>` +
  `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Concepto</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Importe</w:t></w:r></w:p></w:tc></w:tr>` +
  `<w:tr><w:tc><w:p><w:r><w:t>Mampara</w:t></w:r></w:p><w:p><w:r><w:t>de ducha</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>420,00 €</w:t></w:r></w:p></w:tc></w:tr></w:tbl>` +
  `<w:p><w:r><w:t>Validez:</w:t><w:tab/><w:t>30 días</w:t><w:br/><w:t>Portes aparte</w:t></w:r></w:p>` +
  `<w:sectPr/></w:body></w:document>`;

describe("texto de un Word", () => {
  it("saca párrafos y tablas en el orden del documento", async () => {
    const r = await textoDeWord(await zip([["[Content_Types].xml", "<Types/>"], ["word/document.xml", DOCUMENTO]]));
    expect(r.texto).toBe("Presupuesto 2026-014 & anexos\n\nConcepto | Importe\nMampara de ducha | 420,00 €\n\nValidez:\t30 días\nPortes aparte");
    expect(r.recortado).toBe(false);
  });

  it("recorta al tope y rechaza lo que no es un .docx", async () => {
    const r = await textoDeWord(await zip([["word/document.xml", DOCUMENTO]]), 11);
    expect(r).toEqual({ texto: "Presupuesto", recortado: true });
    await expect(textoDeWord(await excel())).rejects.toThrow(/No es un documento de Word/);
  });
});
