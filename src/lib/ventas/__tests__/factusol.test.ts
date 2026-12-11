import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { COLUMNAS_FACTUSOL, colasFactusol, convertirFactusol, documentosExcluidos, ejercicioDe, empresaPrincipal, fecha, ficherosDeEjercicio, numero, serie, sumarResultado, RESULTADO_VACIO, texto, type DatosFactusol, type TablasFactusol } from "../factusol";
import { leerTablasMdb } from "../leerMdb";

// Access de prueba con datos INVENTADOS, creado con scripts/ventas/GenerarMdbPrueba.java (Jet 4, como FactuSOL 2015).
const RUTA = path.resolve(__dirname, "datos/factusol-prueba.mdb");
let tablas: TablasFactusol;
let d: DatosFactusol;

beforeAll(async () => {
  const b = readFileSync(RUTA);
  tablas = await leerTablasMdb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, COLUMNAS_FACTUSOL);
  d = convertirFactusol(tablas, ejercicioDe(tablas, "0012025.MDB")!);
});

describe("leer el .MDB", () => {
  it("saca las tablas que usa el panel y solo esas", () => {
    expect(Object.keys(tablas).sort()).toEqual(Object.keys(COLUMNAS_FACTUSOL).sort());
    expect(tablas.F_CLI).toHaveLength(4);
    expect(tablas.F_CFG).toBeUndefined();
  });
  it("un fichero que no es un Access da un error legible", async () => {
    await expect(leerTablasMdb(new TextEncoder().encode("esto no es un mdb").buffer as ArrayBuffer, COLUMNAS_FACTUSOL)).rejects.toThrow(/No se ha podido abrir/);
  });
  it("el ejercicio sale del nombre que le pone Factusol al fichero; si se llama de otra forma, de la empresa", () => {
    expect(ejercicioDe(tablas)).toBe(2025);
    expect(ejercicioDe(tablas, "copia de mis datos.mdb")).toBe(2025);
    // La empresa del fichero de prueba dice 2025, pero el nombre es el que manda (es el que usa Factusol para abrir el año).
    expect(ejercicioDe(tablas, "PABLO-FACTUSOL/Datos/0012024.MDB")).toBe(2024);
    expect(ejercicioDe({}, "0012026.MDB")).toBe(2026);
    expect(ejercicioDe({}, "0012020[Conflicto].MDB")).toBe(2020);
    expect(ejercicioDe({}, "General.mdb")).toBeNull();
  });
});

