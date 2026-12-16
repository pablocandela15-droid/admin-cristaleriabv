// ============================================================================
//  ContaGlass: convertir un ejercicio de ContaSOL (.MDB) en lo que importa el panel
// ----------------------------------------------------------------------------
//  ContaSOL guarda cada empresa y ejercicio en un Access sin contraseña, en su
//  carpeta Datos: «0022021.MDB» (empresa 002, año 2021) o «50_2021.MDB»
//  (empresa 50). El fichero se lee en el navegador (leerMdb) y aquí se pasan
//  sus tablas a los lotes de `conta_importar_contasol`:
//   · F_MAE (plan de cuentas) + F_CLI y F_PRO (datos de clientes y proveedores,
//     cuya clave es la cuenta) → cuentas.
//   · F_APU (apuntes) → asientos: un asiento es «diario + fecha + número».
//   · F_IVR / F_IVS (libros de IVA) → registros de IVA, enlazados con su
//     asiento por F_APU.TIVAPU ('R'/'S') + CIVAPU (código del registro).
//   · F_EMP → ejercicio y sus fechas.
//  Estructura completa: docs/CONTAGLASS-CONTASOL.md.
// ============================================================================
import { cola, type Cola } from "@/lib/importarPorTandas";
import { fecha, numero, texto, type Fila, type TablasFactusol } from "@/lib/ventas/factusol";
import type { LibroIva } from "./tipos";

const sufijos = (base: string, s: string): string[] => base.split(" ").map((c) => c + s);
const COLUMNAS_IVA = "COD FEC FFA CUE FAC NOM CIF BA0 BA1 BA2 BA3 PI1 PI2 PI3 PR1 PR2 PR3 CI1 CI2 CI3 CR1 CR2 CR3 TOT PRET IRET 347";
const COLUMNAS_TERCERO = "COD NOM CIF DOM CPO POB POV TEL EMA";

/** Tablas y columnas que se leen de cada fichero (el resto ni se toca). */
export const COLUMNAS_CONTASOL: Record<string, string[]> = {
  F_EMP: ["CODEMP", "EJEEMP", "FEIEMP", "FEFEMP"],
  F_MAE: ["CODMAE", "NOMMAE"],
  F_CLI: sufijos(COLUMNAS_TERCERO, "CLI"),
  F_PRO: sufijos(COLUMNAS_TERCERO, "PRO"),
  F_APU: ["DIAAPU", "FECAPU", "ASIAPU", "ORDAPU", "CUEAPU", "IMEAPU", "D-HAPU", "CONAPU", "DOCAPU", "PUNAPU", "TIVAPU", "CIVAPU"],
  F_IVR: sufijos(COLUMNAS_IVA, "IVR"),
  F_IVS: [...sufijos(COLUMNAS_IVA, "IVS"), "DEDIVS", "INVIVS"],
};

export interface CuentaContasol {
  codigo: string; descripcion: string; nif?: string | null; direccion?: string | null; cp?: string | null; poblacion?: string | null;
  provincia?: string | null; telefono?: string | null; email?: string | null;
}
export interface ApunteContasol { cuenta: string; concepto: string; documento: string | null; debe: number; haber: number; punteado: boolean }
export interface ClaveAsiento { diario: number; fecha: string; numero: number }
export interface AsientoContasol extends ClaveAsiento { concepto: string; apuntes: ApunteContasol[] }
export interface IvaContasol {
  libro: LibroIva; numero: number; fecha: string; fecha_operacion: string | null; cuenta: string | null; nombre: string; nif: string | null; factura: string | null;
  tipo_operacion: "interior" | "exenta";
  lineas: { base: number; iva_pct: number; cuota: number; recargo_pct: number; recargo: number }[];
  retencion_pct: number; retencion: number; total: number; deducible: boolean; bien_inversion: boolean; en_347: boolean; asiento: ClaveAsiento | null;
}
export interface DatosContasol {
  ejercicio: number;
  inicio: string;
  fin: string;
  /** Dígitos de las cuentas auxiliares de ese ejercicio. */
  digitos: number;
  cuentas: CuentaContasol[];
  asientos: AsientoContasol[];
  iva: IvaContasol[];
  /** Cosas que no se han podido traer tal cual, para avisar antes de importar. */
  avisos: string[];
}

