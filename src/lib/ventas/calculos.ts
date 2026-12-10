// ============================================================================
//  Ventas: importes de las líneas y totales del documento
// ----------------------------------------------------------------------------
//  Los mismos pasos y redondeos que la base (ventas_linea_antes y
//  ventas_calcular, migración 20261210100000_ventas): lo que se ve al escribir
//  es lo que se guarda. Todo en enteros (BigInt): con decimales de JavaScript,
//  1,005 € se redondearía a 1,00 y la base diría 1,01.
// ============================================================================
import type { ConfigVentas, GrupoIva, IvaTipo, RegimenIva, Vencimiento } from "./tipos";

/** Entero escalado (n × 10^decimales), sin errores de coma flotante. */
function escalar(n: number, decimales: number): bigint {
  if (!Number.isFinite(n)) return 0n;
  const [entero, frac = ""] = Math.abs(n).toFixed(decimales + 4).split(".");
  // toFixed con 4 decimales de más y redondeo propio: 19.5 → "19.50000000", 0.1+0.2 → "0.30000000".
  const base = BigInt(entero + frac.slice(0, decimales));
  const resto = Number(frac.slice(decimales, decimales + 4));
  const v = resto >= 5000 ? base + 1n : base;
  return n < 0 ? -v : v;
}

/** División entera redondeando al más cercano; el medio, alejándose del cero (como round() de Postgres). */
function dividir(n: bigint, d: bigint): bigint {
  const negativo = n < 0n !== d < 0n;
  const a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  const q = (a * 2n + b) / (b * 2n);
  return negativo ? -q : q;
}

const aEuros = (centimos: bigint): number => Number(centimos) / 100;
const centimos = (euros: number): bigint => escalar(euros, 2);

/** % (con 2 decimales) de un importe en céntimos, redondeado al céntimo. */
const porcentaje = (c: bigint, pct: number): bigint => dividir(c * escalar(pct, 2), 10000n);

export interface LineaCalculo {
  cantidad: number;
  precio: number;
  dto1?: number;
  dto2?: number;
  dto3?: number;
  iva_pct: number;
}

/** Importe de una línea: cantidad × precio − descuentos en cascada, a 2 decimales. */
export function importeLinea(l: Pick<LineaCalculo, "cantidad" | "precio" | "dto1" | "dto2" | "dto3">): number {
  const cien = 10000n;
  const producto = escalar(l.cantidad, 4) * escalar(l.precio, 4)
    * (cien - escalar(l.dto1 ?? 0, 2)) * (cien - escalar(l.dto2 ?? 0, 2)) * (cien - escalar(l.dto3 ?? 0, 2));
  // Escala: 10^4 × 10^4 × (10^4)^3 = 10^20; a céntimos (10^2), entre 10^18.
  return aEuros(dividir(producto, 10n ** 18n));
}

export interface OpcionesTotales {
  regimen_iva: RegimenIva;
  recargo_equivalencia: boolean;
  descuento_pct: number;
  pronto_pago_pct: number;
  retencion_pct: number;
}

export interface Totales {
  neto: number;
  base_imponible: number;
  cuota_iva: number;
  cuota_recargo: number;
  retencion_importe: number;
  total: number;
  desglose: GrupoIva[];
}

type TiposIva = Pick<ConfigVentas, "iva_general" | "iva_reducido" | "iva_superreducido" | "recargo_general" | "recargo_reducido" | "recargo_superreducido">;

/** % de recargo de equivalencia que corresponde a un % de IVA (0 si no hay). */
export function recargoDe(ivaPct: number, cfg: TiposIva): number {
  if (ivaPct === cfg.iva_general) return cfg.recargo_general;
  if (ivaPct === cfg.iva_reducido) return cfg.recargo_reducido;
  if (ivaPct === cfg.iva_superreducido) return cfg.recargo_superreducido;
  return 0;
}

/** % de IVA de un tipo de artículo. */
export function ivaDeTipo(tipo: IvaTipo, cfg: TiposIva): number {
  if (tipo === "general") return cfg.iva_general;
  if (tipo === "reducido") return cfg.iva_reducido;
  if (tipo === "superreducido") return cfg.iva_superreducido;
  return 0;
}

