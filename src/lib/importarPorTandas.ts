// ---------------------------------------------------------------------------
//  Importaciones grandes (Factusol, ContaSOL): envío por tandas que se ajustan
//  solas
// ---------------------------------------------------------------------------
//  La base de datos corta cualquier petición que tarde demasiado, y lo que
//  tarda un bloque depende de lo cargado que esté el servidor en ese momento:
//  un tamaño fijo que un día va bien otro día se pasa. Aquí cada tanda se mide
//  y la siguiente se hace más grande o más pequeña para rondar unos pocos
//  segundos; si una se corta por tiempo o por la conexión, se parte por la
//  mitad y se repite sola. Repetir no duplica nada: las dos importaciones
//  actualizan lo que ya llegó.
// ---------------------------------------------------------------------------

/** Lo que devuelve la base o la red cuando una petición falla. */
export interface ErrorDeBase { message?: string; code?: string; status?: number }

/** Error de un envío que sabe si merece la pena repetirlo. */
export class ErrorDeEnvio extends Error {
  readonly reintentable: boolean;
  constructor(mensaje: string, reintentable: boolean) {
    super(mensaje);
    this.name = "ErrorDeEnvio";
    this.reintentable = reintentable;
  }
}

/** Cortes por tiempo, bloqueos, base saturada o conexión caída: pasan solos. */
const CODIGOS_PASAJEROS = new Set(["57014", "40001", "40P01", "55P03", "53300", "57P03", "PGRST000", "PGRST001", "PGRST002", "PGRST003"]);
const ESTADOS_PASAJEROS = new Set([408, 429, 502, 503, 504, 520, 521, 522, 523, 524]);

/** ¿Es un fallo pasajero (tiempo agotado, servidor saturado, conexión) y no uno de permisos o de datos? */
export function esFalloPasajero(e: ErrorDeBase | null | undefined): boolean {
  if (!e) return false;
  if (e.code && (CODIGOS_PASAJEROS.has(e.code) || e.code.startsWith("08"))) return true;
  if (e.status && ESTADOS_PASAJEROS.has(e.status)) return true;
  return /statement timeout|failed to fetch|networkerror|network request failed|load failed|fetch failed|timed? ?out|connection (?:reset|closed|terminated)/i.test(e.message ?? "");
}

/** Frase para el usuario de un fallo pasajero; para el resto, la que ya daba el módulo. */
export function mensajeErrorImportacion(e: ErrorDeBase, otro: string): string {
  if (!esFalloPasajero(e)) return otro;
  if (e.code === "57014" || /statement timeout/i.test(e.message ?? "")) return "El servidor ha tardado demasiado en guardar un bloque.";
  return "No se ha podido hablar con el servidor (conexión o servidor saturado).";
}

/** Convierte el error de una petición en uno que el envío por tandas sabe tratar. */
export function errorDeEnvio(e: ErrorDeBase, mensaje: string): ErrorDeEnvio {
  return new ErrorDeEnvio(mensaje, esFalloPasajero(e));
}

/** Una lista de cosas del mismo tipo que se manda en tandas, en orden. */
export interface Cola<T = unknown> {
  etiqueta: string;
  elementos: T[];
  /** Lo que «pesa» cada elemento (un documento con sus líneas pesa más que una ficha). Por defecto, 1. */
  peso?: (x: T) => number;
  /** Peso de la primera tanda y el máximo al que puede crecer. */
  inicial: number;
  maximo: number;
  /** Lo que se manda con un trozo de la lista. */
  carga: (trozo: T[]) => Record<string, unknown>;
  /** Datos que van una sola vez, con la primera tanda (o solos, si la lista está vacía). */
  cabecera?: Record<string, unknown>;
}

/** Ayuda para escribir una cola sin perder el tipo de sus elementos. */
export const cola = <T,>(c: Cola<T>): Cola => c as unknown as Cola;

export interface Avance {
  etiqueta: string;
  /** Peso enviado y peso total de toda la importación. */
  hecho: number;
  total: number;
  /** Aviso mientras se repite una tanda que ha fallado. */
  aviso?: string;
}