describe("convertir", () => {
  it("la empresa", () => {
    expect(d.ejercicio).toBe(2025);
    expect(d.empresa).toMatchObject({ razon_social: "Cristalería de Prueba SL", nif: "B00000000", direccion: "Calle Inventada, 12", cp: "03200", poblacion: "Elche" });
  });
  it("las formas de pago con sus vencimientos", () => {
    expect(d.formas_pago).toEqual([
      { codigo: "CON", descripcion: "Contado", dias: [], efectivo: true },
      { codigo: "T30", descripcion: "Transferencia a 30 días", dias: [30], efectivo: false },
      { codigo: "G36", descripcion: "Giro a 30 y 60 días", dias: [30, 60], efectivo: false },
      { codigo: "M2", descripcion: "A dos meses", dias: [60], efectivo: false },
    ]);
  });
  it("los artículos con el precio de la primera tarifa, el stock sumado y su familia", () => {
    expect(d.familias).toEqual([{ codigo: "VID", descripcion: "Vidrio" }, { codigo: "ESP", descripcion: "Espejos" }]);
    const v4 = d.articulos.find((a) => a.codigo === "V4")!;
    expect(v4).toMatchObject({ descripcion: "Vidrio 4 mm", familia: "VID", iva_tipo: "general", coste: 8.1234, precio: 19.5, stock: 14.5, controla_stock: true,
      ubicacion: "A1", referencia_proveedor: "REF-V4", codigo_barras: "8400000000017", activo: true, descripcion_larga: "Vidrio float incoloro de 4 mm.\nCorte a medida." });
    expect(d.articulos.find((a) => a.codigo === "MO")).toMatchObject({ iva_tipo: "reducido", precio: 28.1234, familia: null });
    expect(d.articulos.find((a) => a.codigo === "VIEJO")).toMatchObject({ iva_tipo: "exento", activo: false, precio: 0 });
  });
  it("los clientes con sus datos fiscales", () => {
    expect(d.clientes.map((c) => c.codigo)).toEqual([1, 2, 3, 4]);
    expect(d.clientes[0]).toMatchObject({ nombre: "Ana Pérez Ñíguez", nombre_comercial: null, nif: "12345678Z", direccion: "C/ Mayor, 1", cp: "03201", provincia: "Alicante",
      telefono: "600000000", movil: "611111111", forma_pago: "T30", regimen_iva: "general", recargo_equivalencia: false, descuento_pct: 5, retencion_pct: 0,
      iban: "ES0000000000000000000000", notas: "Llamar por la tarde", pais: "España", activo: true });
    expect(d.clientes[1]).toMatchObject({ nombre: "Carpintería Sol SL", nombre_comercial: "Carpintería Sol", recargo_equivalencia: true, retencion_pct: 15, forma_pago: "G36" });
    expect(d.clientes[2]).toMatchObject({ activo: false, forma_pago: null, retencion_pct: 0 });
    expect(d.clientes[3]).toMatchObject({ nombre: "Verre du Sud", regimen_iva: "intracomunitario", pais: "Francia" });
  });
  it("los presupuestos con sus líneas en orden y sus medidas", () => {
    const p = d.documentos.find((x) => x.tipo === "presupuesto" && x.numero === 9)!;
    expect(p).toMatchObject({ serie: "1", ejercicio: 2025, fecha: "2025-01-05", estado: "enviado", cliente_codigo: 2, cliente_nombre: "Carpintería Sol SL", neto: 100,
      base_imponible: 100, cuota_iva: 21, total: 121, forma_pago: "G36", referencia: "Reforma baño", notas_privadas: "Cliente habitual",
      observaciones: "Plazo: 15 días\nMedidas a confirmar en obra.", cobros: [] });
    expect(p.desglose).toEqual([{ iva_pct: 21, neto: 100, descuento: 0, pronto_pago: 0, base: 100, cuota: 21, recargo_pct: 0, recargo: 0 }]);
    expect(p.lineas).toEqual([
      { posicion: 1, codigo: "V4", descripcion: "Vidrio 4 mm", cantidad: 2, alto: 1.2, ancho: 0.8, precio: 50, dto1: 0, dto2: 0, dto3: 0, iva_pct: 21, coste: 8.1234, importe: 100 },
      { posicion: 2, codigo: null, descripcion: "Corte a medida incluido", cantidad: 0, alto: null, ancho: null, precio: 0, dto1: 0, dto2: 0, dto3: 0, iva_pct: 21, coste: 0, importe: 0 },
    ]);
    expect(d.documentos.find((x) => x.tipo === "presupuesto" && x.numero === 10)).toMatchObject({ estado: "rechazado", total: 0, lineas: [] });
  });
  it("los albaranes: estado, recargo de equivalencia, dos tipos de IVA y cobros", () => {
    const a40 = d.documentos.find((x) => x.tipo === "albaran" && x.numero === 40)!;
    expect(a40).toMatchObject({ estado: "facturado", estado_cobro: "pendiente", total: 121, cliente_cp: "03201", cliente_telefono: "600000000" });
    const a41 = d.documentos.find((x) => x.tipo === "albaran" && x.numero === 41)!;
    expect(a41).toMatchObject({ estado: "pendiente", estado_cobro: "parcial", recargo_equivalencia: true, neto: 250, base_imponible: 250, cuota_iva: 47, cuota_recargo: 11.1, total: 308.1 });
    expect(a41.desglose.map((g) => [g.iva_pct, g.base, g.cuota, g.recargo_pct, g.recargo])).toEqual([[21, 200, 42, 5.2, 10.4], [10, 50, 5, 1.4, 0.7]]);
    expect(a41.lineas.map((l) => [l.codigo, l.iva_pct, l.dto1, l.importe])).toEqual([["V4", 21, 0, 200], ["MO", 10, 50, 50]]);
    expect(a41.cobros).toEqual([{ fecha: "2025-03-02", importe: 100, concepto: "A cuenta", forma_pago: "CON" }]);
  });
  it("las facturas: estados, descuento y retención, cobros y devoluciones, sin IVA y abonos", () => {
    const f = (serieF: string, n: number) => d.documentos.find((x) => x.tipo === "factura" && x.serie === serieF && x.numero === n)!;
    expect(f("1", 120)).toMatchObject({ estado: "emitida", estado_cobro: "cobrada", total: 121, cliente_email: "ana@example.com", cliente_pais: "España",
      cobros: [{ fecha: "2025-04-09", importe: 121, concepto: "Transferencia", forma_pago: "T30" }] });
    expect(f("1", 121)).toMatchObject({ estado: "emitida", estado_cobro: "parcial", descuento_pct: 10, retencion_pct: 15, neto: 1000, base_imponible: 900, cuota_iva: 189,
      retencion_importe: 135, total: 954 });
    expect(f("1", 121).cobros.map((c) => [c.concepto, c.importe])).toEqual([["Giro 1", 477], ["Giro 2", 477], ["Devolución giro 2", -477]]);
    expect(f("1", 121).lineas[0].codigo).toBe("NOEXISTE");
    expect(f("2", 1)).toMatchObject({ estado: "anulada", estado_cobro: "pendiente", regimen_iva: "intracomunitario", base_imponible: 300, cuota_iva: 0, total: 300 });
    expect(f("2", 1).desglose).toEqual([{ iva_pct: 0, neto: 300, descuento: 0, pronto_pago: 0, base: 300, cuota: 0, recargo_pct: 0, recargo: 0 }]);
    expect(f("2", 1).lineas[0].iva_pct).toBe(0);
    expect(f("1", 122)).toMatchObject({ cliente_codigo: null, cliente_nombre: "Cliente de paso", total: -121, cuota_iva: -21 });
    expect(f("1", 122).lineas[0]).toMatchObject({ cantidad: -1, importe: -100 });
  });
  it("el rastro entre documentos (de F_REF y de las líneas), sin repetir", () => {
    const r = d.relaciones.map((x) => `${x.origen.tipo} ${x.origen.serie}-${x.origen.numero} > ${x.destino.tipo} ${x.destino.serie}-${x.destino.numero}`).sort();
    expect(r).toEqual(["albaran 1-40 > factura 1-120", "presupuesto 1-9 > albaran 1-40"]);
    expect(d.series).toEqual({ presupuesto: ["1"], albaran: ["1"], factura: ["1", "2"] });
  });
});

