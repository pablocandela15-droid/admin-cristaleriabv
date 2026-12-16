import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { leerTablasMdb } from "@/lib/ventas/leerMdb";
import type { TablasFactusol } from "@/lib/ventas/factusol";
import {
  ampliarDigitosContasol, COLUMNAS_CONTASOL, convertirContasol, ejercicioContasol, esEmpresaContaGlass, ficheroContasol, ficherosContasol, ficherosEmpresaContaGlass, RESULTADO_CONTASOL_VACIO,
  colasContasol, sumarResultadoContasol, type DatosContasol,
} from "../contasol";

// Access de prueba con datos INVENTADOS, creado con scripts/contabilidad/GenerarMdbContasolPrueba.java (Jet 4, como ContaSOL 2015).
const RUTA = path.resolve(__dirname, "datos/contasol-prueba.mdb");
let tablas: TablasFactusol;
let d: DatosContasol;

beforeAll(async () => {
  const b = readFileSync(RUTA);
  tablas = await leerTablasMdb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, COLUMNAS_CONTASOL);
  d = convertirContasol(tablas, ejercicioContasol(tablas, "0022021.MDB")!);
});

describe("ficheros de ContaSOL", () => {
  it("el nombre dice la empresa y el año, con las dos formas que usa ContaSOL", () => {
    expect(ficheroContasol("0022021.MDB")).toEqual({ empresa: "002", ejercicio: 2021 });
    expect(ficheroContasol("C:\\CONTASOL2015\\Datos\\50_2019.mdb")).toEqual({ empresa: "50", ejercicio: 2019 });
    expect(ficheroContasol("General.mdb")).toBeNull();
    expect(ficheroContasol("0020021.MDB")).toBeNull();
    expect(ficheroContasol("0022021 - copia.MDB")).toBeNull();
  });
  it("agrupa los ejercicios por empresa y, si uno sale dos veces, se queda con el de Datos", () => {
    const rutas = [
      "PABLO-CONTASOL/Datos/General.mdb", "PABLO-CONTASOL/Datos/0022021.MDB", "PABLO-CONTASOL/Datos/0022020.MDB", "PABLO-CONTASOL/Copias/viejas/0022021.MDB",
      "PABLO-CONTASOL/Datos/0012019.MDB", "PABLO-CONTASOL/Datos/50_2021.MDB", "PABLO-CONTASOL/Datos/50_2018.MDB", "PABLO-CONTASOL/Datos/50_2020.MDB", "PABLO-CONTASOL/leeme.txt",
    ];
    const porEmpresa = ficherosContasol(rutas);
    expect([...porEmpresa.keys()]).toEqual(["001", "002", "50"]);
    expect(porEmpresa.get("002")).toEqual([{ empresa: "002", ejercicio: 2020, indice: 2 }, { empresa: "002", ejercicio: 2021, indice: 1 }]);
    expect(porEmpresa.get("50")!.map((f) => f.ejercicio)).toEqual([2018, 2020, 2021]);
  });
  it("ContaGlass solo trae la empresa 50 (50-CBV), con todos sus ejercicios", () => {
    expect(esEmpresaContaGlass("50")).toBe(true);
    expect(esEmpresaContaGlass("050")).toBe(true);
    expect(esEmpresaContaGlass("002")).toBe(false);
    expect(esEmpresaContaGlass("001")).toBe(false);
    expect(esEmpresaContaGlass("5")).toBe(false);
    // Aunque la 002 tenga el ejercicio más reciente, se traen los de la 50, sin repetir año.
    const porEmpresa = ficherosContasol([
      "Datos/0022026.MDB", "Datos/0022025.MDB", "Datos/50_2024.MDB", "Datos/50_2018.MDB", "Datos/0502024.MDB", "Datos/0502025.MDB", "Datos/0012019.MDB",
    ]);
    expect(ficherosEmpresaContaGlass(porEmpresa).map((f) => f.ejercicio)).toEqual([2018, 2024, 2025]);
    expect(ficherosEmpresaContaGlass(ficherosContasol(["Datos/0012019.MDB", "Datos/0022022.MDB"]))).toEqual([]);
    expect(ficherosEmpresaContaGlass(new Map())).toEqual([]);
  });
  it("el ejercicio sale del nombre del fichero y, si se llama de otra forma, de la empresa", () => {
    expect(ejercicioContasol(tablas)).toBe(2021);
    expect(ejercicioContasol(tablas, "mi copia.mdb")).toBe(2021);
    expect(ejercicioContasol(tablas, "Datos/0022020.MDB")).toBe(2020);
    expect(ejercicioContasol({}, "otro.mdb")).toBeNull();
  });
});

