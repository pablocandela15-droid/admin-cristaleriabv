// ============================================================================
//  Ventas › Informes: extracto de cobros de las facturas emitidas
// ----------------------------------------------------------------------------
//  Como el «Listado de pagos clasificado por proveedor» de Factusol, pero de
//  los clientes: cada factura con su total, la fecha del último cobro, lo
//  cobrado y lo pendiente. Dos formas de verlo: agrupado por cliente (con los
//  totales de cada cliente) o en una sola lista de facturas. Aquí solo va la
//  lógica pura (agrupar, sumar, ordenar); la consulta está en useVentas y el
//  PDF en pdfInforme.
// ============================================================================
import { numeroDocumento, type DocumentoVenta } from "./tipos";

export type ModoExtracto = "cliente" | "factura";

export const MODOS_EXTRACTO: { valor: ModoExtracto; etiqueta: string; titulo: string }[] = [
  { valor: "cliente", etiqueta: "Por cliente", titulo: "Extracto de cobros por cliente" },
  { valor: "factura", etiqueta: "Por facturas", titulo: "Extracto de cobros por factura" },
];

export interface FiltroExtracto {
  /** AAAA-MM-DD, incluidas. */
  desde: string;
  hasta: string;
  cliente_id: string | null;
  /** Solo las facturas a las que les queda algo por cobrar (o por devolver). */
  soloPendientes: boolean;
}

/** Una factura del extracto. */
export interface FilaExtracto {
  id: string;
  numero: string;
  /** Para ordenar por número: serie, ejercicio y número. */
  serie: string;
  ejercicio: number;
  numeroOrden: number;
  fecha: string;
  cliente_id: string | null;
  /** Código del cliente (hoy un número; se trata como texto por si pasa a admitir letras). */
  cliente_codigo: string | null;
  cliente_nombre: string;
  total: number;
  cobrado: number;
  pendiente: number;
  /** Fecha del último cobro (null si no tiene ninguno). */
  fecha_cobro: string | null;
}

export interface SumasExtracto {
  facturas: number;
  total: number;
  cobrado: number;
  pendiente: number;
}

export interface GrupoCliente extends SumasExtracto {
  clave: string;
  codigo: string | null;
  nombre: string;
  filas: FilaExtracto[];
}

const redondear = (n: number): number => Math.round(n * 100) / 100;

/** Lo que devuelve la consulta: la factura, el código de su cliente y las fechas de sus cobros. */
export type FacturaConCobros = Pick<DocumentoVenta, "id" | "serie" | "ejercicio" | "numero" | "fecha" | "origen" | "cliente_id" | "cliente_nombre" | "total" | "cobrado"> & {
  cliente?: { codigo: number | string | null } | null;
  cobros?: { fecha: string }[] | null;
};

export function filaDeFactura(f: FacturaConCobros): FilaExtracto {
  const total = Number(f.total) || 0;
  const cobrado = Number(f.cobrado) || 0;
  const fechas = (f.cobros ?? []).map((c) => c.fecha).filter(Boolean).sort();
  const codigo = f.cliente?.codigo;
  return {
    id: f.id,
    numero: numeroDocumento(f),
    serie: f.serie,
    ejercicio: f.ejercicio,
    numeroOrden: f.numero ?? 0,
    fecha: f.fecha,
    cliente_id: f.cliente_id,
    cliente_codigo: codigo == null || String(codigo).trim() === "" ? null : String(codigo).trim(),
    cliente_nombre: f.cliente_nombre,
    total: redondear(total),
    cobrado: redondear(cobrado),
    pendiente: redondear(total - cobrado),
    fecha_cobro: fechas.length ? fechas[fechas.length - 1] : null,
  };
}

/** ¿Le queda algo por cobrar (o por devolver, si es una rectificativa)? */
export const tienePendiente = (f: Pick<FilaExtracto, "pendiente">): boolean => Math.abs(f.pendiente) >= 0.005;

export function sumar(filas: FilaExtracto[]): SumasExtracto {
  const s = { facturas: filas.length, total: 0, cobrado: 0, pendiente: 0 };
  for (const f of filas) {
    s.total += f.total;
    s.cobrado += f.cobrado;
    s.pendiente += f.pendiente;
  }
  return { facturas: s.facturas, total: redondear(s.total), cobrado: redondear(s.cobrado), pendiente: redondear(s.pendiente) };
}

/** Orden de las facturas: por fecha y, en el mismo día, por serie y número. */
export function compararFacturas(a: FilaExtracto, b: FilaExtracto): number {
  return a.fecha.localeCompare(b.fecha) || a.serie.localeCompare(b.serie) || a.ejercicio - b.ejercicio || a.numeroOrden - b.numeroOrden;
}

/** Agrupa por cliente, con los clientes por código (los que no tienen, al final por nombre) y sus facturas por fecha. */
export function agruparPorCliente(filas: FilaExtracto[]): GrupoCliente[] {
  const grupos = new Map<string, FilaExtracto[]>();
  for (const f of filas) {
    const clave = f.cliente_id ?? `sin:${f.cliente_nombre.trim().toLowerCase()}`;
    const g = grupos.get(clave);
    if (g) g.push(f);
    else grupos.set(clave, [f]);
  }
  return [...grupos.entries()]
    .map(([clave, fs]) => {
      const ordenadas = [...fs].sort(compararFacturas);
      return { clave, codigo: ordenadas[0].cliente_codigo, nombre: ordenadas[0].cliente_nombre, filas: ordenadas, ...sumar(ordenadas) };
    })
    .sort((a, b) => {
      if (a.codigo != null && b.codigo != null) return a.codigo.localeCompare(b.codigo, "es", { numeric: true }) || a.nombre.localeCompare(b.nombre, "es");
      if (a.codigo != null) return -1;
      if (b.codigo != null) return 1;
      return a.nombre.localeCompare(b.nombre, "es");
    });
}

/** «2 - HIERROS JATIVA S.L.» (o solo el nombre si el cliente no tiene código). */
export const nombreCliente = (codigo: string | null, nombre: string): string => (codigo != null ? `${codigo} - ${nombre}` : nombre);

/** Primer y último día del año de una fecha AAAA-MM-DD. */
export function anioDe(fecha: string): { desde: string; hasta: string } {
  const a = fecha.slice(0, 4);
  return { desde: `${a}-01-01`, hasta: `${a}-12-31` };
}
