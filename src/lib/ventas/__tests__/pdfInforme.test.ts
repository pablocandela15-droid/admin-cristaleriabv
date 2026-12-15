import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { crearPdfInforme, lineaFiltro, nombreArchivoInforme } from "../pdfInforme";
import { filaDeFactura } from "../informes";

// Las fuentes se leen del disco en vez de pedirlas al servidor.
vi.stubGlobal("fetch", async (ruta: string) => {
  const datos = readFileSync(path.join(process.cwd(), "public", ruta));
  return { ok: true, blob: async () => new Blob([datos]) };
});

const filtro = { desde: "2026-01-01", hasta: "2026-12-31", cliente_id: null, soloPendientes: true };
const filas = Array.from({ length: 90 }, (_, i) => filaDeFactura({
  id: String(i), serie: "A", ejercicio: 2026, numero: i + 1, fecha: "2026-11-01", origen: "panel", cliente_id: `c${i % 7}`,
  cliente_nombre: `CLIENTE ${i % 7} CON UN NOMBRE MUY LARGO PARA VER QUE SE RECORTA S.L.`, total: 100 + i, cobrado: i % 3 ? 0 : 50,
  cliente: { codigo: (i % 7) + 1 }, cobros: i % 3 ? [] : [{ fecha: "2026-11-10" }],
}));

describe("PDF del extracto", () => {
  it("por cliente y por facturas, con varias páginas", async () => {
    for (const modo of ["cliente", "factura"] as const) {
      const doc = await crearPdfInforme({ modo, filtro, filas, empresa: "CRISTALERIA BAIX VINALOPO S.L.", ahora: new Date(2026, 11, 9, 13, 25, 32) });
      expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    }
    const vacio = await crearPdfInforme({ modo: "cliente", filtro, filas: [], empresa: null });
    expect(vacio.getNumberOfPages()).toBe(1);
  });

  it("dice qué se ha pedido y el archivo lleva el informe y las fechas", () => {
    expect(lineaFiltro(filtro, "2 - HIERROS JATIVA S.L.")).toBe("Facturas emitidas con fecha entre 01/01/2026 y 31/12/2026, del cliente 2 - HIERROS JATIVA S.L., con importe pendiente");
    expect(nombreArchivoInforme("cliente", filtro)).toBe("Extracto-de-cobros-por-cliente-2026-01-01-a-2026-12-31.pdf");
  });
});
