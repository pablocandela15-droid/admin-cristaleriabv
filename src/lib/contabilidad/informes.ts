// ============================================================================
//  ContaGlass › Informes: cálculos de pantalla de los informes de ContaSOL
// ----------------------------------------------------------------------------
//  Diario y extracto de movimientos, sumas y saldos, saldos mensuales, asientos
//  descuadrados, pérdidas y ganancias y balance de situación. La base da los
//  importes (migración 20261216200000_contaglass_informes); aquí se agrupan y
//  se colocan en los modelos de PYMES del Plan General Contable de 2008, como
//  los modelos [014] «Pérdidas y Ganancias PGC 2008 PYMES» y su balance que
//  trae ContaSOL.
// ============================================================================

const redondear = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100 || 0;

// ─── Periodos ───────────────────────────────────────────────────────────────
export const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

/** «año», «t1»…«t4», «m1»…«m12» o «fechas» (las elige la persona). */
export type Periodo = string;
export const PERIODOS: { valor: Periodo; etiqueta: string }[] = [
  { valor: "año", etiqueta: "Todo el ejercicio" },
  ...[1, 2, 3, 4].map((t) => ({ valor: `t${t}`, etiqueta: `${t}.º trimestre` })),
  ...MESES.map((m, i) => ({ valor: `m${i + 1}`, etiqueta: m })),
  { valor: "fechas", etiqueta: "Entre fechas…" },
];

const dos = (n: number) => String(n).padStart(2, "0");
const ultimoDia = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();

/** Fechas de un periodo del ejercicio («» = sin límite). Con «fechas», las que se hayan escrito. */
export function fechasPeriodo(ejercicio: number, periodo: Periodo, desde = "", hasta = ""): { desde: string; hasta: string } {
  const t = periodo.match(/^t([1-4])$/);
  if (t) {
    const ini = (Number(t[1]) - 1) * 3 + 1;
    return { desde: `${ejercicio}-${dos(ini)}-01`, hasta: `${ejercicio}-${dos(ini + 2)}-${dos(ultimoDia(ejercicio, ini + 2))}` };
  }
  const m = periodo.match(/^m(\d{1,2})$/);
  if (m) {
    const mes = Number(m[1]);
    return { desde: `${ejercicio}-${dos(mes)}-01`, hasta: `${ejercicio}-${dos(mes)}-${dos(ultimoDia(ejercicio, mes))}` };
  }
  if (periodo === "fechas") return { desde, hasta };
  return { desde: "", hasta: "" };
}

/** «del 01/01/2025 al 31/03/2025», «hasta el 31/03/2025» o «todo el ejercicio 2025». */
export function textoPeriodo(ejercicio: number, desde: string, hasta: string): string {
  const f = (d: string) => d.split("-").reverse().join("/");
  if (desde && hasta) return `del ${f(desde)} al ${f(hasta)}`;
  if (desde) return `desde el ${f(desde)} (ejercicio ${ejercicio})`;
  if (hasta) return `hasta el ${f(hasta)} (ejercicio ${ejercicio})`;
  return `todo el ejercicio ${ejercicio}`;
}

/** Cuentas «desde – hasta» en palabras: «430 a 430», «todas», «desde 6». */
export function textoRango(desde: string, hasta: string): string {
  if (!desde && !hasta) return "todas las cuentas";
  if (desde && desde === hasta) return `cuenta ${desde}`;
  if (desde && hasta) return `cuentas de la ${desde} a la ${hasta}`;
  return desde ? `cuentas desde la ${desde}` : `cuentas hasta la ${hasta}`;
}

// ─── Sumas y saldos ─────────────────────────────────────────────────────────
export interface FilaSaldos {
  /** 0 = cuenta auxiliar; 1, 2, 3… = agrupada por esos dígitos. */
  nivel: number;
  cuenta: string;
  descripcion: string | null;
  anterior: number;
  debe: number;
  haber: number;
}