describe("envío por tandas", () => {
  it("en el orden en que hacen falta: maestros, artículos, clientes, documentos y rastro", () => {
    const colas = colasFactusol([d]);
    expect(colas.map((c) => c.etiqueta)).toEqual(["Formas de pago y familias", "Artículos", "Clientes", "Documentos de 2025", "Rastro entre documentos"]);
    expect(Object.keys(colas[0].cabecera!)).toEqual(["formas_pago", "familias"]);
    expect(colas.slice(1).map((c) => Object.keys(c.carga([])).join())).toEqual(["articulos", "clientes", "documentos", "relaciones"]);
    expect(colas[3].elementos).toHaveLength(d.documentos.length);
  });
  it("con varios años: las fichas una vez (la del año más reciente), los documentos por año y el rastro de todos al final", () => {
    const antes: DatosFactusol = { ...d, ejercicio: 2024, clientes: d.clientes.map((c) => ({ ...c, nombre: "Nombre viejo" })),
      documentos: d.documentos.map((x) => ({ ...x, ejercicio: 2024 })) };
    const colas = colasFactusol([antes, d]);
    expect(colas.map((c) => c.etiqueta)).toEqual(["Formas de pago y familias", "Artículos", "Clientes", "Documentos de 2024", "Documentos de 2025", "Rastro entre documentos"]);
    expect(colas[2].elementos).toEqual(d.clientes);
    expect(colas[5].elementos).toHaveLength(d.relaciones.length * 2);
  });
  it("un documento pesa lo que sus líneas y cobros, y las tandas empiezan pequeñas", () => {
    const docs = colasFactusol([d])[3];
    const f = d.documentos.find((x) => x.lineas.length > 0)!;
    expect(docs.peso!(f)).toBe(2 + f.lineas.length + f.cobros.length);
    expect(docs.inicial).toBeLessThan(docs.maximo);
  });
  it("las series quitadas del panel no se envían: ni sus documentos ni el rastro que pasa por ellas", () => {
    const colas = colasFactusol([d], [" 1 "]);
    const docs = colas.find((c) => c.etiqueta === "Documentos de 2025")!.elementos as DatosFactusol["documentos"];
    expect(docs.length).toBeGreaterThan(0);
    expect(docs.every((x) => x.serie !== "1")).toBe(true);
    expect(docs).toHaveLength(d.documentos.filter((x) => x.serie !== "1").length);
    expect(colas.some((c) => c.etiqueta === "Rastro entre documentos"), "todo el rastro era de la serie 1").toBe(false);
    expect(colas.find((c) => c.etiqueta === "Clientes")!.elementos, "los clientes siguen viniendo enteros").toHaveLength(d.clientes.length);
    expect(documentosExcluidos([d], ["1"])).toBe(d.documentos.filter((x) => x.serie === "1").length);
    expect(documentosExcluidos([d], [])).toBe(0);
    expect(colasFactusol([d], []).map((c) => c.elementos.length)).toEqual(colasFactusol([d]).map((c) => c.elementos.length));
  });
  it("suma los recuentos de cada bloque", () => {
    const r = sumarResultado(sumarResultado(RESULTADO_VACIO, { clientes: 400 }), { clientes: 50, documentos: 3, omitidos: 1, detalle_omitidos: [{ tipo: "factura", ejercicio: 2025, serie: "A", numero: 1 }] });
    expect(r).toMatchObject({ clientes: 450, documentos: 3, omitidos: 1 });
    expect(r.detalle_omitidos).toHaveLength(1);
  });
});

