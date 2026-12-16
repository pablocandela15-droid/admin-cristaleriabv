import { describe, expect, it } from "vitest";
import {
  balanceSituacion, bloquesExtracto, conSaldo, fechasPeriodo, lineasConImporte, nivelDetalle, perdidasYGanancias, saldosMensuales, textoRango, totalesSaldos,
  type FilaSaldos,
} from "../informes";

const aux = (cuenta: string, debe: number, haber: number, anterior = 0): FilaSaldos => ({ nivel: 0, cuenta, descripcion: `Cuenta ${cuenta}`, anterior, debe, haber });

describe("periodos", () => {
  it("trimestres, meses, todo el año y entre fechas", () => {
    expect(fechasPeriodo(2025, "t1")).toEqual({ desde: "2025-01-01", hasta: "2025-03-31" });
    expect(fechasPeriodo(2024, "m2")).toEqual({ desde: "2024-02-01", hasta: "2024-02-29" });
    expect(fechasPeriodo(2025, "año")).toEqual({ desde: "", hasta: "" });
    expect(fechasPeriodo(2025, "fechas", "2025-05-01", "")).toEqual({ desde: "2025-05-01", hasta: "" });
  });
  it("rango de cuentas en palabras", () => {
    expect(textoRango("430", "430")).toBe("cuenta 430");
    expect(textoRango("6", "7")).toBe("cuentas de la 6 a la 7");
    expect(textoRango("", "")).toBe("todas las cuentas");
  });
});

describe("sumas y saldos", () => {
  const filas: FilaSaldos[] = [
    { nivel: 3, cuenta: "430", descripcion: "Clientes", anterior: 0, debe: 300, haber: 100 },
    aux("43000001", 200, 100), aux("43000002", 100, 0),
    { nivel: 3, cuenta: "700", descripcion: "Ventas", anterior: 0, debe: 0, haber: 200 },
    aux("70000000", 0, 200),
  ];
  it("los totales suman solo el nivel de más detalle", () => {
    expect(nivelDetalle([3, 0])).toBe(0);
    expect(nivelDetalle([1, 3])).toBe(3);
    expect(totalesSaldos(filas, [3, 0])).toEqual({ anterior: 0, debe: 300, haber: 300, deudor: 200, acreedor: 200 });
    expect(totalesSaldos(filas, [3])).toEqual({ anterior: 0, debe: 300, haber: 300, deudor: 200, acreedor: 200 });
  });
  it("«solo con saldo» quita las saldadas", () => {
    expect(conSaldo([aux("57200000", 10, 10), aux("57200001", 5, 0)], true).map((f) => f.cuenta)).toEqual(["57200001"]);
  });
});

describe("saldos mensuales", () => {
  it("apertura, doce meses, saldo del mes y acumulado", () => {
    const [c] = saldosMensuales([
      { cuenta: "572", descripcion: "Bancos", mes: 0, debe: 1000, haber: 0 },
      { cuenta: "572", descripcion: "Bancos", mes: 2, debe: 121, haber: 0 },
      { cuenta: "572", descripcion: "Bancos", mes: 3, debe: 0, haber: 50 },
    ]);
    expect(c.meses).toHaveLength(13);
    expect(c.meses[0]).toMatchObject({ etiqueta: "Apertura", acumulado: 1000 });
    expect(c.meses[3]).toMatchObject({ etiqueta: "Marzo", saldoMes: -50, acumulado: 1071 });
    expect(c.meses[12]).toMatchObject({ etiqueta: "Diciembre", acumulado: 1071 });
    expect([c.debe, c.haber, c.saldo]).toEqual([1121, 50, 1071]);
  });
  it("sin apertura empieza en enero", () => {
    expect(saldosMensuales([{ cuenta: "7", descripcion: null, mes: 5, debe: 0, haber: 10 }])[0].meses).toHaveLength(12);
  });
});