describe("leer el .MDB de ContaSOL", () => {
  it("saca las tablas que usa el panel y solo esas, también la columna «D-HAPU»", () => {
    expect(Object.keys(tablas).sort()).toEqual(Object.keys(COLUMNAS_CONTASOL).sort());
    expect(tablas.F_DIA).toBeUndefined();
    expect(tablas.F_APU).toHaveLength(18);
    expect(new Set(tablas.F_APU.map((f) => f["D-HAPU"]))).toEqual(new Set(["D", "H"]));
  });
});

describe("convertir", () => {
  it("el ejercicio y los dígitos de las cuentas", () => {
    expect(d).toMatchObject({ ejercicio: 2021, inicio: "2021-01-01", fin: "2021-12-31", digitos: 8 });
  });

  it("el plan de cuentas, con los datos de clientes y proveedores", () => {
    expect(d.cuentas).toHaveLength(26);
    expect(d.cuentas.map((c) => c.codigo)).toEqual([...d.cuentas.map((c) => c.codigo)].sort());
    const de = (codigo: string) => d.cuentas.find((c) => c.codigo === codigo);
    expect(de("430")).toEqual({ codigo: "430", descripcion: "CLIENTES" });
    // El nombre es el del plan; la ficha de cliente añade NIF, dirección…
    expect(de("43000001")).toEqual({
      codigo: "43000001", descripcion: "CLIENTE UNO INVENTADO", nif: "00000001R", direccion: "Calle Falsa 1", cp: "03330", poblacion: "Crevillent", provincia: "Alicante",
      telefono: "600000001", email: "uno@example.com",
    });
    expect(de("40000001")).toMatchObject({ descripcion: "ALUMINIOS DE MENTIRA SA", nif: "A00000001", poblacion: "Elche" });
    // Cliente sin cuenta en el plan: se crea con su nombre. Cuenta sin nombre: uno de relleno.
    expect(de("43000003")).toMatchObject({ descripcion: "Cliente Tres Sin Cuenta", nif: null });
    expect(de("62900000")?.descripcion).toBe("Cuenta 62900000");
  });

  it("los apuntes se agrupan en asientos por diario, fecha y número, en su orden", () => {
    expect(d.asientos.map((a) => `${a.fecha} ${a.diario}/${a.numero}`)).toEqual([
      "2021-01-01 1/1", "2021-01-15 1/2", "2021-01-15 2/2", "2021-01-20 1/3", "2021-02-03 1/4", "2021-03-01 1/5", "2021-03-05 1/6",
    ]);
    const factura = d.asientos[1];
    expect(factura.concepto).toBe("N/ FRA. 1-000001");
    expect(factura.apuntes).toEqual([
      { cuenta: "43000001", concepto: "N/ FRA. 1-000001", documento: "1-000001", debe: 121, haber: 0, punteado: false },
      { cuenta: "70000000", concepto: "N/ FRA. 1-000001", documento: "1-000001", debe: 0, haber: 100, punteado: false },
      { cuenta: "47700000", concepto: "N/ FRA. 1-000001", documento: "1-000001", debe: 0, haber: 21, punteado: false },
    ]);
    // El concepto del asiento es el del primer apunte que tenga uno.
    expect(d.asientos[2]).toMatchObject({ diario: 2, concepto: "TRASPASO A CAJA" });
    expect(d.asientos[2].apuntes.map((p) => [p.cuenta, p.debe, p.haber, p.concepto])).toEqual([["57000000", 5.5, 0, ""], ["57200000", 0, 5.5, "TRASPASO A CAJA"]]);
    expect(d.asientos[3].apuntes.every((p) => p.punteado)).toBe(true);
    for (const a of d.asientos.filter((x) => x.numero !== 6)) expect(a.apuntes.reduce((t, p) => t + p.debe - p.haber, 0)).toBeCloseTo(0, 2);
  });

  it("el libro de IVA repercutido, enlazado con su asiento", () => {
    const r = d.iva.filter((i) => i.libro === "repercutido");
    expect(r.map((i) => i.numero)).toEqual([1, 2, 3, 4, 6]);
    expect(r[0]).toEqual({
      libro: "repercutido", numero: 1, fecha: "2021-01-15", fecha_operacion: null, cuenta: "43000001", nombre: "Cliente Uno Inventado", nif: "00000001R", factura: "1-000001",
      tipo_operacion: "interior", lineas: [{ base: 100, iva_pct: 21, cuota: 21, recargo_pct: 0, recargo: 0 }], retencion_pct: 0, retencion: 0, total: 121,
      deducible: true, bien_inversion: false, en_347: true, asiento: { diario: 1, fecha: "2021-01-15", numero: 2 },
    });
    // Dos tipos de IVA y una base exenta; la fecha de la factura no es la del registro.
    expect(r[1]).toMatchObject({ fecha: "2021-03-01", fecha_operacion: "2021-02-27", total: 206, tipo_operacion: "interior", asiento: { diario: 1, fecha: "2021-03-01", numero: 5 } });
    expect(r[1].lineas).toEqual([
      { base: 30, iva_pct: 0, cuota: 0, recargo_pct: 0, recargo: 0 }, { base: 100, iva_pct: 21, cuota: 21, recargo_pct: 0, recargo: 0 }, { base: 50, iva_pct: 10, cuota: 5, recargo_pct: 0, recargo: 0 },
    ]);
    // Recargo de equivalencia y retención; fuera del 347; sin asiento.
    expect(r[2]).toMatchObject({ retencion_pct: 15, retencion: 15, total: 111.2, en_347: false, asiento: null });
    expect(r[2].lineas).toEqual([{ base: 100, iva_pct: 21, cuota: 21, recargo_pct: 5.2, recargo: 5.2 }]);
    expect(r[3]).toMatchObject({ tipo_operacion: "exenta", cuenta: null, nif: null, lineas: [{ base: 80, iva_pct: 0, cuota: 0, recargo_pct: 0, recargo: 0 }] });
  });

  it("el libro de IVA soportado: deducible y bienes de inversión", () => {
    const s = d.iva.filter((i) => i.libro === "soportado");
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ numero: 1, fecha: "2021-02-03", fecha_operacion: "2021-02-01", cuenta: "40000001", factura: "A-77", total: 242, deducible: true, bien_inversion: false, asiento: { diario: 1, fecha: "2021-02-03", numero: 4 } });
    expect(s[1]).toMatchObject({ numero: 2, deducible: false, bien_inversion: true, asiento: null });
  });

  it("avisa de lo que no se trae tal cual", () => {
    expect(d.avisos).toEqual([
      "2 apuntes no tienen fecha, número de asiento o cuenta y no se traen.",
      "1 asiento no cuadra en ContaSOL: se trae tal cual.",
      "1 registro del libro de IVA repercutido no tiene número o fecha y no se trae.",
      "1 registro del libro de IVA repercutido tiene fecha de otro año: se guarda en el ejercicio de su fecha.",
    ]);
  });

  it("un fichero vacío no rompe", () => {
    expect(convertirContasol({}, 2020)).toEqual({ ejercicio: 2020, inicio: "2020-01-01", fin: "2020-12-31", digitos: 5, cuentas: [], asientos: [], iva: [], avisos: [] });
  });

  it("cuentas de distinto largo: se avisa y mandan las más largas", () => {
    const r = convertirContasol({
      F_APU: [
        { DIAAPU: 1, FECAPU: "2020-05-01", ASIAPU: 1, ORDAPU: 1, CUEAPU: "5700000", IMEAPU: 10, "D-HAPU": "D" },
        { DIAAPU: 1, FECAPU: "2020-05-01", ASIAPU: 1, ORDAPU: 2, CUEAPU: "430000012", IMEAPU: "10,00", "D-HAPU": "h" },
      ],
    }, 2020);
    expect(r.digitos).toBe(9);
    expect(r.avisos).toEqual(["Hay apuntes en cuentas de distinto número de dígitos: las más cortas se completan con ceros hasta 9."]);
    expect(r.asientos[0].apuntes.map((p) => [p.debe, p.haber])).toEqual([[10, 0], [0, 10]]);
  });
});