/** Saldo final (deudor positivo) de una fila: anterior + debe − haber. */
export const saldoFila = (f: Pick<FilaSaldos, "anterior" | "debe" | "haber">): number => redondear(f.anterior + f.debe - f.haber);

/** El nivel de más detalle de los pedidos: el que se suma para los totales (sumar todos contaría dos veces). */
export function nivelDetalle(niveles: number[]): number {
  if (niveles.includes(0)) return 0;
  return Math.max(...niveles, 0);
}

export interface TotalesSaldos { anterior: number; debe: number; haber: number; deudor: number; acreedor: number }

export function totalesSaldos(filas: FilaSaldos[], niveles: number[]): TotalesSaldos {
  const detalle = nivelDetalle(niveles);
  const t = { anterior: 0, debe: 0, haber: 0, deudor: 0, acreedor: 0 };
  for (const f of filas) {
    if (f.nivel !== detalle) continue;
    t.anterior += f.anterior;
    t.debe += f.debe;
    t.haber += f.haber;
    const s = saldoFila(f);
    if (s > 0) t.deudor += s;
    else t.acreedor -= s;
  }
  return { anterior: redondear(t.anterior), debe: redondear(t.debe), haber: redondear(t.haber), deudor: redondear(t.deudor), acreedor: redondear(t.acreedor) };
}

/** Quita las filas que se quedan a cero (sin saldo ni movimientos), como «Imprimir elementos sin saldos» desmarcado. */
export const conSaldo = (filas: FilaSaldos[], soloConSaldo: boolean): FilaSaldos[] =>
  soloConSaldo ? filas.filter((f) => saldoFila(f) !== 0) : filas;

// ─── Saldos mensuales ───────────────────────────────────────────────────────
export interface MovimientoMes { cuenta: string; descripcion: string | null; mes: number; debe: number; haber: number }
export interface FilaMes { mes: number; etiqueta: string; debe: number; haber: number; saldoMes: number; acumulado: number }
export interface CuentaMeses { cuenta: string; descripcion: string | null; meses: FilaMes[]; debe: number; haber: number; saldo: number }

/** Por cuenta: apertura y los doce meses, con el saldo del mes y el acumulado. La apertura sale solo si la hay. */
export function saldosMensuales(movs: MovimientoMes[]): CuentaMeses[] {
  const porCuenta = new Map<string, CuentaMeses & { mapa: Map<number, { debe: number; haber: number }> }>();
  for (const m of movs) {
    let c = porCuenta.get(m.cuenta);
    if (!c) {
      c = { cuenta: m.cuenta, descripcion: m.descripcion, meses: [], debe: 0, haber: 0, saldo: 0, mapa: new Map() };
      porCuenta.set(m.cuenta, c);
    }
    const prev = c.mapa.get(m.mes) ?? { debe: 0, haber: 0 };
    c.mapa.set(m.mes, { debe: prev.debe + m.debe, haber: prev.haber + m.haber });
  }
  return [...porCuenta.values()].sort((a, b) => a.cuenta.localeCompare(b.cuenta)).map(({ mapa, ...c }) => {
    let acumulado = 0;
    const meses: FilaMes[] = [];
    for (let mes = mapa.has(0) ? 0 : 1; mes <= 12; mes++) {
      const v = mapa.get(mes) ?? { debe: 0, haber: 0 };
      const saldoMes = redondear(v.debe - v.haber);
      acumulado = redondear(acumulado + saldoMes);
      meses.push({ mes, etiqueta: mes === 0 ? "Apertura" : MESES[mes - 1], debe: redondear(v.debe), haber: redondear(v.haber), saldoMes, acumulado });
    }
    const debe = redondear(meses.reduce((t, x) => t + x.debe, 0));
    const haber = redondear(meses.reduce((t, x) => t + x.haber, 0));
    return { ...c, meses, debe, haber, saldo: redondear(debe - haber) };
  });
}

