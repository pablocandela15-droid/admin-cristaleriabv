// ============================================================================
//  Ventas: de las tablas de Factusol a lo que entiende ventas_importar_factusol
// ----------------------------------------------------------------------------
//  FactuSOL 2015 guarda cada ejercicio en un Access (Datos\0012026.MDB…) con
//  tablas F_XXX y columnas «3 letras + sufijo de tabla» (CODCLI, NOFCLI…).
//  Aquí solo hay conversión de datos, sin navegador ni base: `leerMdb.ts` lee
//  el fichero y esto lo traduce. Estructura documentada en la carpeta del
//  proyecto (factusol/01-resumen-estructura.md y siguientes).
// ============================================================================
import { cola, type Cola } from "@/lib/importarPorTandas";
import type { EstadoCobro, GrupoIva, IvaTipo, RegimenIva, TipoDocumento } from "./tipos";

export type Fila = Record<string, unknown>;
export type TablasFactusol = Record<string, Fila[]>;

type Sufijo = "PRE" | "ALB" | "FAC";
const DOCUMENTOS: { tipo: TipoDocumento; cabecera: string; sufijo: Sufijo; lineas: string; sufijoLinea: string }[] = [
  { tipo: "presupuesto", cabecera: "F_PRE", sufijo: "PRE", lineas: "F_LPS", sufijoLinea: "LPS" },
  { tipo: "albaran", cabecera: "F_ALB", sufijo: "ALB", lineas: "F_LAL", sufijoLinea: "LAL" },
  { tipo: "factura", cabecera: "F_FAC", sufijo: "FAC", lineas: "F_LFA", sufijoLinea: "LFA" },
];

const columnasCabecera = (s: Sufijo): string[] => [
  ...["TIP", "COD", "REF", "FEC", "EST", "CLI", "CNO", "CDO", "CPO", "CCP", "CPR", "CNI", "TIV", "REQ", "TEL", "FOP", "OB1", "OB2", "PRI", "COM", "CEM",
    "CPA", "COB", "PRET1", "IRET1", "TOT", "NET4", "IDTO4", "IPPA4", "BAS4"].map((c) => c + s),
  ...[1, 2, 3].flatMap((n) => ["NET", "PDTO", "IDTO", "PPPA", "IPPA", "BAS", "PIVA", "IIVA", "PREC", "IREC"].map((c) => `${c}${n}${s}`)),
];
const columnasLinea = (s: string): string[] =>
  ["TIP", "COD", "POS", "ART", "DES", "CAN", "DT1", "DT2", "DT3", "PRE", "TOT", "IVA", "ALT", "ANC", "COS", "DOC", "DTP", "DCO", "EJE"].map((c) => c + s);

/** Tablas (y columnas) que se leen del .MDB: solo lo que usa la cristalería. Una columna que no exista se ignora. */
export const COLUMNAS_FACTUSOL: Record<string, string[]> = {
  F_EMP: ["CODEMP", "NIFEMP", "DENEMP", "NOMEMP", "DOMEMP", "NUMEMP", "POBEMP", "CPOEMP", "PROEMP", "TELEMP", "EJEEMP", "REGEMP", "EMAEMP", "WEBEMP"],
  F_AUT: ["IVA1AUT", "IVA2AUT", "IVA3AUT", "REQ1AUT", "REQ2AUT", "REQ3AUT"],
  F_FPA: ["CODFPA", "DESFPA", "VENFPA", "DIA1FPA", "DIA2FPA", "DIA3FPA", "DIA4FPA", "DIA5FPA", "DIA6FPA", "EFEFPA", "MESFPA"],
  F_FAM: ["CODFAM", "DESFAM"],
  F_TAR: ["CODTAR", "IVATAR"],
  F_LTA: ["TARLTA", "ARTLTA", "PRELTA"],
  F_STO: ["ARTSTO", "ACTSTO"],
  F_ART: ["CODART", "FAMART", "DESART", "TIVART", "PCOART", "UBIART", "OBSART", "NPUART", "REFART", "DLAART", "STOART", "DSCART", "EANART"],
  F_CLI: ["CODCLI", "NIFCLI", "NOFCLI", "NOCCLI", "DOMCLI", "POBCLI", "CPOCLI", "PROCLI", "TELCLI", "MOVCLI", "PCOCLI", "FPACLI", "IVACLI", "REQCLI",
    "EMACLI", "OBSCLI", "PAICLI", "SWFCLI", "ESTCLI", "RETCLI", "PRECLI", "DTCCLI"],
  ...Object.fromEntries(DOCUMENTOS.flatMap((d) => [[d.cabecera, columnasCabecera(d.sufijo)], [d.lineas, columnasLinea(d.sufijoLinea)]])),
  F_LCO: ["TFALCO", "CFALCO", "LINLCO", "FECLCO", "IMPLCO", "CPTLCO", "TIPLCO", "FPALCO"],
  F_LAC: ["TFALAC", "CALLAC", "LINLAC", "FECLAC", "IMPLAC", "CPTLAC", "TIPLAC", "FPALAC"],
  F_REF: ["DINREF", "TIIREF", "COIREF", "DFIREF", "TIFREF", "COFREF"],
};

