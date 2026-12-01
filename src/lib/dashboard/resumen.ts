// ============================================================================
//  Dashboard › «Hoy en la cristalería» (01/12/2026): las cifras del día a día
// ----------------------------------------------------------------------------
//  Cuatro tarjetas, cada una de un módulo (solo salen si el usuario lo ve y el
//  módulo está activado). Aquí solo los cálculos, sin React ni Supabase:
//    · Visitas técnicas: las reservadas de hoy y de los próximos 7 días, y la
//      siguiente que toca (la primera de hoy que aún no ha terminado).
//    · Presupuestos: solicitudes de la web sin revisar y enviados sin respuesta
//      (con cuántos ya han caducado).
//    · Proyectos: en curso, por empezar, lo que queda por cobrar de los
//      finalizados y lo presupuestado que espera la respuesta del cliente.
//    · Facturas: gasto en facturas de proveedores del mes (por fecha de la
//      factura) frente al mes anterior completo.
// ============================================================================
import { columnaEstado, type EstadoProyecto, type IvaPct, type LineaProyecto } from "@/lib/proyectos/tipos";
import { redondear, totalesPresupuesto } from "@/lib/proyectos/calculos";
import { estaCaducado, sumarDias } from "@/lib/presupuestos/estados";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const dos = (n: number) => String(n).padStart(2, "0");

// ─── Visitas ────────────────────────────────────────────────────────────────
export interface VisitaResumen {
  id: string;
  fecha: string;
  hora_inicio: string;
  hora_fin: string;
  cliente_nombre: string;
  poblacion: string;
  tipo_nombre: string;
}

export interface ResumenVisitas {
  hoy: number;
  semana: number;
  proxima: VisitaResumen | null;
}

/** `visitas`: las reservadas desde hoy, en cualquier orden. `ahora`: «HH:MM» local. */
export function resumenVisitas(visitas: VisitaResumen[], hoy: string, ahora: string): ResumenVisitas {
  const hasta = sumarDias(hoy, 6);
  const enSemana = visitas
    .filter((v) => v.fecha >= hoy && v.fecha <= hasta)
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.hora_inicio.localeCompare(b.hora_inicio));
  const proxima = enSemana.find((v) => v.fecha > hoy || v.hora_fin.slice(0, 5) > ahora) ?? null;
  return { hoy: enSemana.filter((v) => v.fecha === hoy).length, semana: enSemana.length, proxima };
}

/** «Hoy 10:30», «Mañana 9:00», «jue 4 dic 17:00». */
export function cuandoVisita(v: Pick<VisitaResumen, "fecha" | "hora_inicio">, hoy: string): string {
  const hora = v.hora_inicio.slice(0, 5).replace(/^0/, "");
  if (v.fecha === hoy) return `Hoy ${hora}`;
  if (v.fecha === sumarDias(hoy, 1)) return `Mañana ${hora}`;
  const [a, m, d] = v.fecha.split("-").map(Number);
  return `${DIAS[new Date(a, m - 1, d).getDay()]} ${d} ${MESES[m - 1].slice(0, 3)} ${hora}`;
}

// ─── Presupuestos ───────────────────────────────────────────────────────────
export interface PresupuestoResumen {
  estado: string;
  fecha: string;
  validez_dias: number;
}

export interface ResumenPresupuestos {
  solicitudes: number;
  enviados: number;
  caducados: number;
}

export function resumenPresupuestos(filas: PresupuestoResumen[], hoy: string): ResumenPresupuestos {
  const enviados = filas.filter((p) => p.estado === "enviado");
  return {
    solicitudes: filas.filter((p) => p.estado === "solicitud").length,
    enviados: enviados.length,
    caducados: enviados.filter((p) => estaCaducado({ estado: "enviado", fecha: p.fecha, validez_dias: Number(p.validez_dias) }, hoy)).length,
  };
}

// ─── Proyectos ──────────────────────────────────────────────────────────────
export interface ProyectoResumen {
  id: string;
  estado: EstadoProyecto;
  visita_cobrada: number;
  visita_iva_pct: IvaPct;
}