describe("extracto", () => {
  it("cada cuenta con su saldo anterior, el saldo que va quedando y sus sumas", () => {
    const base = { asiento_id: "a", orden: 1, concepto: "", documento: null, punteado: false, contrapartida: null };
    const b = bloquesExtracto(
      [{ cuenta: "43000001", descripcion: "Uno", nif: null, anterior: 100 }, { cuenta: "43000002", descripcion: "Dos", nif: null, anterior: 0 }],
      [{ ...base, id: "1", numero: 2, fecha: "2025-02-01", cuenta: "43000001", debe: 0, haber: 40 }, { ...base, id: "2", numero: 3, fecha: "2025-02-02", cuenta: "43000001", debe: 10, haber: 0 }],
    );
    expect(b).toHaveLength(1);
    expect(b[0].apuntes.map((a) => a.saldo)).toEqual([60, 70]);
    expect([b[0].debe, b[0].haber, b[0].saldo]).toEqual([10, 40, 70]);
  });
});

describe("pérdidas y ganancias PYMES", () => {
  const filas = [aux("70000000", 0, 1000), aux("70500000", 0, 200), aux("60000000", 300, 0), aux("64000000", 250, 0), aux("62900000", 100, 0),
    aux("68100000", 50, 0), aux("66200000", 20, 0), aux("63000000", 120, 0), aux("69900000", 5, 0)];
  const l = perdidasYGanancias(filas);
  const de = (clave: string) => l.find((x) => x.clave === clave)!.importe;
  it("cada cuenta en su partida, con signo de ingreso o gasto", () => {
    expect(de("1")).toBe(1200);
    expect(de("4")).toBe(-300);
    expect(de("6")).toBe(-250);
    expect(de("7")).toBe(-100);
    expect(de("8")).toBe(-50);
    expect(de("A")).toBe(500);
    expect(de("14")).toBe(-20);
    expect(de("17")).toBe(-5);
    expect(de("B")).toBe(-25);
    expect(de("C")).toBe(475);
    expect(de("18")).toBe(-120);
    expect(de("D")).toBe(355);
  });
  it("lo que no encaja en ninguna partida se ve aparte y cuenta en el resultado", () => {
    const r = perdidasYGanancias([aux("70000000", 0, 100), aux("67900000", 10, 0)]);
    expect(r.find((x) => x.clave === "?")!.importe).toBe(-10);
    expect(r.find((x) => x.clave === "D")!.importe).toBe(90);
  });
  it("sin las partidas vacías, salvo los totales", () => {
    expect(lineasConImporte(l, false).some((x) => x.clave === "3")).toBe(false);
    expect(lineasConImporte(l, false).some((x) => x.clave === "B")).toBe(true);
  });
});

describe("balance de situación PYMES", () => {
  it("cuadra sin regularizar: el resultado sale de los grupos 6 y 7", () => {
    const b = balanceSituacion([
      aux("10000000", 0, 3000), aux("21300000", 2000, 0), aux("28130000", 0, 400), aux("43000001", 1210, 0), aux("47700000", 0, 210),
      aux("40000001", 0, 600), aux("57200001", 1500, 0), aux("70000000", 0, 1000), aux("60000000", 500, 0),
    ]);
    const de = (lado: "activo" | "pasivo", clave: string) => b[lado].find((x) => x.clave === clave)!.importe;
    expect(de("activo", "A.II")).toBe(1600);
    expect(de("activo", "B.II.1")).toBe(1210);
    expect(de("activo", "B.VI")).toBe(1500);
    expect(b.totalActivo).toBe(4310);
    expect(de("pasivo", "PN.VII")).toBe(500);
    expect(de("pasivo", "PA")).toBe(3500);
    expect(de("pasivo", "PC.IV")).toBe(810);
    expect(b.totalPasivo).toBe(4310);
    expect(b.diferencia).toBe(0);
  });
  it("la 551 va al activo si es deudora y al pasivo si es acreedora", () => {
    const deudora = balanceSituacion([aux("55100000", 100, 0), aux("10000000", 0, 100)]);
    expect(deudora.activo.find((x) => x.clave === "B.IV")!.importe).toBe(100);
    const acreedora = balanceSituacion([aux("55100000", 0, 100), aux("57200000", 100, 0)]);
    expect(acreedora.pasivo.find((x) => x.clave === "PC.II")!.importe).toBe(100);
    expect(acreedora.diferencia).toBe(0);
  });
  it("una cuenta de un grupo sin partida va a «otras» según su saldo y el balance sigue cuadrando", () => {
    const b = balanceSituacion([aux("55000000", 0, 50), aux("57200000", 50, 0)]);
    expect(b.pasivo.find((x) => x.clave === "PC?")!.importe).toBe(50);
    expect(b.diferencia).toBe(0);
  });
});