// ─── Conversión de valores ──────────────────────────────────────────────────
/** Número de un valor de Access (los importes llegan como texto «12.5000»). */
export function numero(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    const n = Number(v.trim().replace(",", "."));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

const redondear = (n: number, d = 2): number => Number(`${Math.round(Number(`${Math.abs(n)}e${d}`))}e-${d}`) * (n < 0 ? -1 : 1) || 0;

/** Texto limpio (sin espacios sobrantes ni caracteres de control) o null si queda vacío. */
export function texto(v: unknown, max = 10000): string | null {
  if (v == null) return null;
  // eslint-disable-next-line no-control-regex
  const t = String(v).replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  return t ? t.slice(0, max) : null;
}

/** Fecha de Access → AAAA-MM-DD (Access no guarda zona horaria: se lee tal cual). */
export function fecha(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const a = v.getUTCFullYear();
    if (a < 1990 || a > 2999) return null;
    return `${a}-${String(v.getUTCMonth() + 1).padStart(2, "0")}-${String(v.getUTCDate()).padStart(2, "0")}`;
  }
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  return null;
}

/** Serie de Factusol (una letra o cifra) como la guarda el panel. */
export function serie(v: unknown): string {
  const s = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
  return s || "0";
}

const REGIMENES: RegimenIva[] = ["general", "exento", "intracomunitario", "exportacion"];
const regimen = (v: unknown): RegimenIva => REGIMENES[numero(v)] ?? "general";
const TIPOS_IVA: IvaTipo[] = ["general", "reducido", "superreducido", "exento"];

// ─── Resultado ──────────────────────────────────────────────────────────────
export interface EmpresaFactusol {
  razon_social: string | null; nombre_comercial: string | null; nif: string | null; direccion: string | null; cp: string | null;
  poblacion: string | null; provincia: string | null; telefono: string | null; email: string | null; web: string | null;
  registro_mercantil: string | null;
}
export interface FormaPagoFactusol { codigo: string; descripcion: string; dias: number[]; efectivo: boolean }
export interface FamiliaFactusol { codigo: string; descripcion: string }
export interface ArticuloFactusol {
  codigo: string; descripcion: string; descripcion_larga: string | null; familia: string | null; iva_tipo: IvaTipo; coste: number; precio: number;
  referencia_proveedor: string | null; codigo_barras: string | null; controla_stock: boolean; stock: number; ubicacion: string | null;
  observaciones: string | null; activo: boolean;
}
export interface ClienteFactusol {
  codigo: number; nombre: string; nombre_comercial: string | null; nif: string | null; telefono: string | null; movil: string | null;
  email: string | null; direccion: string | null; cp: string | null; poblacion: string | null; provincia: string | null; pais: string | null;
  contacto: string | null; forma_pago: string | null; regimen_iva: RegimenIva; recargo_equivalencia: boolean; retencion_pct: number;
  descuento_pct: number; iban: string | null; notas: string | null; activo: boolean;
}
export interface LineaFactusol {
  posicion: number; codigo: string | null; descripcion: string; cantidad: number; alto: number | null; ancho: number | null; precio: number;
  dto1: number; dto2: number; dto3: number; iva_pct: number; coste: number; importe: number;
}
export interface CobroFactusol { fecha: string | null; importe: number; concepto: string | null; forma_pago: string | null }
export interface ClaveDocumento { tipo: TipoDocumento; ejercicio: number; serie: string; numero: number }
export interface DocumentoFactusol extends ClaveDocumento {
  fecha: string; estado: string; cliente_codigo: number | null; cliente_nombre: string; cliente_nif: string | null;
  cliente_direccion: string | null; cliente_cp: string | null; cliente_poblacion: string | null; cliente_provincia: string | null;
  cliente_pais: string | null; cliente_telefono: string | null; cliente_email: string | null; regimen_iva: RegimenIva;
  recargo_equivalencia: boolean; descuento_pct: number; pronto_pago_pct: number; retencion_pct: number; neto: number; base_imponible: number;
  cuota_iva: number; cuota_recargo: number; retencion_importe: number; total: number; desglose: GrupoIva[]; forma_pago: string | null;
  referencia: string | null; observaciones: string | null; notas_privadas: string | null; estado_cobro: EstadoCobro;
  lineas: LineaFactusol[]; cobros: CobroFactusol[];
}
export interface RelacionFactusol { origen: ClaveDocumento; destino: ClaveDocumento }