describe("valores sueltos", () => {
  it("números, textos, fechas y series de Access", () => {
    expect([numero("12.5000"), numero("-3,5"), numero(null), numero("x"), numero(true)]).toEqual([12.5, -3.5, 0, 0, 1]);
    expect([texto("  hola \r\n mundo  "), texto(""), texto(null), texto("abcdef", 3)]).toEqual(["hola \n mundo", null, null, "abc"]);
    expect([fecha(new Date(Date.UTC(2025, 2, 10))), fecha(null), fecha(new Date(Date.UTC(1899, 11, 30)))]).toEqual(["2025-03-10", null, null]);
    expect([serie("a"), serie(" 1 "), serie(""), serie(null), serie("ñ-b")]).toEqual(["A", "1", "0", "0", "B"]);
  });
});

describe("elegir los ficheros de una carpeta de Factusol", () => {
  const carpeta = [
    "PABLO-FACTUSOL/Factusol.exe",
    "PABLO-FACTUSOL/Terminal.mdb",
    "PABLO-FACTUSOL/Terminal[Conflicto].mdb",
    "PABLO-FACTUSOL/Datos/General.mdb",
    "PABLO-FACTUSOL/Datos/Ficheros.mdb",
    "PABLO-FACTUSOL/Datos/Modelos.mdb",
    "PABLO-FACTUSOL/Datos/FactusolWeb.mdb",
    "PABLO-FACTUSOL/Datos/XD12014.mdb",
    "PABLO-FACTUSOL/Datos/9992019.MDB",
    "PABLO-FACTUSOL/Datos/0012026.MDB",
    "PABLO-FACTUSOL/Datos/0012017.MDB",
    "PABLO-FACTUSOL/Datos/0012020.MDB",
    "PABLO-FACTUSOL/Datos/0012020[Conflicto].MDB",
    "PABLO-FACTUSOL/Datos/csi/c1/0012026.bak",
    "PABLO-FACTUSOL/Copia vieja/Datos/Datos/0012026.MDB",
    "PABLO-FACTUSOL/Copia vieja/0012026.mdb",
  ];

  it("solo cuentan los EEEAAAA.MDB, por empresa y por año; ni General, ni Terminal, ni conflictos, ni copias .bak", () => {
    const porEmpresa = ficherosDeEjercicio(carpeta);
    expect([...porEmpresa.keys()]).toEqual(["001", "999"]);
    expect(porEmpresa.get("001")!.map((f) => [f.ejercicio, carpeta[f.indice]])).toEqual([
      [2017, "PABLO-FACTUSOL/Datos/0012017.MDB"],
      [2020, "PABLO-FACTUSOL/Datos/0012020.MDB"],
      // Hay tres 0012026: vale el que está directamente en Datos con la ruta más corta.
      [2026, "PABLO-FACTUSOL/Datos/0012026.MDB"],
    ]);
    expect(porEmpresa.get("999")!.map((f) => f.ejercicio)).toEqual([2019]);
  });

  it("la empresa principal es la que tiene más ejercicios; con empate, la de código más bajo", () => {
    expect(empresaPrincipal(ficherosDeEjercicio(carpeta))).toBe("001");
    expect(empresaPrincipal(ficherosDeEjercicio(["Datos/0022025.mdb", "Datos/0012025.mdb"]))).toBe("001");
    expect(empresaPrincipal(ficherosDeEjercicio(["Datos/General.mdb", "leeme.txt"]))).toBeNull();
  });

  it("vale con rutas de Windows y con el fichero suelto, sin carpeta", () => {
    expect(ficherosDeEjercicio(["C:\\FACTUSOL\\Datos\\0012025.MDB", "0012024.mdb"]).get("001")!.map((f) => f.ejercicio)).toEqual([2024, 2025]);
    expect(ficherosDeEjercicio(["Datos/0011999.MDB", "Datos/00120260.MDB", "Datos/A012026.MDB"]).size).toBe(0);
  });
});