const esEjercicio = (n: number): boolean => n >= 1990 && n <= 2999;
const soloCifras = (v: unknown): string => String(v ?? "").replace(/\D/g, "");
const redondear = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100 || 0;

/** Empresa y año que dice el nombre del fichero: «0022021.MDB» → 002 y 2021; «50_2021.MDB» → 50 y 2021. */
export function ficheroContasol(nombre: string): { empresa: string; ejercicio: number } | null {
  const base = nombre.replace(/\\/g, "/").split("/").pop() ?? "";
  const m = base.match(/^(\d{3})(\d{4})\.mdb$/i) ?? base.match(/^([A-Za-z0-9]{1,3})_(\d{4})\.mdb$/i);
  if (!m) return null;
  const ejercicio = Number(m[2]);
  return esEjercicio(ejercicio) ? { empresa: m[1].toUpperCase(), ejercicio } : null;
}

export interface FicheroEjercicioContasol { empresa: string; ejercicio: number; indice: number }

/**
 * De todo lo que hay en la carpeta de ContaSOL (o en una copia suya), los ficheros de ejercicio, agrupados por
 * empresa y ordenados por año. Lo demás (General.mdb, plantillas, copias de seguridad…) no cuenta. Si un ejercicio
 * sale dos veces, vale el que está directamente en `Datos` y, si no, el de la ruta más corta.
 */