describe("ejercicios con cuentas de distinto largo", () => {
  it("al juntarlos, las auxiliares del más corto se alargan detrás de la raíz y los grupos no cambian", () => {
    const corto = convertirContasol({
      F_MAE: [{ CODMAE: "430", NOMMAE: "CLIENTES" }, { CODMAE: "4300012", NOMMAE: "CLIENTE DOCE" }, { CODMAE: "7000000", NOMMAE: "VENTAS" }],
      F_APU: [
        { DIAAPU: 1, FECAPU: "2019-05-01", ASIAPU: 1, ORDAPU: 1, CUEAPU: "4300012", IMEAPU: 10, "D-HAPU": "D", TIVAPU: "R", CIVAPU: 1 },
        { DIAAPU: 1, FECAPU: "2019-05-01", ASIAPU: 1, ORDAPU: 2, CUEAPU: "7000000", IMEAPU: 10, "D-HAPU": "H" },
      ],
      F_IVR: [{ CODIVR: 1, FECIVR: "2019-05-01", CUEIVR: "4300012", NOMIVR: "Cliente Doce", BA0IVR: 10, TOTIVR: 10 }],
    }, 2019);
    expect(corto.digitos).toBe(7);
    const largo = ampliarDigitosContasol(corto, 8);
    expect(largo.digitos).toBe(8);
    expect(largo.cuentas.map((c) => c.codigo)).toEqual(["430", "43000012", "70000000"]);
    expect(largo.asientos[0].apuntes.map((p) => p.cuenta)).toEqual(["43000012", "70000000"]);
    expect(largo.iva[0].cuenta).toBe("43000012");
    // Con los mismos dígitos (o menos) no se toca nada.
    expect(ampliarDigitosContasol(corto, 7)).toBe(corto);
    expect(ampliarDigitosContasol(d, 8)).toBe(d);
  });
});

