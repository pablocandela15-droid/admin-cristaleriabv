// ============================================================================
//  Visitas técnicas · huecos libres y orden óptimo de un día (sin red ni Deno)
// ----------------------------------------------------------------------------
//  Todo en minutos desde las 00:00 (hora de España). Las funciones reciben el
//  tiempo de viaje entre dos puntos ya calculado (`viaje(a, b)`, en minutos),
//  así que aquí no hay mapas: ver ./rutas.ts.
//
//   · horasLibres(): las horas de inicio que se pueden ofrecer a un cliente en
//     una franja (por ejemplo, martes de 8:00 a 10:00). Una hora vale si la
//     visita entera cabe en la franja, no pisa nada ocupado del Google Calendar
//     y hay tiempo de llegar desde la visita anterior y de ir a la siguiente
//     (viaje + margen). Con `kmMax`, además, la visita nueva no puede quedar a
//     más de esos km por carretera de la anterior ni de la siguiente de la
//     misma franja (así cada franja queda en una zona).
//   · optimizarFranja(): el orden de las visitas de una franja que hace la ruta
//     más corta (salida y vuelta al taller) y las horas nuevas. Prueba todos los
//     órdenes (hasta 8 visitas: 40.320). Entre dos rutas igual de cortas, la que
//     cambia menos horas.
// ============================================================================

export const ORIGEN = "origen";
/** Las horas que propone el optimizador van redondeadas a 5 minutos. */
export const REDONDEO_OPTIMIZADOR = 5;
export const MAX_VISITAS_OPTIMIZAR = 8;

export interface Franja {
  /** Día de la semana ISO: 1 = lunes … 7 = domingo. */
  dia: number;
  inicio: string; // "08:00"
  fin: string; // "10:00"
}

export interface VisitaDia {
  id: string;
  inicio: number;
  duracion: number;
}

export interface Ocupado {
  inicio: number;
  fin: number;
}

/** Minutos de viaje entre dos ids de punto («origen», el de una visita o «nueva»). */
export type Viaje = (desde: string, hasta: string) => number;
/** Km por carretera entre dos ids de punto (null si falta alguno). */
export type Km = (desde: string, hasta: string) => number | null;