export function ficherosContasol(rutas: string[]): Map<string, FicheroEjercicioContasol[]> {
  const mejores = new Map<string, FicheroEjercicioContasol & { peso: number }>();
  rutas.forEach((ruta, indice) => {
    const partes = ruta.replace(/\\/g, "/").split("/").filter(Boolean);
    const f = ficheroContasol(partes[partes.length - 1] ?? "");
    if (!f) return;
    const peso = (partes[partes.length - 2]?.toLowerCase() === "datos" ? 0 : 1000) + partes.length;
    const clave = `${f.empresa}|${f.ejercicio}`;
    const previo = mejores.get(clave);
    if (!previo || peso < previo.peso) mejores.set(clave, { ...f, indice, peso });
  });
  const porEmpresa = new Map<string, FicheroEjercicioContasol[]>();
  for (const { peso: _peso, ...f } of mejores.values()) porEmpresa.set(f.empresa, [...(porEmpresa.get(f.empresa) ?? []), f]);
  for (const lista of porEmpresa.values()) lista.sort((a, b) => a.ejercicio - b.ejercicio);
  return new Map([...porEmpresa.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * ContaGlass lleva la contabilidad de Cristalería BV, que en ContaSOL es la empresa 50 («50-CBV»): de una carpeta de
 * ContaSOL se traen todos sus ejercicios y las demás empresas (001, 002…) no se leen. Pedido por Pablo el 16/12/2026.
 */
export const EMPRESA_CONTASOL = "50";
export const NOMBRE_EMPRESA_CONTASOL = "50-CBV";

/** Si un código de empresa de ContaSOL es la 50, se escriba «50» o «050». */
export function esEmpresaContaGlass(codigo: string): boolean {
  const c = codigo.trim().toUpperCase();
  return c === EMPRESA_CONTASOL || (/^\d+$/.test(c) && Number(c) === Number(EMPRESA_CONTASOL));
}

/** Los ejercicios de la empresa 50 que hay en la carpeta (vacío si no está). */
export function ficherosEmpresaContaGlass(porEmpresa: Map<string, FicheroEjercicioContasol[]>): FicheroEjercicioContasol[] {
  const todos = [...porEmpresa.entries()].filter(([codigo]) => esEmpresaContaGlass(codigo)).flatMap(([, lista]) => lista);
  // Por si la misma carpeta trae «50_2021.MDB» y «0502021.MDB»: uno por año.
  const porAnio = new Map<number, FicheroEjercicioContasol>();
  for (const f of todos) if (!porAnio.has(f.ejercicio)) porAnio.set(f.ejercicio, f);
  return [...porAnio.values()].sort((a, b) => a.ejercicio - b.ejercicio);
}

/** Ejercicio del fichero: el de su nombre y, si se llama de otra forma, el que dice la empresa (F_EMP.EJEEMP). */
export function ejercicioContasol(tablas: TablasFactusol, nombreFichero?: string): number | null {
  const deNombre = nombreFichero ? ficheroContasol(nombreFichero)?.ejercicio : undefined;
  if (deNombre) return deNombre;
  const deEmpresa = numero(tablas.F_EMP?.[0]?.EJEEMP);
  return esEjercicio(deEmpresa) ? deEmpresa : null;
}

function registrosIva(filas: Fila[], s: "IVR" | "IVS", libro: LibroIva, asientos: Map<string, ClaveAsiento>, ejercicio: number, avisos: string[]): IvaContasol[] {
  const salida: IvaContasol[] = [];
  let sinFecha = 0;
  for (const f of filas) {
    const n = numero(f[`COD${s}`]);
    const fechaRegistro = fecha(f[`FEC${s}`]) ?? fecha(f[`FFA${s}`]);
    if (!n || !fechaRegistro) { sinFecha++; continue; }
    const lineas: IvaContasol["lineas"] = [];
    const exenta = redondear(numero(f[`BA0${s}`]));
    if (exenta !== 0) lineas.push({ base: exenta, iva_pct: 0, cuota: 0, recargo_pct: 0, recargo: 0 });
    for (const i of [1, 2, 3]) {
      const base = redondear(numero(f[`BA${i}${s}`]));
      const cuota = redondear(numero(f[`CI${i}${s}`]));
      const recargo = redondear(numero(f[`CR${i}${s}`]));
      if (base === 0 && cuota === 0 && recargo === 0) continue;
      lineas.push({ base, iva_pct: numero(f[`PI${i}${s}`]), cuota, recargo_pct: numero(f[`PR${i}${s}`]), recargo });
    }
    const cuenta = soloCifras(f[`CUE${s}`]);
    const fechaFactura = fecha(f[`FFA${s}`]);
    salida.push({
      libro, numero: n, fecha: fechaRegistro, fecha_operacion: fechaFactura && fechaFactura !== fechaRegistro ? fechaFactura : null,
      cuenta: cuenta || null, nombre: texto(f[`NOM${s}`], 200) ?? "", nif: texto(f[`CIF${s}`], 20), factura: texto(f[`FAC${s}`], 40),
      tipo_operacion: lineas.length > 0 && lineas.every((l) => l.iva_pct === 0 && l.cuota === 0) ? "exenta" : "interior",
      lineas, retencion_pct: numero(f[`PRET${s}`]), retencion: redondear(numero(f[`IRET${s}`])), total: redondear(numero(f[`TOT${s}`])),
      deducible: s === "IVS" ? numero(f.DEDIVS) !== 1 : true, bien_inversion: s === "IVS" ? numero(f.INVIVS) === 1 : false, en_347: numero(f[`347${s}`]) !== 0,
      asiento: asientos.get(`${s === "IVR" ? "R" : "S"}|${n}`) ?? null,
    });
  }
  if (sinFecha) avisos.push(sinFecha === 1 ? `1 registro del libro de IVA ${libro} no tiene número o fecha y no se trae.` : `${sinFecha} registros del libro de IVA ${libro} no tienen número o fecha y no se traen.`);
  // El año del registro manda en el panel: uno con fecha de otro año se guardaría en otro ejercicio.
  const fuera = salida.filter((r) => Number(r.fecha.slice(0, 4)) !== ejercicio).length;
  if (fuera) avisos.push(fuera === 1 ? `1 registro del libro de IVA ${libro} tiene fecha de otro año: se guarda en el ejercicio de su fecha.` : `${fuera} registros del libro de IVA ${libro} tienen fecha de otro año: se guardan en el ejercicio de su fecha.`);
  return salida;
}

/** Convierte las tablas de un ejercicio de ContaSOL en los datos que importa el panel. */
export function convertirContasol(tablas: TablasFactusol, ejercicio: number): DatosContasol {
  const avisos: string[] = [];
  const empresa = tablas.F_EMP?.[0];
  const inicio = fecha(empresa?.FEIEMP) ?? `${ejercicio}-01-01`;
  const fin = fecha(empresa?.FEFEMP) ?? `${ejercicio}-12-31`;

  // Plan de cuentas, con los datos de clientes y proveedores (su clave es la cuenta).
  const cuentas = new Map<string, CuentaContasol>();
  for (const f of tablas.F_MAE ?? []) {
    const codigo = soloCifras(f.CODMAE);
    if (!codigo || codigo.length > 12) continue;
    cuentas.set(codigo, { codigo, descripcion: texto(f.NOMMAE, 200) ?? `Cuenta ${codigo}` });
  }
  for (const [tabla, s] of [["F_CLI", "CLI"], ["F_PRO", "PRO"]] as const) {
    for (const f of tablas[tabla] ?? []) {
      const codigo = soloCifras(f[`COD${s}`]);
      if (!codigo || codigo.length > 12) continue;
      const previa = cuentas.get(codigo);
      cuentas.set(codigo, {
        codigo, descripcion: previa?.descripcion ?? texto(f[`NOM${s}`], 200) ?? `Cuenta ${codigo}`, nif: texto(f[`CIF${s}`], 20), direccion: texto(f[`DOM${s}`], 300),
        cp: texto(f[`CPO${s}`], 12), poblacion: texto(f[`POB${s}`], 120), provincia: texto(f[`POV${s}`], 80), telefono: texto(f[`TEL${s}`], 60), email: texto(f[`EMA${s}`], 200),
      });
    }
  }

  // Apuntes → asientos (diario + fecha + número), en su orden.
  const porAsiento = new Map<string, AsientoContasol & { orden: number[] }>();
  const asientoDeIva = new Map<string, ClaveAsiento>();
  const largos = new Map<number, number>();
  let rotos = 0;
  for (const f of tablas.F_APU ?? []) {
    const fechaApunte = fecha(f.FECAPU);
    const n = numero(f.ASIAPU);
    const cuenta = soloCifras(f.CUEAPU);
    if (!fechaApunte || n <= 0 || !cuenta || cuenta.length > 12) { rotos++; continue; }
    const diario = Math.min(Math.max(Math.trunc(numero(f.DIAAPU)), 0), 999);
    const clave = `${diario}|${fechaApunte}|${n}`;
    let a = porAsiento.get(clave);
    if (!a) porAsiento.set(clave, (a = { diario, fecha: fechaApunte, numero: n, concepto: "", apuntes: [], orden: [] }));
    const importe = redondear(numero(f.IMEAPU));
    const alHaber = String(f["D-HAPU"] ?? "").trim().toUpperCase() === "H";
    a.apuntes.push({
      cuenta, concepto: texto(f.CONAPU, 200) ?? "", documento: texto(f.DOCAPU, 40), debe: alHaber ? 0 : importe, haber: alHaber ? importe : 0, punteado: numero(f.PUNAPU) !== 0,
    });
    a.orden.push(numero(f.ORDAPU));
    largos.set(cuenta.length, (largos.get(cuenta.length) ?? 0) + 1);
    const tipoIva = String(f.TIVAPU ?? "").trim().toUpperCase();
    const codigoIva = numero(f.CIVAPU);
    if ((tipoIva === "R" || tipoIva === "S") && codigoIva > 0 && !asientoDeIva.has(`${tipoIva}|${codigoIva}`)) asientoDeIva.set(`${tipoIva}|${codigoIva}`, { diario, fecha: fechaApunte, numero: n });
  }
  if (rotos) avisos.push(rotos === 1 ? "1 apunte no tiene fecha, número de asiento o cuenta y no se trae." : `${rotos} apuntes no tienen fecha, número de asiento o cuenta y no se traen.`);
  const asientos: AsientoContasol[] = [...porAsiento.values()].map(({ orden, ...a }) => {
    const indices = a.apuntes.map((_, i) => i).sort((x, y) => orden[x] - orden[y] || x - y);
    const apuntes = indices.map((i) => a.apuntes[i]);
    return { ...a, apuntes, concepto: apuntes.find((p) => p.concepto)?.concepto ?? "" };
  }).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.diario - b.diario || a.numero - b.numero);
  const descuadrados = asientos.filter((a) => redondear(a.apuntes.reduce((t, p) => t + p.debe - p.haber, 0)) !== 0).length;
  if (descuadrados) avisos.push(descuadrados === 1 ? "1 asiento no cuadra en ContaSOL: se trae tal cual." : `${descuadrados} asientos no cuadran en ContaSOL: se traen tal cual.`);

  // Dígitos de las auxiliares: los de las cuentas con apuntes (o, sin apuntes, la más larga del plan).
  const digitos = Math.min(Math.max(largos.size ? Math.max(...largos.keys()) : Math.max(0, ...[...cuentas.keys()].map((c) => c.length)), 5), 12);
  if (largos.size > 1) avisos.push(`Hay apuntes en cuentas de distinto número de dígitos: las más cortas se completan con ceros hasta ${digitos}.`);

  const iva = [
    ...registrosIva(tablas.F_IVR ?? [], "IVR", "repercutido", asientoDeIva, ejercicio, avisos),
    ...registrosIva(tablas.F_IVS ?? [], "IVS", "soportado", asientoDeIva, ejercicio, avisos),
  ];
  return { ejercicio, inicio, fin, digitos, cuentas: [...cuentas.values()].sort((a, b) => a.codigo.localeCompare(b.codigo)), asientos, iva, avisos };
}

/**
 * Pasa un ejercicio a cuentas de más dígitos, para juntarlo con otros que las tienen más largas: a las auxiliares se
 * les meten ceros detrás de la raíz de tres cifras («4300012» con 8 dígitos es «43000012»), que es como se leen en el
 * panel («430.12»). Las cuentas de grupo no cambian. Con los mismos dígitos (o menos) devuelve el ejercicio tal cual.
 */
export function ampliarDigitosContasol(d: DatosContasol, digitos: number): DatosContasol {
  if (digitos <= d.digitos) return d;
  const ceros = "0".repeat(digitos - d.digitos);
  const larga = (c: string): string => (c.length === d.digitos ? c.slice(0, 3) + ceros + c.slice(3) : c);
  return {
    ...d, digitos,
    cuentas: d.cuentas.map((c) => ({ ...c, codigo: larga(c.codigo) })),
    asientos: d.asientos.map((a) => ({ ...a, apuntes: a.apuntes.map((p) => ({ ...p, cuenta: larga(p.cuenta) })) })),
    iva: d.iva.map((i) => ({ ...i, cuenta: i.cuenta ? larga(i.cuenta) : i.cuenta })),
  };
}

// ─── Lotes ──────────────────────────────────────────────────────────────────
/**
 * Lo que se manda a conta_importar_contasol de un ejercicio, en orden: primero los dígitos, el ejercicio y las
 * cuentas; luego los asientos (un asiento nunca se parte); y al final los registros de IVA (necesitan que su asiento
 * ya esté). Los tamaños son los de partida: el envío los ajusta según lo que tarde el servidor.
 */
export function colasContasol(d: DatosContasol): Cola[] {
  const de = ` de ${d.ejercicio}`;
  return [
    cola<CuentaContasol>({ etiqueta: `Plan de cuentas${de}`, elementos: d.cuentas, inicial: 200, maximo: 500, carga: (t) => ({ cuentas: t }),
      cabecera: { digitos: d.digitos, ejercicios: [{ ejercicio: d.ejercicio, inicio: d.inicio, fin: d.fin }] } }),
    // Un asiento pesa lo que sus apuntes: las tandas van de unos 150 apuntes a 1200 como mucho.
    cola<AsientoContasol>({ etiqueta: `Asientos${de}`, elementos: d.asientos, peso: (a) => 1 + a.apuntes.length, inicial: 150, maximo: 1200, carga: (t) => ({ asientos: t }) }),
    cola<IvaContasol>({ etiqueta: `Libros de IVA${de}`, elementos: d.iva, inicial: 100, maximo: 400, carga: (t) => ({ iva: t }) }),
  ].filter((c) => c.elementos.length > 0 || c.cabecera);
}

export interface ResultadoContasol { cuentas: number; asientos: number; apuntes: number; iva: number; omitidos: { tipo: string; documento: string; motivo: string }[] }
export const RESULTADO_CONTASOL_VACIO: ResultadoContasol = { cuentas: 0, asientos: 0, apuntes: 0, iva: 0, omitidos: [] };

export function sumarResultadoContasol(a: ResultadoContasol, b: Partial<ResultadoContasol>): ResultadoContasol {
  return {
    cuentas: a.cuentas + Number(b.cuentas ?? 0), asientos: a.asientos + Number(b.asientos ?? 0), apuntes: a.apuntes + Number(b.apuntes ?? 0),
    iva: a.iva + Number(b.iva ?? 0), omitidos: [...a.omitidos, ...(b.omitidos ?? [])].slice(0, 200),
  };
}