export type LineaResumen = Pick<
  LineaProyecto,
  "proyecto_id" | "tipo" | "cantidad" | "coste_unitario" | "precio_unitario" | "descuento_pct" | "iva_pct" | "pendiente"
>;

export interface ResumenProyectos {
  enCurso: number;
  porEmpezar: number;
  /** Finalizados (sin cobrar): total con IVA menos lo cobrado en la visita. */
  porCobrar: number;
  numPorCobrar: number;
  /** «Presupuesto pasado»: base sin IVA de lo que espera la respuesta del cliente. */
  enEspera: number;
  numEnEspera: number;
}

/** Estados cuyas líneas hacen falta para las cifras (el resto solo cuenta). */
export const ESTADOS_CON_IMPORTE: EstadoProyecto[] = ["finalizado", "presupuesto_pasado"];

export function resumenProyectos(proyectos: ProyectoResumen[], lineas: LineaResumen[]): ResumenProyectos {
  const lineasDe = new Map<string, LineaResumen[]>();
  for (const l of lineas) lineasDe.set(l.proyecto_id, [...(lineasDe.get(l.proyecto_id) ?? []), l]);
  const r: ResumenProyectos = { enCurso: 0, porEmpezar: 0, porCobrar: 0, numPorCobrar: 0, enEspera: 0, numEnEspera: 0 };
  for (const p of proyectos) {
    const col = columnaEstado(p.estado);
    if (col === "en_curso") r.enCurso++;
    if (col === "futuros") r.porEmpezar++;
    if (p.estado === "finalizado") {
      const t = totalesPresupuesto(lineasDe.get(p.id) ?? [], Number(p.visita_cobrada || 0), p.visita_iva_pct);
      r.numPorCobrar++;
      r.porCobrar = redondear(r.porCobrar + Math.max(0, t.quedaPorCobrar));
    }
    if (p.estado === "presupuesto_pasado") {
      r.numEnEspera++;
      r.enEspera = redondear(r.enEspera + totalesPresupuesto(lineasDe.get(p.id) ?? []).base);
    }
  }
  return r;
}

// ─── Facturas ───────────────────────────────────────────────────────────────
export interface FacturaResumen {
  fecha: string;
  total: number | null;
}

export interface ResumenGasto {
  mes: number;
  numMes: number;
  mesAnterior: number;
  etiquetaMes: string;
  etiquetaMesAnterior: string;
}

/** Primer día del mes anterior y último del mes actual (para la consulta). */
export function rangoGasto(hoy: string): { desde: string; hasta: string } {
  const [a, m] = hoy.split("-").map(Number);
  const ant = m === 1 ? { a: a - 1, m: 12 } : { a, m: m - 1 };
  const ultimo = new Date(a, m, 0).getDate();
  return { desde: `${ant.a}-${dos(ant.m)}-01`, hasta: `${a}-${dos(m)}-${dos(ultimo)}` };
}

export function resumenGasto(facturas: FacturaResumen[], hoy: string): ResumenGasto {
  const mesActual = hoy.slice(0, 7);
  const mesPrevio = rangoGasto(hoy).desde.slice(0, 7);
  const r = { mes: 0, numMes: 0, mesAnterior: 0 };
  for (const f of facturas) {
    const t = Number(f.total ?? 0);
    if (f.fecha.startsWith(mesActual)) {
      r.mes += t;
      r.numMes++;
    } else if (f.fecha.startsWith(mesPrevio)) r.mesAnterior += t;
  }
  return {
    mes: redondear(r.mes),
    numMes: r.numMes,
    mesAnterior: redondear(r.mesAnterior),
    etiquetaMes: MESES[Number(mesActual.slice(5, 7)) - 1],
    etiquetaMesAnterior: MESES[Number(mesPrevio.slice(5, 7)) - 1],
  };
}

/** «1.234 €» (sin decimales: es un resumen). */
// useGrouping "always": en español por defecto no agrupa los números de 4 cifras (1234 → 1.234).
const fmtEuros = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0, useGrouping: "always" } as unknown as Intl.NumberFormatOptions);
export const eurosRedondos = (n: number): string => `${fmtEuros.format(Math.round(n))} €`;