export interface DatosFactusol {
  ejercicio: number;
  empresa: EmpresaFactusol | null;
  formas_pago: FormaPagoFactusol[];
  familias: FamiliaFactusol[];
  articulos: ArticuloFactusol[];
  clientes: ClienteFactusol[];
  documentos: DocumentoFactusol[];
  relaciones: RelacionFactusol[];
  /** Series que usa Factusol en cada tipo de documento (para avisar si chocan con las del panel). */
  series: Record<TipoDocumento, string[]>;
  avisos: string[];
}

const clave = (s: unknown, n: unknown): string => `${serie(s)}|${numero(n)}`;

const esEjercicio = (n: number): boolean => n >= 2000 && n <= 2999;

/**
 * Ejercicio del fichero. Manda el nombre cuando es el que le pone Factusol («0012026.MDB» = empresa 001, año 2026): es
 * con lo que el propio programa decide qué año abre. Si el fichero se llama de otra forma, el que dice la empresa
 * (F_EMP.EJEEMP) y, a falta de eso, el año que se vea en el nombre («0012020[Conflicto].MDB»).
 */
export function ejercicioDe(tablas: TablasFactusol, nombreFichero?: string): number | null {
  const nombre = nombreFichero?.replace(/\\/g, "/").split("/").pop() ?? "";
  const exacto = Number(nombre.match(/^\d{3}(\d{4})\.mdb$/i)?.[1] ?? 0);
  if (esEjercicio(exacto)) return exacto;
  const deEmpresa = numero(tablas.F_EMP?.[0]?.EJEEMP);
  if (esEjercicio(deEmpresa)) return deEmpresa;
  const deNombre = Number(nombre.match(/(\d{4})(?:\[[^\]]*\])?\.mdb$/i)?.[1] ?? 0);
  return esEjercicio(deNombre) ? deNombre : null;
}

export interface FicheroEjercicio {
  /** Código de empresa de Factusol («001»). */
  empresa: string;
  ejercicio: number;
  /** Posición en la lista de rutas recibida. */
  indice: number;
}

/**
 * De todo lo que hay en una carpeta de Factusol (o en una copia suya), los ficheros de ejercicio: `Datos\EEEAAAA.MDB`,
 * con EEE = empresa y AAAA = año. Agrupados por empresa y ordenados por año. Lo demás no cuenta: `General.mdb`,
 * `Terminal.mdb`, las plantillas (`Ficheros.mdb`, `Modelos.mdb`), las copias en conflicto (`0012020[Conflicto].MDB`),
 * bases antiguas con otro nombre y el resto de ficheros del programa. Si un mismo ejercicio sale dos veces (una copia
 * dentro de otra carpeta), vale el que está directamente en `Datos` y, si no, el de la ruta más corta.
 */