/** Totales del documento: por cada % de IVA, neto → descuento → pronto pago → base → cuota (y recargo). */
export function calcularTotales(lineas: LineaCalculo[], o: OpcionesTotales, cfg: TiposIva): Totales {
  const general = o.regimen_iva === "general";
  const grupos = new Map<number, bigint>();
  for (const l of lineas) {
    const imp = centimos(importeLinea(l));
    if (imp === 0n) continue;
    const clave = general ? l.iva_pct : 0;
    grupos.set(clave, (grupos.get(clave) ?? 0n) + imp);
  }
  let neto = 0n, base = 0n, iva = 0n, recargo = 0n;
  const desglose: GrupoIva[] = [];
  for (const [pct, netoGrupo] of [...grupos.entries()].sort((a, b) => b[0] - a[0])) {
    const dto = porcentaje(netoGrupo, o.descuento_pct);
    const pp = porcentaje(netoGrupo - dto, o.pronto_pago_pct);
    const baseGrupo = netoGrupo - dto - pp;
    const cuota = general ? porcentaje(baseGrupo, pct) : 0n;
    const recPct = general && o.recargo_equivalencia ? recargoDe(pct, cfg) : 0;
    const rec = porcentaje(baseGrupo, recPct);
    neto += netoGrupo; base += baseGrupo; iva += cuota; recargo += rec;
    desglose.push({ iva_pct: pct, neto: aEuros(netoGrupo), descuento: aEuros(dto), pronto_pago: aEuros(pp), base: aEuros(baseGrupo),
      cuota: aEuros(cuota), recargo_pct: recPct, recargo: aEuros(rec) });
  }
  const retencion = porcentaje(base, o.retencion_pct);
  return { neto: aEuros(neto), base_imponible: aEuros(base), cuota_iva: aEuros(iva), cuota_recargo: aEuros(recargo),
    retencion_importe: aEuros(retencion), total: aEuros(base + iva + recargo - retencion), desglose };
}

/** Suma días a una fecha AAAA-MM-DD. */
export function sumarDias(fecha: string, dias: number): string {
  const [a, m, d] = fecha.split("-").map(Number);
  const f = new Date(Date.UTC(a, m - 1, d + dias));
  return f.toISOString().slice(0, 10);
}

/** Vencimientos de una forma de pago: a partes iguales; el pico, en el último (como ventas_emitir_factura). */
export function vencimientosDe(total: number, fecha: string, dias: number[]): Vencimiento[] {
  const n = dias.length;
  if (n === 0) return [];
  const t = centimos(total);
  const parte = dividir(t, BigInt(n));
  return dias.map((d, i) => ({ fecha: sumarDias(fecha, d), importe: aEuros(i < n - 1 ? parte : t - parte * BigInt(n - 1)) }));
}

// En español los miles solo se separan a partir de 10.000 («3026,20» pero «12.345,00»). En un presupuesto o una
// factura se espera el punto siempre («3.026,20»): por eso `useGrouping: "always"`.
const SIEMPRE_MILES = { useGrouping: "always" } as unknown as Intl.NumberFormatOptions;
const FORMATO_EUROS = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", ...SIEMPRE_MILES });
const FORMATO_NUMERO = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2, ...SIEMPRE_MILES });

export const euros = (n: number): string => FORMATO_EUROS.format(n);
/** Importe con dos decimales y sin símbolo («1.234,50»). */
export const importe = (n: number): string => FORMATO_NUMERO.format(n);
/** Cantidad, precio o %: sin ceros de más («2», «1,5», «19,1234»). */
export const cantidad = (n: number, maximo = 4): string =>
  new Intl.NumberFormat("es-ES", { minimumFractionDigits: 0, maximumFractionDigits: maximo }).format(n);
/** Fecha AAAA-MM-DD → DD/MM/AAAA. */
export const fechaCorta = (f: string | null | undefined): string => {
  if (!f) return "";
  const [a, m, d] = f.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
};
/** Hoy en AAAA-MM-DD (hora local). */
export const hoy = (): string => {
  const f = new Date();
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-${String(f.getDate()).padStart(2, "0")}`;
};
