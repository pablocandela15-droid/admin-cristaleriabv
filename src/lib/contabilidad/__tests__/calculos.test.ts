import { describe, expect, it } from "vitest";
import { apuntesDeFactura, csv, cuadre, cuentaCompleta, cuentaCorta, fechasTrimestre, saldosAcumulados, totalesBalance, totalesIva, trimestreDe } from "../calculos";

describe("cuentas", () => {
  it("la cuenta corta se completa con ceros; el punto separa la raíz del final", () => {
    expect(cuentaCompleta("700", 8)).toBe("70000000");
    expect(cuentaCompleta("430.12", 8)).toBe("43000012");
    expect(cuentaCompleta(" 572. ", 8)).toBe("57200000");
    expect(cuentaCompleta("4300.5", 10)).toBe("4300000005");
    expect(cuentaCompleta("43000012", 8)).toBe("43000012");
    // Ya tiene los dígitos (o más): el punto solo se quita.
    expect(cuentaCompleta("430.00012", 8)).toBe("43000012");
    // Lo que no son cifras se deja para que la base lo rechace.
    expect(cuentaCompleta("abc", 8)).toBe("abc");
    expect(cuentaCompleta("", 8)).toBe("");
  });
  it("y se enseña corta", () => {
    expect(cuentaCorta("43000012", 8)).toBe("430.12");
    expect(cuentaCorta("70000000", 8)).toBe("700");
    expect(cuentaCorta("430", 8)).toBe("430");
    expect(cuentaCorta("4300", 8)).toBe("4300");
    for (const c of ["43000012", "57200001", "70000000", "47700021"]) expect(cuentaCompleta(cuentaCorta(c, 8), 8)).toBe(c);
  });
});

describe("cuadre de un asiento", () => {
  it("suma debe y haber sin arrastrar decimales", () => {
    expect(cuadre([{ debe: 0.1, haber: 0 }, { debe: 0.2, haber: 0 }, { debe: 0, haber: 0.3 }])).toEqual({ debe: 0.3, haber: 0.3, diferencia: 0, cuadra: true });
    expect(cuadre([{ debe: 121, haber: 0 }, { debe: 0, haber: 100 }])).toEqual({ debe: 121, haber: 100, diferencia: 21, cuadra: false });
  });
  it("un asiento vacío o a cero no cuadra", () => {
    expect(cuadre([]).cuadra).toBe(false);
    expect(cuadre([{ debe: 0, haber: 0 }]).cuadra).toBe(false);
  });
});

describe("registro de IVA", () => {
  it("cuotas por tipo, recargo y retención", () => {
    const t = totalesIva([{ base: 100, iva_pct: 21, recargo_pct: 5.2 }, { base: 50, iva_pct: 10, recargo_pct: 0 }, { base: 0, iva_pct: 4, recargo_pct: 0 }], 15);
    expect(t.lineas).toEqual([
      { base: 100, iva_pct: 21, cuota: 21, recargo_pct: 5.2, recargo: 5.2 },
      { base: 50, iva_pct: 10, cuota: 5, recargo_pct: 0, recargo: 0 },
    ]);
    expect(t).toMatchObject({ base: 150, cuota: 26, recargo: 5.2, retencion: 22.5, total: 158.7 });
  });
  it("redondea cada cuota al céntimo y vale en negativo (rectificativa)", () => {
    expect(totalesIva([{ base: 33.33, iva_pct: 21, recargo_pct: 0 }]).cuota).toBe(7);
    expect(totalesIva([{ base: 1.005, iva_pct: 0, recargo_pct: 0 }]).base).toBe(1.01);
    expect(totalesIva([{ base: -100, iva_pct: 21, recargo_pct: 0 }])).toMatchObject({ base: -100, cuota: -21, total: -121 });
    expect(totalesIva([])).toMatchObject({ lineas: [], base: 0, total: 0 });
  });
});

