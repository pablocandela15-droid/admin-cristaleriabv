// ============================================================================
//  Proyectos: cálculos del presupuesto al cliente y de coste y beneficio
// ----------------------------------------------------------------------------
//  Reglas del dueño (01/12/2026), con sus valores en proyectos_config:
//   · Importe de una parte = cantidad × precio × (1 − descuento).
//   · IVA por partes (21, 10 o 0 %): base y cuota de cada tipo por separado.
//   · Las partes «pendientes» (sin presupuesto de proveedor) no suman.
//   · Material: se vende como mínimo a ×multiplicador_minimo de su coste.
//   · Desplazamiento: euros_cada_10km por cada 10 km (o fracción) de ida, por viaje.
//   · Cobro de visita y presupuesto: desplazamiento + presupuesto según
//     complejidad; si el cliente acepta, se descuenta del total.
//   · Material general: material_general_pct % fijo del material previsto
//     (mismo importe en previsto y real: no se cuentan unidades).
//   · Real: material = facturas asignadas; mano de obra = horas apuntadas ×
//     coste/h de su categoría; desplazamiento = viajes reales × precio del viaje.
// ============================================================================
import type { CategoriaMo, Complejidad, ConfigProyectos, FacturaProyecto, HoraProyecto, IvaPct, LineaProyecto } from "./tipos";

export const redondear = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

type LineaCalculo = Pick<LineaProyecto, "tipo" | "cantidad" | "coste_unitario" | "precio_unitario" | "descuento_pct" | "iva_pct" | "pendiente">;

/** Importe de venta de una parte, sin IVA, con su descuento. */
export const importeLinea = (l: Pick<LineaCalculo, "cantidad" | "precio_unitario" | "descuento_pct">): number =>
  redondear(Number(l.cantidad) * Number(l.precio_unitario) * (1 - Number(l.descuento_pct) / 100));

/** Precio antes del descuento. */
export const brutoLinea = (l: Pick<LineaCalculo, "cantidad" | "precio_unitario">): number => redondear(Number(l.cantidad) * Number(l.precio_unitario));

/** Coste de una parte. */
export const costeLinea = (l: Pick<LineaCalculo, "cantidad" | "coste_unitario">): number => redondear(Number(l.cantidad) * Number(l.coste_unitario));

/** Veces que el precio (con descuento) cubre el coste; null sin coste. */
export const multiplicador = (importe: number, coste: number): number | null => (coste > 0 ? Math.round((importe / coste) * 100) / 100 : null);

/** Precio unitario mínimo para que, con el descuento, el material llegue al multiplicador. */
export function precioMinimo(costeUnitario: number, multiplicadorMinimo: number, descuentoPct = 0): number {
  const factor = 1 - descuentoPct / 100;
  if (factor <= 0) return 0;
  return Math.ceil(((costeUnitario * multiplicadorMinimo) / factor) * 100 - 1e-6) / 100;
}

/** ¿Esta parte de material se vende por debajo del mínimo? */
export function bajoMinimo(l: LineaCalculo, multiplicadorMinimo: number): boolean {
  if (l.tipo !== "material" || l.pendiente) return false;
  const coste = costeLinea(l);
  if (coste <= 0) return false;
  return importeLinea(l) + 0.005 < redondear(coste * multiplicadorMinimo);
}

/** Precio de un viaje: euros cada 10 km (o fracción) de ida. */
export function precioViaje(distanciaKm: number, eurosCada10km: number): number {
  const km = Math.max(0, Number(distanciaKm) || 0);
  if (km === 0) return 0;
  return redondear(Math.ceil(km / 10 - 1e-9) * eurosCada10km);
}

/** Cobro de visita y presupuesto (sin IVA): desplazamiento + presupuesto según su complejidad. */
export function cobroVisita(distanciaKm: number, complejidad: Complejidad | null, config: ConfigProyectos): number {
  return redondear(precioViaje(distanciaKm, config.euros_cada_10km) + (complejidad ? config.cobro_presupuesto[complejidad] : 0));
}

export interface GrupoIva {
  iva: IvaPct;
  base: number;
  cuota: number;
}

export interface TotalesPresupuesto {
  grupos: GrupoIva[];
  base: number;
  iva: number;
  total: number;
  /** Visita y presupuesto ya cobrados, con su IVA (se descuentan). */
  yaCobrado: number;
  quedaPorCobrar: number;
  /** Descuento total aplicado (sin IVA). */
  descuento: number;
}

/** Totales del presupuesto al cliente: base y cuota por tipo de IVA, total y lo que queda tras lo cobrado en la visita. */
export function totalesPresupuesto(lineas: LineaCalculo[], visitaCobrada = 0, visitaIvaPct: IvaPct = 21): TotalesPresupuesto {
  const porIva = new Map<IvaPct, number>();
  let descuento = 0;
  for (const l of lineas) {
    if (l.pendiente) continue;
    const imp = importeLinea(l);
    descuento += brutoLinea(l) - imp;
    const iva = Number(l.iva_pct) as IvaPct;
    porIva.set(iva, redondear((porIva.get(iva) ?? 0) + imp));
  }
  const grupos = [...porIva.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([iva, base]) => ({ iva, base, cuota: redondear((base * iva) / 100) }));
  const base = redondear(grupos.reduce((s, g) => s + g.base, 0));
  const iva = redondear(grupos.reduce((s, g) => s + g.cuota, 0));
  const total = redondear(base + iva);
  const yaCobrado = redondear(Number(visitaCobrada || 0) * (1 + visitaIvaPct / 100));
  return { grupos, base, iva, total, yaCobrado, quedaPorCobrar: redondear(total - yaCobrado), descuento: redondear(descuento) };
}