// ─── Utilidades de horas y fechas ───────────────────────────────────────────
const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function aMinutos(hm: string): number {
  const m = HM.exec(hm.slice(0, 5));
  if (!m) throw new Error(`Hora no válida: ${hm}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function aHora(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export const esHora = (v: unknown): v is string => typeof v === "string" && HM.test(v);
export const esFecha = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** Día de la semana ISO (1 = lunes … 7 = domingo) de una fecha AAAA-MM-DD. */
export function diaSemana(fecha: string): number {
  const d = new Date(`${fecha}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Fecha y minuto del día en España de un instante (para «hoy» y los eventos del calendario). */
export function partesMadrid(instante: Date | string): { fecha: string; minutos: number } {
  const d = typeof instante === "string" ? new Date(instante) : instante;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  return { fecha: `${p.year}-${p.month}-${p.day}`, minutos: Number(p.hour) * 60 + Number(p.minute) };
}

/** Las fechas (de min a max días desde hoy) en las que hay alguna franja, sin las bloqueadas. */
export function fechasConFranja(hoy: string, franjas: Franja[], minDias: number, maxDias: number, bloqueadas: string[] = []): string[] {
  const dias = new Set(franjas.map((f) => f.dia));
  const fuera = new Set(bloqueadas);
  const fechas: string[] = [];
  for (let i = Math.max(0, minDias); i <= maxDias; i++) {
    const f = sumarDias(hoy, i);
    if (dias.has(diaSemana(f)) && !fuera.has(f)) fechas.push(f);
  }
  return fechas;
}

export const franjasDe = (fecha: string, franjas: Franja[]) => franjas.filter((f) => f.dia === diaSemana(fecha));

const solapa = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && a1 > b0;

// ─── Huecos libres ──────────────────────────────────────────────────────────
export interface EntradaHuecos {
  franja: Franja;
  /** Todas las visitas de ese día (también las que estén fuera de la franja). */
  visitas: VisitaDia[];
  /** Lo ocupado en el Google Calendar ese día (sin los eventos de las propias visitas). */
  ocupados: Ocupado[];
  duracion: number;
  /** Cada cuántos minutos se ofrece una hora (15 → 8:00, 8:15, 8:30…). */
  paso: number;
  /** Minutos de colchón entre visitas, además del viaje. */
  margen: number;
  viaje: Viaje;
  /** Id del punto de la visita nueva para `viaje`. */
  nueva?: string;
  /** No ofrecer horas anteriores a este minuto (hoy). */
  desde?: number;
  /** Km por carretera entre puntos y tope entre visitas seguidas de la franja (0 o sin `km`: sin tope). */
  km?: Km;
  kmMax?: number;
}

export function horasLibres(e: EntradaHuecos): number[] {
  const ini = aMinutos(e.franja.inicio);
  const fin = aMinutos(e.franja.fin);
  const nueva = e.nueva ?? "nueva";
  const visitas = [...e.visitas].sort((a, b) => a.inicio - b.inicio);
  const libres: number[] = [];
  for (let s = ini; s + e.duracion <= fin; s += Math.max(5, e.paso)) {
    if (e.desde !== undefined && s < e.desde) continue;
    const t = s + e.duracion;
    if (e.ocupados.some((o) => solapa(s, t, o.inicio, o.fin))) continue;
    if (visitas.some((v) => solapa(s, t, v.inicio, v.inicio + v.duracion))) continue;
    const previa = visitas.filter((v) => v.inicio <= s).at(-1);
    const siguiente = visitas.find((v) => v.inicio > s);
    if (previa && previa.inicio + previa.duracion + e.viaje(previa.id, nueva) + e.margen > s) continue;
    if (siguiente && t + e.viaje(nueva, siguiente.id) + e.margen > siguiente.inicio) continue;
    if (e.km && e.kmMax && e.kmMax > 0) {
      // Solo cuentan las vecinas de la misma franja: las de otra franja son otra ruta.
      const enFranja = (v: VisitaDia) => v.inicio >= ini && v.inicio + v.duracion <= fin;
      const lejos = (d: number | null) => d !== null && d > e.kmMax!;
      if (previa && enFranja(previa) && lejos(e.km(previa.id, nueva))) continue;
      if (siguiente && enFranja(siguiente) && lejos(e.km(nueva, siguiente.id))) continue;
    }
    libres.push(s);
  }
  return libres;
}

/** ¿Sigue libre esa hora? (al reservar se vuelve a comprobar con lo último de la base). */
export const horaLibre = (e: EntradaHuecos, inicio: number) => horasLibres(e).includes(inicio);

// ─── Orden óptimo de una franja ─────────────────────────────────────────────
export interface EntradaOptimizar {
  franja: Franja;
  /** Las visitas que caben enteras en la franja (las de fuera van en `ocupados`). */
  visitas: VisitaDia[];
  ocupados: Ocupado[];
  margen: number;
  viaje: Viaje;
  redondeo?: number;
}

export interface Optimizacion {
  orden: string[];
  /** Hora nueva de cada visita (minutos). */
  horas: Record<string, number>;
  /** Minutos de coche con el orden actual y con el nuevo (ida desde el taller y vuelta). */
  viajeActual: number;
  viajeNuevo: number;
  /** Visitas cuya hora cambia. */
  cambios: string[];
}

export function costeRuta(orden: string[], viaje: Viaje): number {
  if (!orden.length) return 0;
  let total = viaje(ORIGEN, orden[0]) + viaje(orden.at(-1)!, ORIGEN);
  for (let i = 1; i < orden.length; i++) total += viaje(orden[i - 1], orden[i]);
  return total;
}

function* permutaciones<T>(xs: T[]): Generator<T[]> {
  if (xs.length <= 1) {
    yield xs.slice();
    return;
  }
  for (let i = 0; i < xs.length; i++) {
    const resto = xs.slice(0, i).concat(xs.slice(i + 1));
    for (const p of permutaciones(resto)) yield [xs[i], ...p];
  }
}

const redondearArriba = (m: number, r: number) => Math.ceil(m / r) * r;

/**
 * Horas para un orden dado. `perezoso`: cada visita conserva su hora actual si llega a tiempo (menos cambios);
 * si no, la más temprana posible. Devuelve null si no cabe en la franja.
 */
function programar(orden: VisitaDia[], e: EntradaOptimizar, perezoso: boolean): Record<string, number> | null {
  const ini = aMinutos(e.franja.inicio);
  const fin = aMinutos(e.franja.fin);
  const r = e.redondeo ?? REDONDEO_OPTIMIZADOR;
  const horas: Record<string, number> = {};
  let t = ini;
  for (let i = 0; i < orden.length; i++) {
    const v = orden[i];
    let s = redondearArriba(t, r);
    for (let vueltas = 0; vueltas < 50; vueltas++) {
      const choque = e.ocupados.find((o) => solapa(s, s + v.duracion, o.inicio, o.fin));
      if (!choque) break;
      s = redondearArriba(choque.fin, r);
    }
    if (perezoso && v.inicio > s && !e.ocupados.some((o) => solapa(v.inicio, v.inicio + v.duracion, o.inicio, o.fin))) s = v.inicio;
    if (s + v.duracion > fin) return null;
    horas[v.id] = s;
    t = s + v.duracion + (i + 1 < orden.length ? e.viaje(v.id, orden[i + 1].id) + e.margen : 0);
  }
  return horas;
}

export function optimizarFranja(e: EntradaOptimizar): Optimizacion | null {
  if (e.visitas.length < 2 || e.visitas.length > MAX_VISITAS_OPTIMIZAR) return null;
  const actual = [...e.visitas].sort((a, b) => a.inicio - b.inicio);
  const viajeActual = costeRuta(actual.map((v) => v.id), e.viaje);
  let mejor: Optimizacion | null = null;
  for (const orden of permutaciones(actual)) {
    const ids = orden.map((v) => v.id);
    const coste = costeRuta(ids, e.viaje);
    if (mejor && coste > mejor.viajeNuevo) continue;
    let elegido: { horas: Record<string, number>; cambios: string[] } | null = null;
    for (const perezoso of [true, false]) {
      // El perezoso puede no caber (deja huecos); entonces se prueba el compacto.
      const horas = programar(orden, e, perezoso);
      if (!horas) continue;
      const cambios = orden.filter((v) => horas[v.id] !== v.inicio).map((v) => v.id);
      if (!elegido || cambios.length < elegido.cambios.length) elegido = { horas, cambios };
    }
    if (!elegido) continue;
    if (!mejor || coste < mejor.viajeNuevo || (coste === mejor.viajeNuevo && elegido.cambios.length < mejor.cambios.length)) {
      mejor = { orden: ids, horas: elegido.horas, viajeActual, viajeNuevo: coste, cambios: elegido.cambios };
    }
  }
  return mejor;
}

/** ¿Merece la pena proponer el cambio? (ahorra al menos `ahorroMinimo` minutos de coche y cambia alguna hora). */
export const mereceLaPena = (o: Optimizacion | null, ahorroMinimo: number): o is Optimizacion =>
  Boolean(o && o.cambios.length && o.viajeActual - o.viajeNuevo >= Math.max(1, ahorroMinimo));