describe("apuntes que se proponen para una factura", () => {
  const cuentas = { tercero: "43000001", contrapartida: "70000000", iva: "47700000", retencion: "47300000" };
  it("emitida: cliente y retención al debe; ventas e IVA al haber", () => {
    const a = apuntesDeFactura("repercutido", totalesIva([{ base: 100, iva_pct: 21, recargo_pct: 5.2 }], 15), cuentas, "N/ Fra. A-1", "A-1");
    expect(a).toEqual([
      { cuenta: "43000001", concepto: "N/ Fra. A-1", documento: "A-1", debe: 111.2, haber: 0 },
      { cuenta: "47300000", concepto: "N/ Fra. A-1", documento: "A-1", debe: 15, haber: 0 },
      { cuenta: "70000000", concepto: "N/ Fra. A-1", documento: "A-1", debe: 0, haber: 100 },
      { cuenta: "47700000", concepto: "N/ Fra. A-1", documento: "A-1", debe: 0, haber: 26.2 },
    ]);
    expect(cuadre(a).cuadra).toBe(true);
  });
  it("recibida: gasto e IVA al debe; proveedor al haber; sin retención no hay apunte", () => {
    const a = apuntesDeFactura("soportado", totalesIva([{ base: 200, iva_pct: 21, recargo_pct: 0 }]), { tercero: "40000001", contrapartida: "60000000", iva: "47200000", retencion: "47510000" }, "S/ Fra. 7", null);
    expect(a.map((x) => [x.cuenta, x.debe, x.haber])).toEqual([["60000000", 200, 0], ["47200000", 42, 0], ["40000001", 0, 242]]);
    expect(cuadre(a).cuadra).toBe(true);
  });
  it("una rectificativa (en negativo) cambia de lado y sigue cuadrando", () => {
    const a = apuntesDeFactura("repercutido", totalesIva([{ base: -100, iva_pct: 21, recargo_pct: 0 }]), cuentas, "Rect.", null);
    expect(a.map((x) => [x.cuenta, x.debe, x.haber])).toEqual([["43000001", 0, 121], ["70000000", 100, 0], ["47700000", 21, 0]]);
    expect(cuadre(a).cuadra).toBe(true);
  });
});

describe("balance y mayor", () => {
  it("totales del balance: saldos deudores y acreedores por separado", () => {
    const filas = [
      { cuenta: "43000001", descripcion: "", debe: 121, haber: 21, saldo: 100 },
      { cuenta: "70000000", descripcion: "", debe: 0, haber: 100, saldo: -100 },
      { cuenta: "57000000", descripcion: "", debe: 0.1, haber: 0.1, saldo: 0 },
    ];
    expect(totalesBalance(filas as never)).toEqual({ debe: 121.1, haber: 121.1, deudor: 100, acreedor: 100 });
  });
  it("saldo que va quedando en el mayor", () => {
    expect(saldosAcumulados(50, [{ debe: 100, haber: 0 }, { debe: 0, haber: 30.1 }, { debe: 0, haber: 119.9 }])).toEqual([150, 119.9, 0]);
    expect(saldosAcumulados(0, [])).toEqual([]);
  });
});

describe("trimestres y CSV", () => {
  it("trimestre de una fecha y sus días", () => {
    expect(["2026-01-01", "2026-03-31", "2026-04-01", "2026-12-31"].map(trimestreDe)).toEqual([1, 1, 2, 4]);
    expect(fechasTrimestre(2026, 1)).toEqual({ desde: "2026-01-01", hasta: "2026-03-31" });
    expect(fechasTrimestre(2026, 2)).toEqual({ desde: "2026-04-01", hasta: "2026-06-30" });
    expect(fechasTrimestre(2026, 4)).toEqual({ desde: "2026-10-01", hasta: "2026-12-31" });
  });
  it("CSV para Excel en español", () => {
    const t = csv(["Cuenta", "Nombre", "Saldo"], [["43000001", 'Vidrios "El Sol"; S.L.', 1234.5], ["570", null, -3]]);
    expect(t).toBe('\uFEFFCuenta;Nombre;Saldo\r\n43000001;"Vidrios ""El Sol""; S.L.";1234,5\r\n570;;-3');
  });
});