export interface OpcionesDeEnvio<R> {
  enviar: (carga: Record<string, unknown>) => Promise<R>;
  alRecibir: (respuesta: R) => void;
  alAvanzar: (a: Avance) => void;
  /** Devuelve `true` cuando el usuario ha pedido parar. */
  parar?: () => boolean;
  /** Lo que debería tardar una tanda, en milisegundos. */
  objetivoMs?: number;
  /** Veces que se repite un solo elemento que no entra antes de rendirse. */
  intentos?: number;
  // Para las pruebas: reloj y espera.
  ahora?: () => number;
  esperar?: (ms: number) => Promise<void>;
}

export const MENSAJE_PARADA = "Importación parada. Puedes repetirla cuando quieras: sigue sin duplicar nada.";
export const OBJETIVO_MS = 2500;

const pesoDe = (c: Cola, x: unknown): number => Math.max(1, c.peso ? c.peso(x) : 1);

/** Peso total de la importación (cada cabecera cuenta 1). */
export function pesoTotal(colas: Cola[]): number {
  return colas.reduce<number>((t, c) => t + (c.cabecera ? 1 : 0) + c.elementos.reduce<number>((s, x) => s + pesoDe(c, x), 0), 0);
}

/**
 * Manda las colas una detrás de otra, en tandas. Cada tanda se mide: si va sobrada, la siguiente crece; si tarda más
 * de la cuenta, encoge; y si falla por tiempo o por la conexión, se parte por la mitad y se repite sola.
 */
export async function enviarPorTandas<R>(colas: Cola[], o: OpcionesDeEnvio<R>): Promise<void> {
  const objetivo = o.objetivoMs ?? OBJETIVO_MS;
  const intentos = o.intentos ?? 4;
  const ahora = o.ahora ?? (() => Date.now());
  const esperar = o.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const total = pesoTotal(colas);
  let hecho = 0;

  for (const c of colas) {
    let tam = Math.max(1, Math.min(c.inicial, c.maximo));
    let i = 0;
    let cabecera = c.cabecera;
    let fallosSeguidos = 0;
    let aviso: string | undefined;
    while (i < c.elementos.length || cabecera) {
      if (o.parar?.()) throw new Error(MENSAJE_PARADA);
      // La tanda: elementos seguidos hasta llenar el peso (uno, como mínimo).
      let fin = i;
      let peso = 0;
      while (fin < c.elementos.length && (fin === i || peso + pesoDe(c, c.elementos[fin]) <= tam)) peso += pesoDe(c, c.elementos[fin++]);
      const trozo = c.elementos.slice(i, fin);
      o.alAvanzar({ etiqueta: c.etiqueta, hecho, total, aviso });
      const t0 = ahora();
      let respuesta: R;
      try {
        respuesta = await o.enviar({ ...(cabecera ?? {}), ...c.carga(trozo) });
      } catch (e) {
        if (!(e instanceof ErrorDeEnvio) || !e.reintentable) throw e;
        fallosSeguidos++;
        if (trozo.length > 1) {
          tam = Math.max(1, Math.floor(peso / 2));
          aviso = "El servidor va lento: se repite con bloques más pequeños.";
        } else if (fallosSeguidos > intentos) {
          throw new Error(`${e.message} Se ha repetido ${intentos} veces sin conseguirlo. Lo anterior está guardado: vuelve a pulsar «Importar» dentro de un rato y sigue por donde iba.`);
        } else {
          aviso = "El servidor no responde a tiempo: se vuelve a intentar.";
        }
        o.alAvanzar({ etiqueta: c.etiqueta, hecho, total, aviso });
        await esperar(Math.min(1000 * fallosSeguidos, 5000));
        continue;
      }
      const tardo = ahora() - t0;
      o.alRecibir(respuesta);
      hecho += peso + (cabecera ? 1 : 0);
      cabecera = undefined;
      i = fin;
      fallosSeguidos = 0;
      aviso = undefined;
      if (tardo > objetivo) tam = Math.max(1, Math.floor((peso * objetivo) / tardo));
      else if (tardo < objetivo / 2) tam = Math.min(c.maximo, Math.ceil(Math.max(tam, peso) * 1.5));
    }
  }
  o.alAvanzar({ etiqueta: colas[colas.length - 1]?.etiqueta ?? "", hecho: total, total });
}
