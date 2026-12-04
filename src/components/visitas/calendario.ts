import { sumarDias, type EstadoVisita, type Franja, type RutaDia, type TramoRuta, type Visita } from "@/hooks/useVisitas";

// Cálculos de las vistas de calendario de Visitas técnicas (sin React, para poder probarlos).

export const aMin = (h: string) => {
  const [a, b] = h.slice(0, 5).split(":").map(Number);
  return a * 60 + b;
};

/** Día de la semana ISO (1 = lunes … 7 = domingo) de una fecha AAAA-MM-DD. */
export const diaIso = (fecha: string) => new Date(`${fecha}T12:00:00Z`).getUTCDay() || 7;

/** Colores del bloque de cada visita en el calendario, según su estado. */
export const COLOR_ESTADO: Record<EstadoVisita, string> = {
  reservada: "border-sky-500 bg-sky-100 text-sky-950 dark:bg-sky-950 dark:text-sky-50",
  hecha: "border-emerald-500 bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-50",
  no_presentado: "border-amber-500 bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-50",
  cancelada: "border-muted-foreground/40 bg-muted text-muted-foreground line-through",
};

/**
 * Horas que enseña la vista semana: de la primera hora en punto con franja o visita a la última, con un mínimo de
 * 8:00 a 14:00 para que la rejilla no quede vacía.
 */
export function rangoHoras(franjas: Franja[], visitas: Visita[]): { desde: number; hasta: number } {
  let desde = 8 * 60;
  let hasta = 14 * 60;
  for (const f of franjas) {
    desde = Math.min(desde, aMin(f.inicio));
    hasta = Math.max(hasta, aMin(f.fin));
  }
  for (const v of visitas) {
    desde = Math.min(desde, aMin(v.hora_inicio));
    hasta = Math.max(hasta, aMin(v.hora_inicio) + v.duracion_min);
  }
  return { desde: Math.floor(desde / 60) * 60, hasta: Math.min(24 * 60, Math.ceil(hasta / 60) * 60) };
}

export type Colocada = { visita: Visita; columna: number; columnas: number };

/**
 * Coloca las visitas de un día en columnas para que las que se solapan (por ejemplo, una puesta a mano encima de
 * otra) se vean lado a lado en vez de una encima de otra.
 */
export function colocarDia(visitas: Visita[]): Colocada[] {
  const orden = [...visitas].sort((a, b) => aMin(a.hora_inicio) - aMin(b.hora_inicio) || b.duracion_min - a.duracion_min);
  const out: Colocada[] = [];
  let grupo: Colocada[] = [];
  let finGrupo = -1;
  const cerrar = () => {
    const n = Math.max(1, ...grupo.map((g) => g.columna + 1));
    for (const g of grupo) g.columnas = n;
    out.push(...grupo);
    grupo = [];
  };
  for (const v of orden) {
    const ini = aMin(v.hora_inicio);
    if (grupo.length && ini >= finGrupo) cerrar();
    const ocupadas = new Set(grupo.filter((g) => aMin(g.visita.hora_inicio) + g.visita.duracion_min > ini).map((g) => g.columna));
    let col = 0;
    while (ocupadas.has(col)) col++;
    grupo.push({ visita: v, columna: col, columnas: 1 });
    finGrupo = Math.max(finGrupo, ini + v.duracion_min);
  }
  if (grupo.length) cerrar();
  return out;
}

/** Primer día del mes de una fecha. */
export const inicioMes = (fecha: string) => `${fecha.slice(0, 7)}-01`;

/** Mes siguiente (n = 1) o anterior (n = -1), como primer día del mes. */
export function sumarMeses(fecha: string, n: number): string {
  const d = new Date(`${inicioMes(fecha)}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/** Las semanas (de lunes a domingo) que cubren el mes: 4 a 6 filas de 7 fechas. */
export function semanasDelMes(fecha: string): string[][] {
  const primero = inicioMes(fecha);
  const mes = primero.slice(0, 7);
  let lunes = sumarDias(primero, 1 - diaIso(primero));
  const semanas: string[][] = [];
  while (semanas.length === 0 || lunes.slice(0, 7) === mes) {
    semanas.push(Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i)));
    lunes = sumarDias(lunes, 7);
  }
  return semanas;
}

/** «Diciembre de 2026» (solo la primera en mayúscula). */
export function nombreMes(fecha: string): string {
  const t = new Date(`${inicioMes(fecha)}T12:00:00Z`).toLocaleDateString("es-ES", { month: "long", year: "numeric", timeZone: "UTC" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Color de cada día de la semana en el mapa y la ruta (lunes … domingo), distinguibles entre sí y sobre el mapa. */
export const COLORES_DIA = ["#2563eb", "#0d9488", "#7c3aed", "#db2777", "#ea580c", "#16a34a", "#64748b"];
export const colorDia = (fecha: string) => COLORES_DIA[diaIso(fecha) - 1];

/** Tramo de llegada a cada visita (desde el taller o desde la anterior). */
export function tramoDeLlegada(ruta: RutaDia | undefined): Map<string, TramoRuta> {
  const m = new Map<string, TramoRuta>();
  for (const t of ruta?.tramos ?? []) if (t.hasta !== "origen") m.set(t.hasta, t);
  return m;
}
