// ============================================================================
//  ContaGlass: cálculos que hace la pantalla antes de guardar
// ----------------------------------------------------------------------------
//  La base repite las comprobaciones (un asiento siempre cuadra, las cuentas
//  existen…): esto es para avisar mientras se escribe, no para decidir.
// ============================================================================
import type { ApunteEntrada, FilaBalance, LineaIva } from "./tipos";

const redondear = (n: number, d = 2): number => Number(`${Math.round(Number(`${Math.abs(n)}e${d}`))}e-${d}`) * (n < 0 ? -1 : 1) || 0;

/**
 * La cuenta como se guarda: «700» es 70000000 y «430.12» es 43000012 (con 8 dígitos). El punto separa la raíz del
 * final, igual que en ContaSOL. Lo que no sean cifras (o un punto) se devuelve tal cual, para que la base lo rechace.
 */
export function cuentaCompleta(texto: string, digitos: number): string {
  const v = texto.trim();
  const conPunto = v.match(/^(\d+)\.(\d*)$/);
  if (conPunto) {
    const [, a, b] = conPunto;
    return a.length + b.length >= digitos ? a + b : a + b.padStart(digitos - a.length, "0");
  }
  if (/^\d+$/.test(v) && v.length < digitos) return v.padEnd(digitos, "0");
  return v;
}

/** «43000012» → «430.12»: más corta de leer y de teclear. Las de grupo se quedan como están. */
export function cuentaCorta(codigo: string, digitos: number): string {
  if (codigo.length !== digitos || codigo.length <= 3) return codigo;
  const raiz = codigo.slice(0, 3);
  const resto = codigo.slice(3).replace(/^0+/, "");
  return resto ? `${raiz}.${resto}` : raiz;
}

export interface Cuadre { debe: number; haber: number; diferencia: number; cuadra: boolean }

/** Sumas del debe y del haber de unos apuntes y si cuadran. */
export function cuadre(apuntes: Pick<ApunteEntrada, "debe" | "haber">[]): Cuadre {
  const debe = redondear(apuntes.reduce((t, a) => t + (a.debe || 0), 0));
  const haber = redondear(apuntes.reduce((t, a) => t + (a.haber || 0), 0));
  const diferencia = redondear(debe - haber);
  return { debe, haber, diferencia, cuadra: diferencia === 0 && debe !== 0 };
}

export interface TotalesIva { lineas: LineaIva[]; base: number; cuota: number; recargo: number; retencion: number; total: number }

/** Cuotas y total de un registro de IVA: cada base con su tipo de IVA y de recargo, menos la retención. */
export function totalesIva(lineas: { base: number; iva_pct: number; recargo_pct: number }[], retencionPct = 0): TotalesIva {
  const hechas = lineas.filter((l) => l.base !== 0).map((l) => ({
    base: redondear(l.base), iva_pct: l.iva_pct, cuota: redondear((l.base * l.iva_pct) / 100), recargo_pct: l.recargo_pct, recargo: redondear((l.base * l.recargo_pct) / 100),
  }));
  const base = redondear(hechas.reduce((t, l) => t + l.base, 0));
  const cuota = redondear(hechas.reduce((t, l) => t + l.cuota, 0));
  const recargo = redondear(hechas.reduce((t, l) => t + l.recargo, 0));
  const retencion = redondear((base * retencionPct) / 100);
  return { lineas: hechas, base, cuota, recargo, retencion, total: redondear(base + cuota + recargo - retencion) };
}

/** Totales de un balance de sumas y saldos: debe, haber, saldos deudores y saldos acreedores. */
export function totalesBalance(filas: FilaBalance[]): { debe: number; haber: number; deudor: number; acreedor: number } {
  let debe = 0, haber = 0, deudor = 0, acreedor = 0;
  for (const f of filas) {
    debe += f.debe;
    haber += f.haber;
    if (f.saldo > 0) deudor += f.saldo;
    else acreedor -= f.saldo;
  }
  return { debe: redondear(debe), haber: redondear(haber), deudor: redondear(deudor), acreedor: redondear(acreedor) };
}

/** Saldo que va quedando apunte a apunte en un mayor, a partir del saldo anterior. */
export function saldosAcumulados(saldoAnterior: number, apuntes: { debe: number; haber: number }[]): number[] {
  let saldo = saldoAnterior;
  return apuntes.map((a) => (saldo = redondear(saldo + a.debe - a.haber)));
}

const celdaCsv = (v: string | number | null | undefined): string => {
  if (v == null) return "";
  if (typeof v === "number") return String(v).replace(".", ",");
  return /[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};

/** Tabla en CSV para Excel en español: punto y coma, coma decimal y BOM para los acentos. */
export function csv(cabecera: string[], filas: (string | number | null | undefined)[][]): string {
  return "﻿" + [cabecera, ...filas].map((f) => f.map(celdaCsv).join(";")).join("\r\n");
}

export function descargarTexto(nombre: string, contenido: string, tipo = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Trimestre (1–4) de una fecha AAAA-MM-DD. */
export const trimestreDe = (fecha: string): number => Math.floor((Number(fecha.slice(5, 7)) - 1) / 3) + 1;

/** Primer y último día de un trimestre de un año. */
export function fechasTrimestre(ejercicio: number, trimestre: number): { desde: string; hasta: string } {
  const mes = (trimestre - 1) * 3 + 1;
  const fin = new Date(Date.UTC(ejercicio, mes + 2, 0)).getUTCDate();
  const dos = (n: number) => String(n).padStart(2, "0");
  return { desde: `${ejercicio}-${dos(mes)}-01`, hasta: `${ejercicio}-${dos(mes + 2)}-${dos(fin)}` };
}

export interface CuentasFactura {
  /** Cliente (emitida) o proveedor/acreedor (recibida). */
  tercero: string;
  /** Ventas (emitida) o compra/gasto (recibida). */
  contrapartida: string;
  /** IVA repercutido (477) o soportado (472). */
  iva: string;
  /** Retenciones soportadas (473) en una emitida; retenciones practicadas (4751) en una recibida. */
  retencion: string;
}

/**
 * Apuntes del asiento de una factura a partir de su registro de IVA, como los propone ContaSOL:
 *  · emitida (repercutido): cliente y retención al debe; ventas e IVA (con el recargo) al haber;
 *  · recibida (soportado): gasto e IVA (con el recargo) al debe; proveedor y retención al haber.
 * Un importe negativo (rectificativa) cambia de lado. Los apuntes sin importe no salen.
 */
export function apuntesDeFactura(libro: "repercutido" | "soportado", t: TotalesIva, c: CuentasFactura, concepto: string, documento: string | null): ApunteEntrada[] {
  const emitida = libro === "repercutido";
  const lado = (alDebe: boolean, cuenta: string, importe: number): ApunteEntrada | null => {
    if (!importe) return null;
    const enDebe = alDebe === importe > 0;
    return { cuenta, concepto, documento, debe: enDebe ? Math.abs(importe) : 0, haber: enDebe ? 0 : Math.abs(importe) };
  };
  const lista = emitida
    ? [lado(true, c.tercero, t.total), lado(true, c.retencion, t.retencion), lado(false, c.contrapartida, t.base), lado(false, c.iva, redondear(t.cuota + t.recargo))]
    : [lado(true, c.contrapartida, t.base), lado(true, c.iva, redondear(t.cuota + t.recargo)), lado(false, c.tercero, t.total), lado(false, c.retencion, t.retencion)];
  return lista.filter((a): a is ApunteEntrada => a !== null);
}
