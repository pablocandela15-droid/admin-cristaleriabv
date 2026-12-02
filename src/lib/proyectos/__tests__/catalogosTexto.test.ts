import { describe, expect, it } from "vitest";
import { leerCatalogo, paraImportar } from "../catalogosTexto";

const cab = (extra = "") => `---\nid: persilevante--tarifa\nproveedor: PersiLevante\ntitulo: Tarifa persianas\nurl: https://drive.google.com/file/d/x/view\n${extra}---\n`;
const fila = (codigo: string) => `Eje octogonal 40 mm acero galvanizado código ${codigo} precio 12,50 € la unidad\n`;

describe("leerCatalogo", () => {
  it("parte por el pie «Página N de M» y respeta el número de página", () => {
    const cuerpo = [1, 2, 3, 4].map((n) => `${fila(`10000000${n}`)}TARIFA SUJETA A VARIACIONES Página ${n} de 4\n`).join("");
    const filas = leerCatalogo(cab() + cuerpo);
    expect(filas.map((f) => f.pagina)).toEqual([1, 2, 3, 4]);
    expect(filas[2].texto).toContain("100000003");
    expect(filas[0].uso_interno).toBe(false);
  });

  it("marca de uso interno lo que lo dice en la cabecera, y lo prepara para importar", () => {
    const filas = leerCatalogo(cab("nota: Texto extraído. Uso interno. Precios propios.\n") + fila("1234567890"));
    expect(filas).toHaveLength(1);
    expect(filas[0].uso_interno).toBe(true);
    expect(paraImportar(filas)).toEqual({
      catalogo_id: "persilevante--tarifa", proveedor: "PersiLevante", titulo: "Tarifa persianas", url: "https://drive.google.com/file/d/x/view",
      uso_interno: true, paginas: [{ pagina: 1, texto: expect.stringContaining("1234567890") }],
    });
  });

  it("sin cabecera avisa", () => {
    expect(() => leerCatalogo("hola")).toThrow(/cabecera/);
  });
});
