// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { jsPDF as JsPDF } from "jspdf";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { crearPdfDocumento } from "../pdfDocumento";
import type { ConfigVentas, DocumentoVenta } from "../tipos";

// Con el tipo de letra incrustado el archivo no guarda el texto legible: se anota todo lo que se escribe.
const escrito = vi.hoisted(() => [] as string[]);
vi.mock("jspdf", async (original) => {
  const m = await original<typeof import("jspdf")>();
  class Anotado extends m.jsPDF {
    constructor(...a: ConstructorParameters<typeof m.jsPDF>) {
      super(...a);
      const text = this.text.bind(this) as (...x: unknown[]) => JsPDF;
      (this as unknown as { text: (...x: unknown[]) => JsPDF }).text = (...x) => { escrito.push([x[0]].flat().join(" ")); return text(...x); };
    }
  }
  return { ...m, jsPDF: Anotado };
});

// El PDF de un albarán o una factura con el código de la ficha del cliente en su recuadro.
beforeAll(() => {
  vi.stubGlobal("fetch", async (ruta: string) => new Response(readFileSync(resolve("public", ruta.replace(/^\//, "")))));
  // FileReader del navegador, lo justo para pasar el tipo de letra a base64.
  vi.stubGlobal("FileReader", class {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(b: Blob) {
      b.arrayBuffer().then((a) => { this.result = `data:;base64,${Buffer.from(a).toString("base64")}`; this.onload?.(); });
    }
  });
});

const documento = {
  id: "d1", tipo: "factura", serie: "F", ejercicio: 2026, numero: 7, fecha: "2026-12-15", estado: "emitida", rectifica_id: null,
  cliente_nombre: "Cristales Ana", cliente_nif: "12345678Z", cliente_direccion: null, cliente_cp: null, cliente_poblacion: null, cliente_provincia: null, cliente_pais: null,
  regimen_iva: "general", referencia: null, validez_dias: null, desglose: [], vencimientos: [], total: 0, neto: 0, base_imponible: 0, cuota_iva: 0, cuota_recargo: 0,
  retencion_importe: 0, retencion_pct: 0, descuento_pct: 0, pronto_pago_pct: 0, observaciones: null,
} as unknown as DocumentoVenta;

const textoDe = async (codigoCliente?: string | null) => {
  escrito.length = 0;
  await crearPdfDocumento({ documento, lineas: [], config: {} as ConfigVentas, codigoCliente });
  return escrito.join("\n");
};

describe("PDF de venta: código de cliente", () => {
  it("sale en el recuadro del cliente cuando la ficha lo tiene", async () => {
    expect(await textoDe("430")).toMatch(/C.digo de cliente: 430/);
  });
  it("no sale si el cliente no tiene código", async () => {
    expect(await textoDe(null)).not.toMatch(/digo de cliente/);
  });
});
