import { describe, expect, it } from "vitest";
import { calcularTotales, cantidad, euros, fechaCorta, importe, importeLinea, ivaDeTipo, recargoDe, sumarDias, vencimientosDe } from "../calculos";
import { CONFIG_VENTAS_POR_DEFECTO as CFG, documentoAbierto, numeroDocumento } from "../tipos";

// Los mismos casos que scripts/test-ventas.mjs comprueba contra la base: lo que se ve al escribir es lo que se guarda.
const SIN = { regimen_iva: "general" as const, recargo_equivalencia: false, descuento_pct: 0, pronto_pago_pct: 0, retencion_pct: 0 };

describe("importe de una línea", () => {
  it("cantidad × precio − descuentos en cascada, a 2 decimales", () => {
    expect(importeLinea({ cantidad: 3, precio: 19.5 })).toBe(58.5);
    expect(importeLinea({ cantidad: 2, precio: 30, dto1: 10 })).toBe(54);
    expect(importeLinea({ cantidad: 1, precio: 100, dto1: 10, dto2: 5, dto3: 2 })).toBe(83.79);
    expect(importeLinea({ cantidad: -1, precio: 50 })).toBe(-50);
  });
  it("redondea como la base (el medio céntimo, hacia arriba) sin errores de coma flotante", () => {
    expect(importeLinea({ cantidad: 1, precio: 1.005 })).toBe(1.01);
    expect(importeLinea({ cantidad: 3, precio: 0.335 })).toBe(1.01); // 1,005
    expect(importeLinea({ cantidad: 1.15, precio: 0.5 })).toBe(0.58); // 0,575
    expect(importeLinea({ cantidad: -1, precio: 1.005 })).toBe(-1.01);
    expect(importeLinea({ cantidad: 0.1, precio: 0.2 })).toBe(0.02);
    expect(importeLinea({ cantidad: 1.2345, precio: 19.1234 })).toBe(23.61);
  });
});

describe("totales del documento", () => {
  it("separa por tipo de IVA", () => {
    const t = calcularTotales([
      { cantidad: 3, precio: 19.5, iva_pct: 21 }, { cantidad: 2, precio: 30, dto1: 10, iva_pct: 21 },
      { cantidad: 1, precio: 100, iva_pct: 10 }, { cantidad: 0, precio: 0, iva_pct: 21 },
    ], SIN, CFG);
    expect([t.neto, t.base_imponible, t.cuota_iva, t.total]).toEqual([212.5, 212.5, 33.63, 246.13]);
    expect(t.desglose.map((g) => [g.iva_pct, g.base, g.cuota])).toEqual([[21, 112.5, 23.63], [10, 100, 10]]);
  });
  it("descuento, pronto pago, recargo de equivalencia y retención", () => {
    const t = calcularTotales([{ cantidad: 1, precio: 100, iva_pct: 21 }, { cantidad: 1, precio: 50, iva_pct: 10 }],
      { regimen_iva: "general", recargo_equivalencia: true, descuento_pct: 10, pronto_pago_pct: 2, retencion_pct: 15 }, CFG);
    expect([t.neto, t.base_imponible, t.cuota_iva, t.cuota_recargo, t.retencion_importe, t.total]).toEqual([150, 132.3, 22.93, 5.21, 19.85, 140.59]);
    expect(t.desglose.map((g) => [g.recargo_pct, g.recargo])).toEqual([[5.2, 4.59], [1.4, 0.62]]);
  });
  it("sin IVA en los regímenes exentos, en un solo bloque", () => {
    const t = calcularTotales([{ cantidad: 1, precio: 100, iva_pct: 21 }, { cantidad: 1, precio: 50, iva_pct: 10 }],
      { ...SIN, regimen_iva: "intracomunitario", recargo_equivalencia: true }, CFG);
    expect([t.base_imponible, t.cuota_iva, t.cuota_recargo, t.total, t.desglose.length]).toEqual([150, 0, 0, 150, 1]);
  });
  it("una rectificativa sale en negativo", () => {
    const t = calcularTotales([{ cantidad: -1, precio: 50, iva_pct: 21 }], SIN, CFG);
    expect([t.base_imponible, t.cuota_iva, t.total]).toEqual([-50, -10.5, -60.5]);
  });
  it("sin líneas, todo a cero", () => {
    expect(calcularTotales([], SIN, CFG)).toEqual({ neto: 0, base_imponible: 0, cuota_iva: 0, cuota_recargo: 0, retencion_importe: 0, total: 0, desglose: [] });
  });
});

describe("tipos de IVA y vencimientos", () => {
  it("el % de cada tipo de artículo y su recargo", () => {
    expect(["general", "reducido", "superreducido", "exento"].map((t) => ivaDeTipo(t as never, CFG))).toEqual([21, 10, 4, 0]);
    expect([21, 10, 4, 7].map((p) => recargoDe(p, CFG))).toEqual([5.2, 1.4, 0.5, 0]);
  });
  it("vencimientos a partes iguales con el pico en el último", () => {
    expect(vencimientosDe(484, "2026-12-15", [30, 60])).toEqual([{ fecha: "2027-01-14", importe: 242 }, { fecha: "2027-02-13", importe: 242 }]);
    expect(vencimientosDe(100, "2026-01-31", [30, 60, 90]).map((v) => v.importe)).toEqual([33.33, 33.33, 33.34]);
    expect(vencimientosDe(100, "2026-01-31", [])).toEqual([]);
    expect(sumarDias("2026-02-27", 2)).toBe("2026-03-01");
  });
});

describe("cómo se enseñan", () => {
  it("el número según de dónde viene el documento", () => {
    expect(numeroDocumento({ serie: "A", ejercicio: 2026, numero: 7, origen: "panel" })).toBe("A-2026-0007");
    expect(numeroDocumento({ serie: "1", ejercicio: 2025, numero: 123, origen: "factusol" })).toBe("1-000123");
    expect(numeroDocumento({ serie: "A", ejercicio: 2026, numero: null, origen: "panel" })).toBe("Borrador");
  });
  it("qué documentos se pueden editar", () => {
    expect(documentoAbierto({ tipo: "factura", estado: "borrador", origen: "panel" })).toBe(true);
    // Las facturas emitidas también se editan (conservan número y fecha).
    expect(documentoAbierto({ tipo: "factura", estado: "emitida", origen: "panel" })).toBe(true);
    expect(documentoAbierto({ tipo: "presupuesto", estado: "aceptado", origen: "panel" })).toBe(true);
    expect(documentoAbierto({ tipo: "presupuesto", estado: "pendiente", origen: "factusol" })).toBe(false);
    // Los albaranes y las facturas de Factusol sí se editan (una nueva importación no pisa lo retocado).
    expect(documentoAbierto({ tipo: "factura", estado: "emitida", origen: "factusol" })).toBe(true);
    expect(documentoAbierto({ tipo: "albaran", estado: "pendiente", origen: "factusol" })).toBe(true);
    expect(documentoAbierto({ tipo: "albaran", estado: "facturado", origen: "factusol" })).toBe(true);
  });
  it("fechas y cantidades", () => {
    expect(fechaCorta("2026-12-10")).toBe("10/12/2026");
    expect(cantidad(2)).toBe("2");
    // Los miles llevan punto siempre, también por debajo de 10.000 (el espacio antes de € es el de no separación).
    expect(importe(3026.2)).toBe("3.026,20");
    expect(euros(3026.2).replace(/\s/g, " ")).toBe("3.026,20 €");
    expect(importe(999.5)).toBe("999,50");
    expect(cantidad(1.5)).toBe("1,5");
  });
});