// ─── Extracto de movimientos ────────────────────────────────────────────────
export interface ApunteExtracto {
  id: string; asiento_id: string; numero: number; fecha: string; orden: number; cuenta: string;
  concepto: string; documento: string | null; debe: number; haber: number; punteado: boolean; contrapartida: string | null;
}
export interface CuentaExtracto { cuenta: string; descripcion: string | null; nif: string | null; anterior: number }
export interface BloqueExtracto extends CuentaExtracto { apuntes: (ApunteExtracto & { saldo: number })[]; debe: number; haber: number; saldo: number }

/** Una cuenta tras otra, cada una con su saldo anterior, sus apuntes con el saldo que va quedando y sus sumas. */
export function bloquesExtracto(cuentas: CuentaExtracto[], apuntes: ApunteExtracto[]): BloqueExtracto[] {
  const porCuenta = new Map<string, ApunteExtracto[]>();
  for (const a of apuntes) porCuenta.set(a.cuenta, [...(porCuenta.get(a.cuenta) ?? []), a]);
  return cuentas.map((c) => {
    let saldo = c.anterior;
    const lista = (porCuenta.get(c.cuenta) ?? []).map((a) => ({ ...a, saldo: (saldo = redondear(saldo + a.debe - a.haber)) }));
    const debe = redondear(lista.reduce((t, a) => t + a.debe, 0));
    const haber = redondear(lista.reduce((t, a) => t + a.haber, 0));
    return { ...c, apuntes: lista, debe, haber, saldo: redondear(c.anterior + debe - haber) };
  }).filter((b) => b.apuntes.length > 0 || b.anterior !== 0);
}

// ─── Cuentas anuales: modelos de PYMES (PGC 2008) ───────────────────────────
/**
 * Una partida del modelo. `cuentas`: prefijos de las cuentas que suman en ella (gana el prefijo más largo de todo el
 * modelo, como «6300» frente a «630»). `deudor`/`acreedor`: prefijos que solo entran con ese saldo (p. ej. la 551 va
 * al activo si es deudora y al pasivo si es acreedora). Las partidas con `suma` son totales de otras.
 */
export interface PartidaModelo {
  clave: string;
  texto: string;
  nivel: 0 | 1 | 2 | 3;
  cuentas?: string[];
  deudor?: string[];
  acreedor?: string[];
  suma?: string[];
}

