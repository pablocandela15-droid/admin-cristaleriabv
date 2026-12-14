/**
 * Filtros y orden de los títulos de las tablas de presupuestos, albaranes y facturas (como el autofiltro de Excel),
 * y la selección de filas arrastrando con el ratón. Lo puro vive aquí para probarlo sin pintar la tabla.
 */

/** Columnas por las que se puede ordenar la lista. */
export type CampoOrden = "numero" | "fecha" | "cliente_nombre" | "estado" | "total";
export interface Orden { campo: CampoOrden; asc: boolean }
/** Como hasta ahora: lo más reciente arriba. */
export const ORDEN_POR_DEFECTO: Orden = { campo: "fecha", asc: false };

/** Lo que se escribe en los filtros de los títulos. Vacío = sin filtro. Fechas en «aaaa-mm-dd». */
export interface FiltrosColumnas {
  numeroDesde: string;
  numeroHasta: string;
  fechaDesde: string;
  fechaHasta: string;
  cliente: string;
  totalDesde: string;
  totalHasta: string;
}
export const SIN_FILTROS: FiltrosColumnas = { numeroDesde: "", numeroHasta: "", fechaDesde: "", fechaHasta: "", cliente: "", totalDesde: "", totalHasta: "" };

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
/** Número válido de un filtro («1.234,5» y «1234.5» valen) o null. */
export function numeroFiltro(t: string): number | null {
  const limpio = t.trim().replace(/\s|€/g, "");
  if (!limpio) return null;
  const normal = limpio.includes(",") ? limpio.replace(/\./g, "").replace(",", ".") : limpio;
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
}
/** Texto del filtro de cliente sin lo que rompe un `ilike` (comodines) y recortado. */
const textoCliente = (t: string) => t.replace(/[%_\\*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

/** Qué columnas tienen un filtro que de verdad se aplica. */
export function columnasFiltradas(f: FiltrosColumnas): { numero: boolean; fecha: boolean; cliente: boolean; total: boolean } {
  return {
    numero: numeroFiltro(f.numeroDesde) != null || numeroFiltro(f.numeroHasta) != null,
    fecha: FECHA.test(f.fechaDesde) || FECHA.test(f.fechaHasta),
    cliente: textoCliente(f.cliente) !== "",
    total: numeroFiltro(f.totalDesde) != null || numeroFiltro(f.totalHasta) != null,
  };
}
export const hayFiltrosColumnas = (f: FiltrosColumnas) => Object.values(columnasFiltradas(f)).some(Boolean);

/** Lo mínimo de una consulta de supabase-js que hace falta para filtrar. */
export interface ConsultaFiltrable<Q> {
  gte(columna: string, valor: unknown): Q;
  lte(columna: string, valor: unknown): Q;
  ilike(columna: string, patron: string): Q;
}

/** Añade a la consulta los filtros de los títulos (los vacíos o mal escritos no filtran). */
export function aplicarFiltrosColumnas<Q extends ConsultaFiltrable<Q>>(q: Q, f: FiltrosColumnas): Q {
  const nDesde = numeroFiltro(f.numeroDesde);
  const nHasta = numeroFiltro(f.numeroHasta);
  if (nDesde != null) q = q.gte("numero", Math.ceil(nDesde));
  if (nHasta != null) q = q.lte("numero", Math.floor(nHasta));
  if (FECHA.test(f.fechaDesde)) q = q.gte("fecha", f.fechaDesde);
  if (FECHA.test(f.fechaHasta)) q = q.lte("fecha", f.fechaHasta);
  const c = textoCliente(f.cliente);
  if (c) q = q.ilike("cliente_nombre", `%${c}%`);
  const tDesde = numeroFiltro(f.totalDesde);
  const tHasta = numeroFiltro(f.totalHasta);
  if (tDesde != null) q = q.gte("total", tDesde);
  if (tHasta != null) q = q.lte("total", tHasta);
  return q;
}

/**
 * Columnas de `order` para la lista, en orden. Siempre acaba en «id» para que la paginación sea estable.
 * El número va con su año (cada año empieza en 1); los borradores, sin número, quedan al final.
 */
export function columnasOrden(o: Orden): { columna: string; asc: boolean; nullsFirst?: boolean }[] {
  const { campo, asc } = o;
  const desempate = [{ columna: "id", asc: true }];
  if (campo === "numero") return [{ columna: "ejercicio", asc }, { columna: "numero", asc, nullsFirst: false }, ...desempate];
  if (campo === "fecha") return [{ columna: "fecha", asc }, { columna: "numero", asc, nullsFirst: !asc }, ...desempate];
  return [{ columna: campo, asc }, { columna: "fecha", asc: false }, ...desempate];
}

/** Ids de las filas entre la que se pulsó y la que está bajo el ratón (ambas incluidas), en el orden de la tabla. */
export function rangoArrastre<T extends { id: string }>(filas: T[], desde: number, hasta: number): T[] {
  if (desde < 0 || hasta < 0) return [];
  const [a, b] = desde <= hasta ? [desde, hasta] : [hasta, desde];
  return filas.slice(a, b + 1);
}

/**
 * Selección al arrastrar: sin Ctrl/⌘ el tramo arrastrado sustituye a lo marcado; con Ctrl/⌘ se suma a lo que ya
 * había (o, si se empezó sobre una fila ya marcada, se quita ese tramo).
 */
export function seleccionTrasArrastre<T extends { id: string }>(antes: T[], tramo: T[], { sumar, quitar }: { sumar: boolean; quitar: boolean }): T[] {
  if (!sumar) return tramo;
  const ids = new Set(tramo.map((t) => t.id));
  const resto = antes.filter((x) => !ids.has(x.id));
  return quitar ? resto : [...resto, ...tramo];
}