describe("colas de la importación", () => {
  it("primero el ejercicio y las cuentas, luego los asientos y al final el IVA", () => {
    const colas = colasContasol(d);
    expect(colas.map((c) => c.etiqueta)).toEqual(["Plan de cuentas de 2021", "Asientos de 2021", "Libros de IVA de 2021"]);
    expect(colas[0].cabecera).toEqual({ digitos: 8, ejercicios: [{ ejercicio: 2021, inicio: "2021-01-01", fin: "2021-12-31" }] });
    expect(colas.map((c) => c.elementos.length)).toEqual([26, 7, 7]);
    expect(Object.keys(colas[1].carga(colas[1].elementos.slice(0, 2)))).toEqual(["asientos"]);
    expect(Object.keys(colas[2].carga([]))).toEqual(["iva"]);
  });
  it("un asiento pesa lo que sus apuntes y nunca se parte; sin cuentas, el ejercicio se manda igual", () => {
    const asiento = { diario: 1, fecha: "2021-01-01", numero: 1, concepto: "", apuntes: Array.from({ length: 3 }, () => ({ cuenta: "57000000", concepto: "", documento: null, debe: 1, haber: 0, punteado: false })) };
    const colas = colasContasol({ ...d, cuentas: [], asientos: [asiento], iva: [] });
    expect(colas.map((c) => c.etiqueta)).toEqual(["Plan de cuentas de 2021", "Asientos de 2021"]);
    expect(colas[0].elementos).toEqual([]);
    expect(colas[0].cabecera).toMatchObject({ digitos: 8 });
    expect(colas[1].peso!(asiento)).toBe(4);
    expect(colas[1].inicial).toBeLessThan(colas[1].maximo);
  });
  it("suma los resultados de cada bloque", () => {
    const uno = sumarResultadoContasol(RESULTADO_CONTASOL_VACIO, { cuentas: 26, asientos: 3, apuntes: 8 });
    const dos = sumarResultadoContasol(uno, { asientos: 4, apuntes: 9, iva: 7, omitidos: [{ tipo: "iva", documento: "R-5", motivo: "sin fecha" }] });
    expect(dos).toEqual({ cuentas: 26, asientos: 7, apuntes: 17, iva: 7, omitidos: [{ tipo: "iva", documento: "R-5", motivo: "sin fecha" }] });
  });
});