/** Pérdidas y ganancias PYMES. Los importes van como ingreso (+) o gasto (−): haber − debe. */
export const MODELO_PYG: PartidaModelo[] = [
  { clave: "1", nivel: 2, texto: "1. Importe neto de la cifra de negocios", cuentas: ["700", "701", "702", "703", "704", "705", "706", "708", "709"] },
  { clave: "2", nivel: 2, texto: "2. Variación de existencias de productos terminados y en curso de fabricación", cuentas: ["71", "6930", "7930"] },
  { clave: "3", nivel: 2, texto: "3. Trabajos realizados por la empresa para su activo", cuentas: ["73"] },
  { clave: "4", nivel: 2, texto: "4. Aprovisionamientos", cuentas: ["600", "601", "602", "606", "607", "608", "609", "61", "6931", "6932", "6933", "7931", "7932", "7933"] },
  { clave: "5", nivel: 2, texto: "5. Otros ingresos de explotación", cuentas: ["740", "747", "75"] },
  { clave: "6", nivel: 2, texto: "6. Gastos de personal", cuentas: ["64", "7950", "7957"] },
  { clave: "7", nivel: 2, texto: "7. Otros gastos de explotación", cuentas: ["62", "631", "634", "636", "639", "65", "694", "695", "794", "7954"] },
  { clave: "8", nivel: 2, texto: "8. Amortización del inmovilizado", cuentas: ["68"] },
  { clave: "9", nivel: 2, texto: "9. Imputación de subvenciones de inmovilizado no financiero y otras", cuentas: ["746"] },
  { clave: "10", nivel: 2, texto: "10. Excesos de provisiones", cuentas: ["7951", "7952", "7955", "7956"] },
  { clave: "11", nivel: 2, texto: "11. Deterioro y resultado por enajenaciones del inmovilizado", cuentas: ["670", "671", "672", "690", "691", "692", "770", "771", "772", "790", "791", "792"] },
  { clave: "12", nivel: 2, texto: "12. Otros resultados", cuentas: ["678", "778"] },
  { clave: "A", nivel: 1, texto: "A) RESULTADO DE EXPLOTACIÓN (1 a 12)", suma: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"] },
  { clave: "13", nivel: 2, texto: "13. Ingresos financieros", cuentas: ["760", "761", "762", "767", "769"] },
  { clave: "14", nivel: 2, texto: "14. Gastos financieros", cuentas: ["660", "661", "662", "664", "665", "669"] },
  { clave: "15", nivel: 2, texto: "15. Variación de valor razonable en instrumentos financieros", cuentas: ["663", "763"] },
  { clave: "16", nivel: 2, texto: "16. Diferencias de cambio", cuentas: ["668", "768"] },
  { clave: "17", nivel: 2, texto: "17. Deterioro y resultado por enajenaciones de instrumentos financieros",
    cuentas: ["666", "667", "673", "675", "696", "697", "698", "699", "766", "773", "775", "796", "797", "798", "799"] },
  { clave: "B", nivel: 1, texto: "B) RESULTADO FINANCIERO (13 a 17)", suma: ["13", "14", "15", "16", "17"] },
  { clave: "C", nivel: 1, texto: "C) RESULTADO ANTES DE IMPUESTOS (A + B)", suma: ["A", "B"] },
  { clave: "18", nivel: 2, texto: "18. Impuestos sobre beneficios", cuentas: ["6300", "6301", "633", "638"] },
  { clave: "?", nivel: 2, texto: "Cuentas de los grupos 6 y 7 sin partida en el modelo", cuentas: ["6", "7"] },
  { clave: "D", nivel: 0, texto: "D) RESULTADO DEL EJERCICIO (C + 18)", suma: ["C", "18", "?"] },
];

/** Balance de situación PYMES: activo con saldo deudor (debe − haber); patrimonio neto y pasivo, acreedor (haber − debe). */
export const MODELO_ACTIVO: PartidaModelo[] = [
  { clave: "A.I", nivel: 2, texto: "I. Inmovilizado intangible", cuentas: ["20", "280", "290"] },
  { clave: "A.II", nivel: 2, texto: "II. Inmovilizado material", cuentas: ["21", "281", "291", "23"] },
  { clave: "A.III", nivel: 2, texto: "III. Inversiones inmobiliarias", cuentas: ["22", "282", "292"] },
  { clave: "A.IV", nivel: 2, texto: "IV. Inversiones en empresas del grupo y asociadas a largo plazo", cuentas: ["2403", "2404", "2413", "2414", "2423", "2424", "2493", "2494", "293"] },
  { clave: "A.V", nivel: 2, texto: "V. Inversiones financieras a largo plazo", cuentas: ["24", "25", "26", "2945", "2955", "297", "298", "29"] },
  { clave: "A.VI", nivel: 2, texto: "VI. Activos por impuesto diferido", cuentas: ["474"] },
  { clave: "A", nivel: 1, texto: "A) ACTIVO NO CORRIENTE", suma: ["A.I", "A.II", "A.III", "A.IV", "A.V", "A.VI"] },
  { clave: "B.I", nivel: 2, texto: "I. Existencias", cuentas: ["3", "407"] },
  { clave: "B.II.1", nivel: 3, texto: "1. Clientes por ventas y prestaciones de servicios", cuentas: ["430", "431", "432", "433", "434", "435", "436", "437", "490", "493"] },
  { clave: "B.II.2", nivel: 3, texto: "2. Accionistas (socios) por desembolsos exigidos", cuentas: ["5580"] },
  { clave: "B.II.3", nivel: 3, texto: "3. Otros deudores", cuentas: ["44", "460", "470", "471", "472", "544"] },
  { clave: "B.II", nivel: 2, texto: "II. Deudores comerciales y otras cuentas a cobrar", suma: ["B.II.1", "B.II.2", "B.II.3"] },
  { clave: "B.III", nivel: 2, texto: "III. Inversiones en empresas del grupo y asociadas a corto plazo",
    cuentas: ["5303", "5304", "5313", "5314", "5323", "5324", "5333", "5334", "5343", "5344", "5353", "5354", "5393", "5394", "593"], deudor: ["5523", "5524"] },
  { clave: "B.IV", nivel: 2, texto: "IV. Inversiones financieras a corto plazo",
    cuentas: ["53", "540", "541", "542", "543", "545", "546", "547", "548", "549", "565", "566", "5590", "5593", "594", "597", "598", "59"], deudor: ["551", "5525"] },
  { clave: "B.V", nivel: 2, texto: "V. Periodificaciones a corto plazo", cuentas: ["480", "567"] },
  { clave: "B.VI", nivel: 2, texto: "VI. Efectivo y otros activos líquidos equivalentes", cuentas: ["57"] },
  { clave: "B?", nivel: 2, texto: "Otras cuentas con saldo deudor sin partida en el modelo", deudor: ["1", "2", "4", "5"] },
  { clave: "B", nivel: 1, texto: "B) ACTIVO CORRIENTE", suma: ["B.I", "B.II", "B.III", "B.IV", "B.V", "B.VI", "B?"] },
  { clave: "TA", nivel: 0, texto: "TOTAL ACTIVO (A + B)", suma: ["A", "B"] },
];

export const MODELO_PASIVO: PartidaModelo[] = [
  { clave: "PN.I", nivel: 3, texto: "I. Capital", cuentas: ["100", "101", "102", "1030", "1040"] },
  { clave: "PN.II", nivel: 3, texto: "II. Prima de emisión", cuentas: ["110"] },
  { clave: "PN.III", nivel: 3, texto: "III. Reservas", cuentas: ["11"] },
  { clave: "PN.IV", nivel: 3, texto: "IV. (Acciones y participaciones en patrimonio propias)", cuentas: ["108", "109"] },
  { clave: "PN.V", nivel: 3, texto: "V. Resultados de ejercicios anteriores", cuentas: ["120", "121"] },
  { clave: "PN.VI", nivel: 3, texto: "VI. Otras aportaciones de socios", cuentas: ["118"] },
  // Sin regularizar, el resultado son los grupos 6 y 7; regularizado, la 129.
  { clave: "PN.VII", nivel: 3, texto: "VII. Resultado del ejercicio", cuentas: ["129", "6", "7"] },
  { clave: "PN.VIII", nivel: 3, texto: "VIII. (Dividendo a cuenta)", cuentas: ["557"] },
  { clave: "A-1", nivel: 2, texto: "A-1) Fondos propios", suma: ["PN.I", "PN.II", "PN.III", "PN.IV", "PN.V", "PN.VI", "PN.VII", "PN.VIII"] },
  { clave: "A-2", nivel: 2, texto: "A-2) Subvenciones, donaciones y legados recibidos", cuentas: ["13", "8", "9"] },
  { clave: "PA", nivel: 1, texto: "A) PATRIMONIO NETO", suma: ["A-1", "A-2"] },
  { clave: "PB.I", nivel: 2, texto: "I. Provisiones a largo plazo", cuentas: ["14"] },
  { clave: "PB.II", nivel: 2, texto: "II. Deudas a largo plazo", cuentas: ["15", "16", "17", "180", "185", "1605", "1615", "1625", "1635"] },
  { clave: "PB.III", nivel: 2, texto: "III. Deudas con empresas del grupo y asociadas a largo plazo", cuentas: ["1603", "1604", "1613", "1614", "1623", "1624", "1633", "1634"] },
  { clave: "PB.IV", nivel: 2, texto: "IV. Pasivos por impuesto diferido", cuentas: ["479"] },
  { clave: "PB.V", nivel: 2, texto: "V. Periodificaciones a largo plazo", cuentas: ["181"] },
  { clave: "PB", nivel: 1, texto: "B) PASIVO NO CORRIENTE", suma: ["PB.I", "PB.II", "PB.III", "PB.IV", "PB.V"] },
  { clave: "PC.I", nivel: 2, texto: "I. Provisiones a corto plazo", cuentas: ["499", "529"] },
  { clave: "PC.II", nivel: 2, texto: "II. Deudas a corto plazo",
    cuentas: ["1034", "1044", "19", "50", "51", "52", "555", "556", "5595", "5598", "560", "561", "569", "5105", "5125"], acreedor: ["551", "5525"] },
  { clave: "PC.III", nivel: 2, texto: "III. Deudas con empresas del grupo y asociadas a corto plazo",
    cuentas: ["5103", "5104", "5113", "5114", "5123", "5124", "5133", "5134", "5143", "5144", "5563", "5564"], acreedor: ["5523", "5524"] },
  { clave: "PC.IV.1", nivel: 3, texto: "1. Proveedores", cuentas: ["400", "401", "403", "404", "405", "406"] },
  { clave: "PC.IV.2", nivel: 3, texto: "2. Otros acreedores", cuentas: ["41", "438", "465", "466", "475", "476", "477"] },
  { clave: "PC.IV", nivel: 2, texto: "IV. Acreedores comerciales y otras cuentas a pagar", suma: ["PC.IV.1", "PC.IV.2"] },
  { clave: "PC.V", nivel: 2, texto: "V. Periodificaciones a corto plazo", cuentas: ["485", "568"] },
  { clave: "PC?", nivel: 2, texto: "Otras cuentas con saldo acreedor sin partida en el modelo", acreedor: ["1", "2", "3", "4", "5"] },
  { clave: "PC", nivel: 1, texto: "C) PASIVO CORRIENTE", suma: ["PC.I", "PC.II", "PC.III", "PC.IV", "PC.V", "PC?"] },
  { clave: "TP", nivel: 0, texto: "TOTAL PATRIMONIO NETO Y PASIVO (A + B + C)", suma: ["PA", "PB", "PC"] },
];

export interface LineaInforme {
  clave: string;
  texto: string;
  nivel: number;
  importe: number;
  esTotal: boolean;
  /** Cuentas que la forman (en las partidas con cuentas), con su importe ya con el signo del modelo. */
  cuentas: { cuenta: string; descripcion: string | null; importe: number }[];
}

interface Regla { partida: string; prefijo: string; lado: "ambos" | "deudor" | "acreedor"; signo: 1 | -1 }

/**
 * Reparte las cuentas auxiliares (saldo deudor positivo) entre las partidas de uno o varios modelos. Cada cuenta va a
 * la partida de su prefijo más largo que admita su saldo; las que no encajan en ninguna se devuelven aparte.
 */
function repartir(modelos: { partidas: PartidaModelo[]; signo: 1 | -1 }[], cuentas: { cuenta: string; descripcion: string | null; saldo: number }[]) {
  const reglas: Regla[] = [];
  for (const { partidas, signo } of modelos) {
    for (const p of partidas) {
      for (const c of p.cuentas ?? []) reglas.push({ partida: p.clave, prefijo: c, lado: "ambos", signo });
      for (const c of p.deudor ?? []) reglas.push({ partida: p.clave, prefijo: c, lado: "deudor", signo });
      for (const c of p.acreedor ?? []) reglas.push({ partida: p.clave, prefijo: c, lado: "acreedor", signo });
    }
  }
  // Primero el prefijo más largo; a igual largo, la regla de un solo lado (551 deudora / acreedora).
  reglas.sort((a, b) => b.prefijo.length - a.prefijo.length || (a.lado === "ambos" ? 1 : 0) - (b.lado === "ambos" ? 1 : 0));
  const porPartida = new Map<string, LineaInforme["cuentas"]>();
  const sinPartida: typeof cuentas = [];
  for (const c of cuentas) {
    if (!c.saldo) continue;
    const r = reglas.find((x) => c.cuenta.startsWith(x.prefijo) && (x.lado === "ambos" || (x.lado === "deudor" ? c.saldo > 0 : c.saldo < 0)));
    if (!r) { sinPartida.push(c); continue; }
    porPartida.set(r.partida, [...(porPartida.get(r.partida) ?? []), { cuenta: c.cuenta, descripcion: c.descripcion, importe: redondear(c.saldo * r.signo) }]);
  }
  return { porPartida, sinPartida };
}

function lineas(partidas: PartidaModelo[], porPartida: Map<string, LineaInforme["cuentas"]>): LineaInforme[] {
  const importes = new Map<string, number>();
  return partidas.map((p) => {
    const cuentas = porPartida.get(p.clave) ?? [];
    const importe = p.suma ? redondear(p.suma.reduce((t, k) => t + (importes.get(k) ?? 0), 0)) : redondear(cuentas.reduce((t, c) => t + c.importe, 0));
    importes.set(p.clave, importe);
    return { clave: p.clave, texto: p.texto, nivel: p.nivel, importe, esTotal: !!p.suma, cuentas };
  });
}

/** Saldo deudor de cada cuenta auxiliar a partir de las filas de sumas y saldos (nivel 0). */
const saldosAuxiliares = (filas: FilaSaldos[]) => filas.filter((f) => f.nivel === 0).map((f) => ({ cuenta: f.cuenta, descripcion: f.descripcion, saldo: saldoFila(f) }));

/** Cuenta de pérdidas y ganancias PYMES con los saldos de los grupos 6 y 7 (sin la regularización). */
export function perdidasYGanancias(filas: FilaSaldos[]): LineaInforme[] {
  const cuentas = saldosAuxiliares(filas).filter((c) => /^[67]/.test(c.cuenta));
  const { porPartida } = repartir([{ partidas: MODELO_PYG, signo: -1 }], cuentas);
  return lineas(MODELO_PYG, porPartida);
}

export interface BalanceSituacion { activo: LineaInforme[]; pasivo: LineaInforme[]; totalActivo: number; totalPasivo: number; diferencia: number }

/** Balance de situación PYMES con los saldos de todas las cuentas (sin el asiento de cierre). */
export function balanceSituacion(filas: FilaSaldos[]): BalanceSituacion {
  const { porPartida } = repartir([{ partidas: MODELO_ACTIVO, signo: 1 }, { partidas: MODELO_PASIVO, signo: -1 }], saldosAuxiliares(filas));
  const activo = lineas(MODELO_ACTIVO, porPartida);
  const pasivo = lineas(MODELO_PASIVO, porPartida);
  const totalActivo = activo.find((l) => l.clave === "TA")!.importe;
  const totalPasivo = pasivo.find((l) => l.clave === "TP")!.importe;
  return { activo, pasivo, totalActivo, totalPasivo, diferencia: redondear(totalActivo - totalPasivo) };
}

/** Partidas con importe (o totales), como ContaSOL con «Imprimir elementos sin saldos» desmarcado. */
export const lineasConImporte = (l: LineaInforme[], todas: boolean): LineaInforme[] => (todas ? l : l.filter((x) => x.esTotal || x.importe !== 0));