export interface FilaCoste {
  clave: "material" | "material_general" | "mano_obra" | "desplazamiento" | "otro";
  etiqueta: string;
  previsto: number;
  real: number;
}

export interface ResumenCostes {
  filas: FilaCoste[];
  costePrevisto: number;
  costeReal: number;
  precio: number;
  beneficioPrevisto: number;
  beneficioReal: number;
  margenPrevisto: number | null;
  margenReal: number | null;
  /** Venta del material frente a su coste previsto y real (×). */
  multMaterialPrevisto: number | null;
  multMaterialReal: number | null;
  /** Venta del material (con descuentos, sin IVA). */
  ventaMaterial: number;
  horasPrevistas: Record<CategoriaMo, number>;
  horasReales: Record<CategoriaMo, number>;
  viajesPrevistos: number;
}

const pct = (b: number, p: number): number | null => (p > 0 ? Math.round((b / p) * 1000) / 10 : null);

/** Coste previsto y real, precio, beneficio y margen de un proyecto. */
export function resumenCostes(params: {
  lineas: LineaProyecto[];
  horas: HoraProyecto[];
  facturas: Pick<FacturaProyecto, "importe_proyecto">[];
  viajesReales: number;
  distanciaKm: number;
  config: ConfigProyectos;
}): ResumenCostes {
  const { lineas, horas, facturas, viajesReales, distanciaKm, config } = params;
  const vivas = lineas.filter((l) => !l.pendiente);
  const sumaCoste = (t: LineaProyecto["tipo"]) => redondear(vivas.filter((l) => l.tipo === t).reduce((s, l) => s + costeLinea(l), 0));
  const sumaVenta = (t: LineaProyecto["tipo"]) => redondear(vivas.filter((l) => l.tipo === t).reduce((s, l) => s + importeLinea(l), 0));

  const materialPrevisto = sumaCoste("material");
  const materialGeneral = redondear((materialPrevisto * config.material_general_pct) / 100);
  const materialReal = redondear(facturas.reduce((s, f) => s + Number(f.importe_proyecto || 0), 0));

  const horasPrevistas: Record<CategoriaMo, number> = { oficial: 0, peon: 0, aprendiz: 0 };
  let moPrevisto = 0;
  for (const l of vivas.filter((x) => x.tipo === "mano_obra")) {
    if (l.categoria_mo) horasPrevistas[l.categoria_mo] = redondear(horasPrevistas[l.categoria_mo] + Number(l.cantidad));
    moPrevisto += costeLinea(l);
  }
  const horasReales: Record<CategoriaMo, number> = { oficial: 0, peon: 0, aprendiz: 0 };
  let moReal = 0;
  for (const h of horas) {
    horasReales[h.categoria_mo] = redondear(horasReales[h.categoria_mo] + Number(h.horas));
    moReal += Number(h.horas) * config.mano_obra[h.categoria_mo].coste;
  }

  const viajesPrevistos = redondear(vivas.filter((l) => l.tipo === "desplazamiento").reduce((s, l) => s + Number(l.cantidad), 0));
  const desplPrevisto = sumaCoste("desplazamiento");
  const desplReal = redondear(Number(viajesReales || 0) * precioViaje(distanciaKm, config.euros_cada_10km));
  const otro = sumaCoste("otro");

  const filas: FilaCoste[] = [
    { clave: "material", etiqueta: "Material (facturas de proveedor)", previsto: materialPrevisto, real: materialReal },
    { clave: "material_general", etiqueta: `Material general (${config.material_general_pct} % fijo)`, previsto: materialGeneral, real: materialGeneral },
    { clave: "mano_obra", etiqueta: "Mano de obra", previsto: redondear(moPrevisto), real: redondear(moReal) },
    { clave: "desplazamiento", etiqueta: "Desplazamiento", previsto: desplPrevisto, real: desplReal },
    { clave: "otro", etiqueta: "Otros", previsto: otro, real: otro },
  ];
  const costePrevisto = redondear(filas.reduce((s, f) => s + f.previsto, 0));
  const costeReal = redondear(filas.reduce((s, f) => s + f.real, 0));
  const precio = totalesPresupuesto(vivas).base;
  const beneficioPrevisto = redondear(precio - costePrevisto);
  const beneficioReal = redondear(precio - costeReal);
  const ventaMaterial = sumaVenta("material");
  return {
    filas,
    costePrevisto,
    costeReal,
    precio,
    beneficioPrevisto,
    beneficioReal,
    margenPrevisto: pct(beneficioPrevisto, precio),
    margenReal: pct(beneficioReal, precio),
    multMaterialPrevisto: multiplicador(ventaMaterial, materialPrevisto),
    multMaterialReal: facturas.length ? multiplicador(ventaMaterial, materialReal) : null,
    ventaMaterial,
    horasPrevistas,
    horasReales,
    viajesPrevistos,
  };
}

/** Descuento del cliente para una partida (0 si no tiene). */
export const descuentoCliente = (descuentos: Record<string, number> | null | undefined, partida: string): number =>
  Number(descuentos?.[partida] ?? 0) || 0;

// useGrouping "always": en español 2.577,50 (por defecto no agrupa los números de 4 cifras).
const fmt = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" } as unknown as Intl.NumberFormatOptions);
/** 1.234,56 € */
export const euros = (n: number | null | undefined): string => `${fmt.format(Number(n ?? 0))} €`;
/** ×1,93 */
export const veces = (n: number | null | undefined): string => (n == null ? "—" : `×${fmt.format(n)}`);
/** 44,3 % */
export const porcentaje = (n: number | null | undefined): string =>
  n == null ? "—" : `${new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 }).format(n)} %`;
