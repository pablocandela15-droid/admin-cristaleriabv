import { describe, expect, it } from "vitest";
import { agruparPorCliente, anioDe, filaDeFactura, nombreCliente, sumar, tienePendiente, type FacturaConCobros } from "../informes";

const factura = (p: Partial<FacturaConCobros>): FacturaConCobros => ({
  id: "x", serie: "A", ejercicio: 2026, numero: 1, fecha: "2026-11-01", origen: "panel", cliente_id: "c1", cliente_nombre: "HIERROS JATIVA S.L.",
  total: 100, cobrado: 0, cliente: { codigo: 2 }, cobros: [], ...p,
});

describe("extracto de cobros", () => {
  it("cada factura con su número, el código del cliente, lo pendiente y la fecha del último cobro", () => {
    const f = filaDeFactura(factura({ total: "10771.24" as unknown as number, cobrado: "7180.82" as unknown as number, cobros: [{ fecha: "2026-11-05" }, { fecha: "2026-12-02" }, { fecha: "2026-11-20" }] }));
    expect(f.numero).toBe("A-2026-0001");
    expect(f.cliente_codigo).toBe("2");
    expect(f.pendiente).toBe(3590.42);
    expect(f.fecha_cobro).toBe("2026-12-02");
    expect(filaDeFactura(factura({ cliente: null })).cliente_codigo).toBeNull();
    expect(filaDeFactura(factura({ origen: "factusol", serie: "1", numero: 123 })).numero).toBe("1-000123");
  });

  it("lo cobrado del todo no tiene pendiente; una rectificativa sin devolver, sí", () => {
    expect(tienePendiente(filaDeFactura(factura({ total: 50, cobrado: 50 })))).toBe(false);
    expect(tienePendiente(filaDeFactura(factura({ total: -30, cobrado: 0 })))).toBe(true);
  });

  it("agrupa por cliente: por código (los que no tienen, al final), con sus facturas por fecha y sus totales", () => {
    const filas = [
      filaDeFactura(factura({ id: "1", numero: 5, fecha: "2026-11-30", cliente_id: "c43", cliente_nombre: "SUMIGLASS", cliente: { codigo: 43 }, total: 322.76 })),
      filaDeFactura(factura({ id: "2", numero: 3, fecha: "2026-11-05", cliente_id: "c43", cliente_nombre: "SUMIGLASS", cliente: { codigo: 43 }, total: 465.97 })),
      filaDeFactura(factura({ id: "3", numero: 4, fecha: "2026-10-01", cliente_id: null, cliente_nombre: "Cliente de mostrador", cliente: null, total: 10 })),
      filaDeFactura(factura({ id: "4", numero: 1, fecha: "2026-09-21", total: 10771.24, cobrado: 7180.82 })),
    ];
    const g = agruparPorCliente(filas);
    expect(g.map((x) => nombreCliente(x.codigo, x.nombre))).toEqual(["2 - HIERROS JATIVA S.L.", "43 - SUMIGLASS", "Cliente de mostrador"]);
    expect(g[1].filas.map((f) => f.id)).toEqual(["2", "1"]);
    expect(g[1]).toMatchObject({ facturas: 2, total: 788.73, cobrado: 0, pendiente: 788.73 });
    expect(sumar(filas)).toEqual({ facturas: 4, total: 11569.97, cobrado: 7180.82, pendiente: 4389.15 });
  });

  it("por defecto, el año de hoy", () => {
    expect(anioDe("2026-12-15")).toEqual({ desde: "2026-01-01", hasta: "2026-12-31" });
  });
});