export function ficherosDeEjercicio(rutas: string[]): Map<string, FicheroEjercicio[]> {
  const mejores = new Map<string, FicheroEjercicio & { peso: number }>();
  rutas.forEach((ruta, indice) => {
    const partes = ruta.replace(/\\/g, "/").split("/").filter(Boolean);
    const m = partes[partes.length - 1]?.match(/^(\d{3})(\d{4})\.mdb$/i);
    if (!m) return;
    const ejercicio = Number(m[2]);
    if (ejercicio < 2000 || ejercicio > 2999) return;
    const enDatos = partes[partes.length - 2]?.toLowerCase() === "datos";
    const peso = (enDatos ? 0 : 1000) + partes.length;
    const clave = `${m[1]}|${ejercicio}`;
    const previo = mejores.get(clave);
    if (!previo || peso < previo.peso) mejores.set(clave, { empresa: m[1], ejercicio, indice, peso });
  });
  const porEmpresa = new Map<string, FicheroEjercicio[]>();
  for (const { peso: _peso, ...f } of mejores.values()) porEmpresa.set(f.empresa, [...(porEmpresa.get(f.empresa) ?? []), f]);
  for (const lista of porEmpresa.values()) lista.sort((a, b) => a.ejercicio - b.ejercicio);
  return new Map([...porEmpresa.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

/** La empresa con más ejercicios (la de verdad; las de prueba suelen tener uno). Con empate, la de código más bajo. */
export function empresaPrincipal(porEmpresa: Map<string, FicheroEjercicio[]>): string | null {
  let mejor: string | null = null;
  for (const [codigo, lista] of porEmpresa) if (mejor === null || lista.length > (porEmpresa.get(mejor)?.length ?? 0)) mejor = codigo;
  return mejor;
}

/** Convierte las tablas de un ejercicio de Factusol en los datos que importa el panel. */
export function convertirFactusol(tablas: TablasFactusol, ejercicio: number): DatosFactusol {
  const avisos: string[] = [];
  const aut = tablas.F_AUT?.[0] ?? {};
  const ivaAut = [numero(aut.IVA1AUT) || 21, numero(aut.IVA2AUT) || 10, numero(aut.IVA3AUT) || 4];

  // Empresa
  const e = tablas.F_EMP?.[0];
  const empresa: EmpresaFactusol | null = e ? {
    razon_social: texto(e.DENEMP, 200), nombre_comercial: texto(e.NOMEMP, 200), nif: texto(e.NIFEMP, 20),
    direccion: texto([texto(e.DOMEMP), texto(e.NUMEMP)].filter(Boolean).join(", "), 300), cp: texto(e.CPOEMP, 12), poblacion: texto(e.POBEMP, 120),
    provincia: texto(e.PROEMP, 80), telefono: texto(e.TELEMP, 60), email: texto(e.EMAEMP, 200), web: texto(e.WEBEMP, 200),
    registro_mercantil: texto(e.REGEMP, 300),
  } : null;

  // Formas de pago
  const formas_pago: FormaPagoFactusol[] = [];
  for (const f of tablas.F_FPA ?? []) {
    const codigo = texto(f.CODFPA, 10)?.replace(/[^A-Za-z0-9_-]/g, "");
    if (!codigo) continue;
    const vencimientos = Math.min(Math.max(numero(f.VENFPA), 0), 6);
    const porMeses = numero(f.MESFPA) === 1;
    const dias = [1, 2, 3, 4, 5, 6].slice(0, vencimientos).map((n) => Math.max(0, Math.round(numero(f[`DIA${n}FPA`]))) * (porMeses ? 30 : 1));
    formas_pago.push({ codigo, descripcion: texto(f.DESFPA, 120) ?? codigo, dias: dias.every((d) => d === 0) ? [] : dias, efectivo: numero(f.EFEFPA) !== 0 });
  }
  const codigosFp = new Set(formas_pago.map((f) => f.codigo));
  const formaPago = (v: unknown): string | null => {
    const c = texto(v, 10)?.replace(/[^A-Za-z0-9_-]/g, "");
    return c && codigosFp.has(c) ? c : null;
  };

  // Familias
  const familias: FamiliaFactusol[] = [];
  for (const f of tablas.F_FAM ?? []) {
    const codigo = texto(f.CODFAM, 10);
    if (codigo) familias.push({ codigo, descripcion: texto(f.DESFAM, 120) ?? codigo });
  }
  const codigosFam = new Set(familias.map((f) => f.codigo));

  // Artículos: precio de la primera tarifa (sin IVA) y stock sumado de los almacenes.
  const tarifas = (tablas.F_TAR ?? []).map((t) => ({ codigo: numero(t.CODTAR), conIva: numero(t.IVATAR) !== 0 })).sort((a, b) => a.codigo - b.codigo);
  const codigosTarifa = [...new Set((tablas.F_LTA ?? []).map((l) => numero(l.TARLTA)))].sort((a, b) => a - b);
  const tarifa = tarifas[0] ?? { codigo: codigosTarifa[0] ?? 1, conIva: false };
  const precios = new Map<string, number>();
  for (const l of tablas.F_LTA ?? []) {
    const art = texto(l.ARTLTA, 30);
    if (art && numero(l.TARLTA) === tarifa.codigo) precios.set(art, numero(l.PRELTA));
  }
  const stock = new Map<string, number>();
  for (const s of tablas.F_STO ?? []) {
    const art = texto(s.ARTSTO, 30);
    if (art) stock.set(art, (stock.get(art) ?? 0) + numero(s.ACTSTO));
  }
  const articulos: ArticuloFactusol[] = [];
  for (const a of tablas.F_ART ?? []) {
    const codigo = texto(a.CODART, 30);
    if (!codigo) continue;
    const idx = numero(a.TIVART);
    const iva_tipo = TIPOS_IVA[idx] ?? "general";
    let precio = precios.get(codigo) ?? 0;
    if (tarifa.conIva && iva_tipo !== "exento") precio = redondear(precio / (1 + (ivaAut[idx] ?? 0) / 100), 4);
    const familia = texto(a.FAMART, 10);
    articulos.push({
      codigo, descripcion: texto(a.DESART, 500) ?? codigo, descripcion_larga: texto(a.DLAART, 5000), familia: familia && codigosFam.has(familia) ? familia : null,
      iva_tipo, coste: Math.max(redondear(numero(a.PCOART), 4), 0), precio: Math.max(redondear(precio, 4), 0), referencia_proveedor: texto(a.REFART, 60),
      codigo_barras: texto(a.EANART, 60), controla_stock: numero(a.STOART) !== 0, stock: redondear(stock.get(codigo) ?? 0, 3), ubicacion: texto(a.UBIART, 60),
      observaciones: texto(a.OBSART, 5000), activo: numero(a.NPUART) === 0 && numero(a.DSCART) === 0,
    });
  }

  // Clientes
  const clientes: ClienteFactusol[] = [];
  for (const c of tablas.F_CLI ?? []) {
    const codigo = Math.round(numero(c.CODCLI));
    if (codigo <= 0) continue;
    const fiscal = texto(c.NOFCLI, 200);
    const comercial = texto(c.NOCCLI, 200);
    clientes.push({
      codigo, nombre: fiscal ?? comercial ?? `Cliente ${codigo}`, nombre_comercial: fiscal && comercial && comercial !== fiscal ? comercial : null,
      nif: texto(c.NIFCLI, 20), telefono: texto(c.TELCLI, 40), movil: texto(c.MOVCLI, 60), email: texto(c.EMACLI, 200), direccion: texto(c.DOMCLI, 300),
      cp: texto(c.CPOCLI, 12), poblacion: texto(c.POBCLI, 120), provincia: texto(c.PROCLI, 80), pais: texto(c.PAICLI, 80), contacto: texto(c.PCOCLI, 120),
      forma_pago: formaPago(c.FPACLI), regimen_iva: regimen(c.IVACLI), recargo_equivalencia: numero(c.REQCLI) !== 0,
      retencion_pct: numero(c.RETCLI) !== 0 ? Math.min(Math.max(numero(c.PRECLI), 0), 100) : 0, descuento_pct: Math.min(Math.max(numero(c.DTCCLI), 0), 100),
      iban: texto(c.SWFCLI, 40)?.replace(/\s+/g, "") ?? null, notas: texto(c.OBSCLI, 5000), activo: numero(c.ESTCLI) !== 3,
    });
  }
  const codigosCliente = new Set(clientes.map((c) => c.codigo));

  // Cobros de facturas (F_LCO) y de albaranes (F_LAC)
  const cobrosDe = (filas: Fila[] | undefined, s: "LCO" | "LAC", tSerie: string, tNumero: string) => {
    const m = new Map<string, (CobroFactusol & { linea: number })[]>();
    for (const c of filas ?? []) {
      const imp = redondear(numero(c[`IMP${s}`]));
      if (imp === 0) continue;
      const k = clave(c[tSerie], c[tNumero]);
      const lista = m.get(k) ?? [];
      lista.push({ linea: numero(c[`LIN${s}`]), fecha: fecha(c[`FEC${s}`]), importe: numero(c[`TIP${s}`]) === 1 ? -Math.abs(imp) : imp,
        concepto: texto(c[`CPT${s}`], 200), forma_pago: formaPago(c[`FPA${s}`]) });
      m.set(k, lista);
    }
    return m;
  };
  const cobrosFactura = cobrosDe(tablas.F_LCO, "LCO", "TFALCO", "CFALCO");
  const cobrosAlbaran = cobrosDe(tablas.F_LAC, "LAC", "TFALAC", "CALLAC");

  // Documentos
  const documentos: DocumentoFactusol[] = [];
  const relaciones = new Map<string, RelacionFactusol>();
  const relacionar = (origen: ClaveDocumento, destino: ClaveDocumento) => {
    if (origen.numero <= 0 || destino.numero <= 0) return;
    relaciones.set(`${origen.tipo}|${origen.ejercicio}|${origen.serie}|${origen.numero}>${destino.tipo}|${destino.ejercicio}|${destino.serie}|${destino.numero}`, { origen, destino });
  };
  const series: Record<TipoDocumento, string[]> = { presupuesto: [], albaran: [], factura: [] };
  const TIPO_DE_LETRA: Record<string, TipoDocumento> = { P: "presupuesto", A: "albaran" };

  for (const d of DOCUMENTOS) {
    const s = d.sufijo;
    const sl = d.sufijoLinea;
    const lineasDe = new Map<string, Fila[]>();
    for (const l of tablas[d.lineas] ?? []) {
      const k = clave(l[`TIP${sl}`], l[`COD${sl}`]);
      const lista = lineasDe.get(k) ?? [];
      lista.push(l);
      lineasDe.set(k, lista);
    }
    const vistas = new Set<string>();
    for (const c of tablas[d.cabecera] ?? []) {
      const num = Math.round(numero(c[`COD${s}`]));
      const ser = serie(c[`TIP${s}`]);
      if (num <= 0) continue;
      const k = `${ser}|${num}`;
      if (vistas.has(k)) continue;
      vistas.add(k);
      if (!series[d.tipo].includes(ser)) series[d.tipo].push(ser);
      const yo: ClaveDocumento = { tipo: d.tipo, ejercicio, serie: ser, numero: num };
      const f = fecha(c[`FEC${s}`]) ?? `${ejercicio}-01-01`;
      const reg = regimen(c[`TIV${s}`]);
      const ivaCab = [1, 2, 3].map((n) => numero(c[`PIVA${n}${s}`]));

      const desglose: GrupoIva[] = [];
      for (const n of [1, 2, 3]) {
        const neto = redondear(numero(c[`NET${n}${s}`]));
        const base = redondear(numero(c[`BAS${n}${s}`]));
        if (neto === 0 && base === 0) continue;
        desglose.push({ iva_pct: reg === "general" ? ivaCab[n - 1] : 0, neto, descuento: redondear(numero(c[`IDTO${n}${s}`])), pronto_pago: redondear(numero(c[`IPPA${n}${s}`])),
          base, cuota: redondear(numero(c[`IIVA${n}${s}`])), recargo_pct: numero(c[`PREC${n}${s}`]), recargo: redondear(numero(c[`IREC${n}${s}`])) });
      }
      const neto4 = redondear(numero(c[`NET4${s}`]));
      const base4 = redondear(numero(c[`BAS4${s}`]));
      if (neto4 !== 0 || base4 !== 0) {
        desglose.push({ iva_pct: 0, neto: neto4, descuento: redondear(numero(c[`IDTO4${s}`])), pronto_pago: redondear(numero(c[`IPPA4${s}`])), base: base4, cuota: 0, recargo_pct: 0, recargo: 0 });
      }
      const suma = (campo: keyof GrupoIva) => redondear(desglose.reduce((t, g) => t + g[campo], 0));

      const lineas: LineaFactusol[] = (lineasDe.get(k) ?? [])
        .sort((a, b) => numero(a[`POS${sl}`]) - numero(b[`POS${sl}`]))
        .map((l, i) => {
          const idx = Math.round(numero(l[`IVA${sl}`]));
          const pct = idx >= 3 || idx < 0 ? 0 : (ivaCab[idx] > 0 ? ivaCab[idx] : ivaAut[idx]);
          // Rastro: la línea dice de qué documento viene (P presupuesto, A albarán; C pedido no se usa).
          const tipoOrigen = TIPO_DE_LETRA[String(l[`DOC${sl}`] ?? "").trim().toUpperCase()];
          const numOrigen = Math.round(numero(l[`DCO${sl}`]));
          if (tipoOrigen && tipoOrigen !== d.tipo && numOrigen > 0) {
            const ej = numero(l[`EJE${sl}`]);
            relacionar({ tipo: tipoOrigen, ejercicio: ej >= 2000 && ej <= 2999 ? ej : ejercicio, serie: serie(l[`DTP${sl}`]), numero: numOrigen }, yo);
          }
          return {
            posicion: Math.round(numero(l[`POS${sl}`])) || i + 1, codigo: texto(l[`ART${sl}`], 30), descripcion: texto(l[`DES${sl}`], 8000) ?? "",
            cantidad: redondear(numero(l[`CAN${sl}`]), 4), alto: redondear(numero(l[`ALT${sl}`]), 4) || null, ancho: redondear(numero(l[`ANC${sl}`]), 4) || null,
            precio: redondear(numero(l[`PRE${sl}`]), 4), dto1: pctValido(l[`DT1${sl}`]), dto2: pctValido(l[`DT2${sl}`]), dto3: pctValido(l[`DT3${sl}`]),
            iva_pct: pct, coste: redondear(numero(l[`COS${sl}`]), 4), importe: redondear(numero(l[`TOT${sl}`])),
          };
        });

      const est = Math.round(numero(c[`EST${s}`]));
      let estado: string;
      let estado_cobro: EstadoCobro = "pendiente";
      let cobros: (CobroFactusol & { linea: number })[] = [];
      if (d.tipo === "presupuesto") {
        estado = ["pendiente", "aceptado", "rechazado", "enviado"][est] ?? "pendiente";
      } else if (d.tipo === "albaran") {
        estado = est === 1 ? "facturado" : "pendiente";
        estado_cobro = (["pendiente", "cobrada", "parcial"] as EstadoCobro[])[Math.round(numero(c[`COB${s}`]))] ?? "pendiente";
        cobros = cobrosAlbaran.get(k) ?? [];
      } else {
        estado = est === 4 ? "anulada" : "emitida";
        estado_cobro = (["pendiente", "parcial", "cobrada", "devuelta"] as EstadoCobro[])[est] ?? "pendiente";
        cobros = cobrosFactura.get(k) ?? [];
      }
      const codCliente = Math.round(numero(c[`CLI${s}`]));
      const observaciones = [texto(c[`OB1${s}`]), texto(c[`OB2${s}`]), texto(c[`COM${s}`])].filter(Boolean).join("\n");

      documentos.push({
        ...yo, fecha: f, estado, cliente_codigo: codigosCliente.has(codCliente) ? codCliente : null,
        cliente_nombre: texto(c[`CNO${s}`], 200) ?? (codCliente > 0 ? `Cliente ${codCliente}` : "(sin nombre)"), cliente_nif: texto(c[`CNI${s}`], 20),
        cliente_direccion: texto(c[`CDO${s}`], 300), cliente_cp: texto(c[`CCP${s}`], 12), cliente_poblacion: texto(c[`CPO${s}`], 120),
        cliente_provincia: texto(c[`CPR${s}`], 80), cliente_pais: texto(c[`CPA${s}`], 80), cliente_telefono: texto(c[`TEL${s}`], 60),
        cliente_email: texto(c[`CEM${s}`], 200), regimen_iva: reg, recargo_equivalencia: numero(c[`REQ${s}`]) !== 0,
        descuento_pct: pctValido(c[`PDTO1${s}`]), pronto_pago_pct: pctValido(c[`PPPA1${s}`]), retencion_pct: pctValido(c[`PRET1${s}`]),
        neto: suma("neto"), base_imponible: suma("base"), cuota_iva: suma("cuota"), cuota_recargo: suma("recargo"),
        retencion_importe: redondear(numero(c[`IRET1${s}`])), total: redondear(numero(c[`TOT${s}`])), desglose, forma_pago: formaPago(c[`FOP${s}`]),
        referencia: texto(c[`REF${s}`], 120), observaciones: texto(observaciones, 4000), notas_privadas: texto(c[`PRI${s}`], 10000), estado_cobro, lineas,
        cobros: [...cobros].sort((a, b) => a.linea - b.linea)
          .map(({ fecha: fc, importe, concepto, forma_pago }) => ({ fecha: fc ?? f, importe, concepto, forma_pago })),
      });
    }
  }

  // Rastro de F_REF (documento inicial → documento final). Los códigos de tipo empiezan por PRE, ALB o FAC.
  const tipoDeCodigo = (v: unknown): TipoDocumento | null => {
    const t = String(v ?? "").trim().toUpperCase();
    return t.startsWith("PRE") ? "presupuesto" : t.startsWith("ALB") ? "albaran" : t.startsWith("FAC") ? "factura" : null;
  };
  for (const r of tablas.F_REF ?? []) {
    const o = tipoDeCodigo(r.DINREF);
    const dst = tipoDeCodigo(r.DFIREF);
    if (!o || !dst || o === dst) continue;
    relacionar({ tipo: o, ejercicio, serie: serie(r.TIIREF), numero: Math.round(numero(r.COIREF)) },
      { tipo: dst, ejercicio, serie: serie(r.TIFREF), numero: Math.round(numero(r.COFREF)) });
  }

  if (!tablas.F_CLI) avisos.push("El fichero no tiene la tabla de clientes (F_CLI): ¿seguro que es un ejercicio de Factusol?");
  return { ejercicio, empresa, formas_pago, familias, articulos, clientes, documentos, relaciones: [...relaciones.values()], series, avisos };
}

function pctValido(v: unknown): number {
  return Math.min(Math.max(redondear(numero(v)), 0), 100);
}

// ─── Envío por tandas ───────────────────────────────────────────────────────
/** Fichas de todos los ejercicios en una sola lista por código: manda la del ejercicio más reciente. */
function unir<T>(ejercicios: DatosFactusol[], lista: (d: DatosFactusol) => T[], codigo: (x: T) => string | number): T[] {
  const porCodigo = new Map<string | number, T>();
  for (const d of ejercicios) for (const x of lista(d)) porCodigo.set(codigo(x), x);
  return [...porCodigo.values()];
}

/**
 * Lo que se manda a ventas_importar_factusol, en el orden en que hace falta: primero las fichas (una vez, la del
 * ejercicio más reciente), luego los documentos de cada año y, al final, el rastro entre documentos de todos los años
 * (un albarán de diciembre se puede facturar en enero: los dos tienen que estar ya). `ejercicios`, del más antiguo al
 * más reciente. Los tamaños son los de partida: el envío los ajusta según lo que tarde el servidor.
 */
export function colasFactusol(ejercicios: DatosFactusol[], excluidas: string[] = []): Cola[] {
  // Las series quitadas del panel (FactuGlass › Ajustes › «Series de Factusol») no se vuelven a traer: ni sus
  // documentos ni el rastro que pasa por ellos. Clientes y artículos sí, enteros.
  const fuera = new Set(excluidas.map(serie));
  const formas_pago = unir(ejercicios, (d) => d.formas_pago, (x) => x.codigo);
  const familias = unir(ejercicios, (d) => d.familias, (x) => x.codigo);
  const relaciones = ejercicios.flatMap((d) => d.relaciones).filter((r) => !fuera.has(r.origen.serie) && !fuera.has(r.destino.serie));
  const colas: Cola[] = [];
  if (formas_pago.length || familias.length) {
    colas.push(cola<never>({ etiqueta: "Formas de pago y familias", elementos: [], inicial: 1, maximo: 1, carga: () => ({}), cabecera: { formas_pago, familias } }));
  }
  colas.push(cola<ArticuloFactusol>({ etiqueta: "Artículos", elementos: unir(ejercicios, (d) => d.articulos, (x) => x.codigo), inicial: 150, maximo: 400, carga: (t) => ({ articulos: t }) }));
  colas.push(cola<ClienteFactusol>({ etiqueta: "Clientes", elementos: unir(ejercicios, (d) => d.clientes, (x) => x.codigo), inicial: 100, maximo: 400, carga: (t) => ({ clientes: t }) }));
  for (const d of ejercicios) {
    // Un documento pesa lo que sus líneas y cobros: las tandas van de unas 150 líneas a 700 como mucho.
    colas.push(cola<DocumentoFactusol>({ etiqueta: `Documentos de ${d.ejercicio}`, elementos: fuera.size ? d.documentos.filter((x) => !fuera.has(x.serie)) : d.documentos,
      peso: (x) => 2 + x.lineas.length + x.cobros.length,
      inicial: 150, maximo: 700, carga: (t) => ({ documentos: t }) }));
  }
  colas.push(cola<RelacionFactusol>({ etiqueta: "Rastro entre documentos", elementos: relaciones, inicial: 200, maximo: 1000, carga: (t) => ({ relaciones: t }) }));
  return colas.filter((c) => c.elementos.length > 0 || c.cabecera);
}

/** Cuántos documentos de lo leído no se envían por ser de una serie quitada del panel. */
export function documentosExcluidos(ejercicios: DatosFactusol[], excluidas: string[]): number {
  const fuera = new Set(excluidas.map(serie));
  return fuera.size ? ejercicios.reduce((t, d) => t + d.documentos.filter((x) => fuera.has(x.serie)).length, 0) : 0;
}

/** Suma de los recuentos que devuelve cada tanda. */
export interface ResultadoImportacion {
  formas_pago: number; familias: number; articulos: number; clientes: number; documentos: number; lineas: number; cobros: number;
  relaciones: number; omitidos: number; detalle_omitidos: ClaveDocumento[];
}
export const RESULTADO_VACIO: ResultadoImportacion = { formas_pago: 0, familias: 0, articulos: 0, clientes: 0, documentos: 0, lineas: 0, cobros: 0,
  relaciones: 0, omitidos: 0, detalle_omitidos: [] };

export function sumarResultado(a: ResultadoImportacion, b: Partial<ResultadoImportacion>): ResultadoImportacion {
  const n = (k: keyof Omit<ResultadoImportacion, "detalle_omitidos">) => a[k] + Number(b[k] ?? 0);
  return { formas_pago: n("formas_pago"), familias: n("familias"), articulos: n("articulos"), clientes: n("clientes"), documentos: n("documentos"),
    lineas: n("lineas"), cobros: n("cobros"), relaciones: n("relaciones"), omitidos: n("omitidos"),
    detalle_omitidos: [...a.detalle_omitidos, ...(b.detalle_omitidos ?? [])].slice(0, 50) };
}
