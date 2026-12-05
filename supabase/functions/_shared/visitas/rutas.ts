// ============================================================================
//  Visitas técnicas · direcciones y tiempos de coche (sin Deno: fetch inyectable)
// ----------------------------------------------------------------------------
//  Sin coste por defecto:
//   · Con ORS_API_KEY (OpenRouteService, plan gratuito: 2.000 matrices y 1.000
//     búsquedas al día), direcciones y tiempos van por ORS.
//   · Sin clave: direcciones con CartoCiudad (IGN, el callejero oficial de
//     España), Photon y Nominatim (OpenStreetMap), en ese orden; tiempos con
//     el servidor público de OSRM. Son gratis pero sin garantía: para un uso
//     así (unas pocas reservas al día) basta. Nominatim bloquea a menudo las
//     IPs de la nube (HTTP 403), por eso va el último; Photon, también a
//     menudo. CartoCiudad es el que responde desde Supabase.
//   · Si no se encuentra la calle, el centro de la población (aproximado):
//     la reserva no se bloquea por una calle mal escrita.
//   · Si todo falla, una estimación por distancia en línea recta (×1,3 por
//     carretera, a 50 km/h, + 5 min de aparcar). La reserva nunca se queda
//     sin poder calcular.
//  Nada de esto manda datos del cliente salvo la dirección a geocodificar.
// ============================================================================

export interface Punto {
  lat: number;
  lng: number;
}

export interface Lugar extends Punto {
  etiqueta: string;
  fuente: "ors" | "cartociudad" | "photon" | "nominatim" | "poblacion";
}

export type FuenteMatriz = "ors" | "osrm" | "estimacion";

export interface DepsRutas {
  fetch?: typeof fetch;
  orsKey?: string | null;
  /** User-Agent para Nominatim (su política lo pide). */
  agente?: string;
  tiempoMaximoMs?: number;
}

/** Comarca: para dar prioridad a resultados cercanos al taller (Crevillente). */
export const CENTRO_ZONA: Punto = { lat: 38.2497, lng: -0.8094 };
const VIEWBOX = "-1.30,38.75,-0.20,37.80"; // oeste, norte, este, sur (provincia de Alicante y alrededores)
const CAJA = { oeste: -1.3, norte: 38.75, este: -0.2, sur: 37.8 };
const enZona = (p: Punto) => p.lng >= CAJA.oeste && p.lng <= CAJA.este && p.lat >= CAJA.sur && p.lat <= CAJA.norte;

export const esPunto = (p: unknown): p is Punto =>
  Boolean(p) && typeof (p as Punto).lat === "number" && typeof (p as Punto).lng === "number" &&
  Math.abs((p as Punto).lat) <= 90 && Math.abs((p as Punto).lng) <= 180;

async function pedir(url: string, deps: DepsRutas, init: RequestInit = {}): Promise<unknown> {
  const f = deps.fetch ?? fetch;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), deps.tiempoMaximoMs ?? 8000);
  try {
    const r = await f(url, { ...init, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

/** Texto de búsqueda: «calle, población, España» (sin repetir la población). */
export function textoBusqueda(direccion: string, poblacion: string): string {
  const d = direccion.trim();
  const p = sinParentesis(poblacion);
  const partes = [d];
  if (p && !d.toLowerCase().includes(p.toLowerCase())) partes.push(p);
  partes.push("España");
  return partes.join(", ");
}

/** «El Realengo (Crevillente)» → «El Realengo, Crevillente» (los buscadores no entienden los paréntesis). */
export const sinParentesis = (t: string) => t.trim().replace(/\s*\((.+)\)\s*$/, ", $1");

const normal = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9/ ]+/g, " ").replace(/\s+/g, " ").trim();

/** Nombres que valen para la población: «El Realengo (Crevillente)» → ["el realengo", "crevillente"]. */
export function nombresPoblacion(poblacion: string): string[] {
  const m = poblacion.match(/^(.*?)\s*\((.+)\)\s*$/);
  const partes = m ? [m[1], m[2]] : [poblacion];
  return partes.map(normal).filter((x) => x.length >= 2);
}

/**
 * ¿El municipio del resultado es la población que escribió el cliente? Admite los nombres dobles y en valenciano
 * («Elx/Elche», «Crevillent» por «Crevillente», «Alacant/Alicante»): basta con que empiecen igual (5 letras).
 */
export function mismaPoblacion(pedida: string[], encontrada: Array<string | null | undefined>): boolean {
  const opciones = encontrada.filter(Boolean).flatMap((x) => normal(x!).split("/").map((y) => y.trim())).filter(Boolean);
  return pedida.some((p) =>
    opciones.some((o) => {
      const n = Math.min(5, p.length, o.length);
      return o === p || (n >= 3 && o.slice(0, n) === p.slice(0, n) && (o.startsWith(p) || p.startsWith(o) || n === 5));
    }),
  );
}

type CandidatoCC = { lat?: number; lng?: number; muni?: string; poblacion?: string; address?: string; tip_via?: string; portalNumber?: number; type?: string };

const capitalizar = (t: string) => t.toLowerCase().replace(/(^|[\s/(-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

async function cartociudad(direccion: string, poblacion: string, deps: DepsRutas): Promise<Lugar | null> {
  const u = new URL("https://www.cartociudad.es/geocoder/api/geocoder/candidates");
  u.searchParams.set("q", `${direccion.trim()}, ${sinParentesis(poblacion)}`);
  u.searchParams.set("limit", "15");
  const j = (await pedir(u.toString(), deps)) as CandidatoCC[];
  const pedida = nombresPoblacion(poblacion);
  for (const c of Array.isArray(j) ? j : []) {
    const p = { lat: Number(c.lat), lng: Number(c.lng) };
    if (!esPunto(p) || (p.lat === 0 && p.lng === 0) || !enZona(p)) continue;
    if (!mismaPoblacion(pedida, [c.muni, c.poblacion])) continue;
    return { ...p, etiqueta: capitalizar(`${c.address ?? direccion}`), fuente: "cartociudad" };
  }
  return null;
}

/** Centro de una población o pedanía con CartoCiudad: busca el lugar y pide sus coordenadas. */
async function centroCartociudad(poblacion: string, deps: DepsRutas): Promise<Lugar | null> {
  const base = "https://www.cartociudad.es/geocoder/api/geocoder/";
  const pedida = nombresPoblacion(poblacion);
  const u = new URL(base + "candidates");
  u.searchParams.set("q", sinParentesis(poblacion));
  u.searchParams.set("limit", "10");
  const j = (await pedir(u.toString(), deps)) as Array<CandidatoCC & { id?: string }>;
  const lugares = (Array.isArray(j) ? j : []).filter((c) =>
    c.id && (c.type === "poblacion" || c.type === "Municipio") &&
    mismaPoblacion(pedida, [c.muni, (c.address ?? "").split(",")[0]]));
  for (const c of lugares.slice(0, 4)) {
    const f = new URL(base + "find");
    f.searchParams.set("id", c.id!);
    f.searchParams.set("type", c.type!);
    const r = (await pedir(f.toString(), deps)) as CandidatoCC | null;
    const p = { lat: Number(r?.lat), lng: Number(r?.lng) };
    if (esPunto(p) && enZona(p)) return { ...p, etiqueta: `${capitalizar(poblacion.trim())} (aproximado)`, fuente: "poblacion" };
  }
  return null;
}

type RasgoPhoton = { geometry?: { coordinates?: [number, number] }; properties?: Record<string, string | undefined> };

async function photon(q: string, deps: DepsRutas, valido: (p: Record<string, string | undefined>) => boolean, soloLugares = false): Promise<Lugar | null> {
  const u = new URL("https://photon.komoot.io/api/");
  u.searchParams.set("q", q);
  if (soloLugares) u.searchParams.set("osm_tag", "place");
  u.searchParams.set("limit", "10");
  u.searchParams.set("lat", String(CENTRO_ZONA.lat));
  u.searchParams.set("lon", String(CENTRO_ZONA.lng));
  u.searchParams.set("bbox", `${CAJA.oeste},${CAJA.sur},${CAJA.este},${CAJA.norte}`);
  const j = (await pedir(u.toString(), deps, { headers: { "User-Agent": deps.agente ?? "cristaleriabv-visitas/1.0" } })) as { features?: RasgoPhoton[] };
  for (const f of j.features ?? []) {
    const c = f.geometry?.coordinates;
    const pr = f.properties ?? {};
    if (!c) continue;
    const p = { lat: c[1], lng: c[0] };
    if (!esPunto(p) || !enZona(p) || !valido(pr)) continue;
    const etiqueta = [[pr.street ?? pr.name, pr.housenumber].filter(Boolean).join(" "), pr.city ?? pr.name].filter(Boolean).join(", ");
    return { ...p, etiqueta: etiqueta || q, fuente: "photon" };
  }
  return null;
}

async function nominatim(q: string, deps: DepsRutas): Promise<Lugar | null> {
  const u = new URL("https://nominatim.openstreetmap.org/search");
  u.searchParams.set("format", "jsonv2");
  u.searchParams.set("countrycodes", "es");
  u.searchParams.set("limit", "1");
  u.searchParams.set("viewbox", VIEWBOX);
  u.searchParams.set("q", q);
  const j = (await pedir(u.toString(), deps, {
    headers: { "User-Agent": deps.agente ?? "cristaleriabv-visitas/1.0", "Accept-Language": "es" },
  })) as Array<{ lat?: string; lon?: string; display_name?: string }>;
  const r = j?.[0];
  const p = r ? { lat: Number(r.lat), lng: Number(r.lon) } : null;
  return p && esPunto(p) ? { ...p, etiqueta: r?.display_name ?? q, fuente: "nominatim" } : null;
}

async function intentar<T>(nombre: string, f: () => Promise<T | null>): Promise<T | null> {
  try {
    return await f();
  } catch (e) {
    console.warn(`[visitas] geocodificar ${nombre}:`, (e as Error).message);
    return null;
  }
}

export async function geocodificar(direccion: string, poblacion: string, deps: DepsRutas = {}): Promise<Lugar | null> {
  const q = textoBusqueda(direccion, poblacion);
  const pedida = nombresPoblacion(poblacion);
  if (deps.orsKey) {
    const r = await intentar("ORS", async () => {
      const u = new URL("https://api.openrouteservice.org/geocode/search");
      u.searchParams.set("text", q);
      u.searchParams.set("boundary.country", "ES");
      u.searchParams.set("focus.point.lat", String(CENTRO_ZONA.lat));
      u.searchParams.set("focus.point.lon", String(CENTRO_ZONA.lng));
      u.searchParams.set("size", "1");
      const j = (await pedir(u.toString(), deps, { headers: { Authorization: deps.orsKey! } })) as {
        features?: Array<{ geometry?: { coordinates?: [number, number] }; properties?: { label?: string } }>;
      };
      const f = j.features?.[0];
      const c = f?.geometry?.coordinates;
      return c && esPunto({ lat: c[1], lng: c[0] }) ? { lat: c[1], lng: c[0], etiqueta: f?.properties?.label ?? q, fuente: "ors" as const } : null;
    });
    if (r) return r;
  }
  return (
    (await intentar("CartoCiudad", () => cartociudad(direccion, poblacion, deps))) ??
    (await intentar("Photon", () => photon(q, deps, (p) => Boolean(p.street ?? p.name) && mismaPoblacion(pedida, [p.city, p.district, p.locality, p.county])))) ??
    (await intentar("Nominatim", () => nominatim(q, deps))) ??
    // Última opción: el centro de la población, para no bloquear la reserva por la calle.
    (await intentar("CartoCiudad (población)", () => centroCartociudad(poblacion, deps))) ??
    (await intentar<Lugar>("Photon (población)", async () => {
      // Solo pueblos, barrios y pedanías («Crevillente» encuentra «Crevillent»; con «, España» salían canales y carreteras).
      const r = await photon(sinParentesis(poblacion), deps, (p) =>
        ["city", "town", "village", "district", "locality", "suburb", "hamlet"].includes(p.type ?? "") && mismaPoblacion(pedida, [p.name, p.city]), true);
      return r ? { ...r, etiqueta: `${capitalizar(poblacion.trim())} (aproximado)`, fuente: "poblacion" as const } : null;
    }))
  );
}

/** Dirección de un punto (para «Usar mi ubicación»): calle y número, y población. */
export async function direccionDe(p: Punto, deps: DepsRutas = {}): Promise<{ direccion: string; poblacion: string } | null> {
  if (!esPunto(p) || !enZona(p)) return null;
  type Direccion = { direccion: string; poblacion: string };
  const cc = await intentar<Direccion>("CartoCiudad inversa", async () => {
    const u = new URL("https://www.cartociudad.es/geocoder/api/geocoder/reverseGeocode");
    u.searchParams.set("lat", String(p.lat));
    u.searchParams.set("lon", String(p.lng));
    const c = (await pedir(u.toString(), deps)) as CandidatoCC | null;
    if (!c?.address) return null;
    const calle = capitalizar([c.tip_via, c.address].filter(Boolean).join(" "));
    const poblacion = capitalizar((c.muni ?? c.poblacion ?? "").split("/").at(-1)!.trim());
    return poblacion ? { direccion: [calle, c.portalNumber].filter((x) => x !== undefined && x !== null && x !== 0).join(" "), poblacion } : null;
  });
  if (cc) return cc;
  const ph = await intentar<Direccion>("Photon inversa", async () => {
    const u = new URL("https://photon.komoot.io/reverse");
    u.searchParams.set("lat", String(p.lat));
    u.searchParams.set("lon", String(p.lng));
    const j = (await pedir(u.toString(), deps, { headers: { "User-Agent": deps.agente ?? "cristaleriabv-visitas/1.0" } })) as { features?: RasgoPhoton[] };
    const pr = j.features?.[0]?.properties;
    const calle = pr?.street ?? (pr?.type === "street" ? pr?.name : undefined);
    if (!pr || !calle || !pr.city) return null;
    return { direccion: [calle, pr.housenumber].filter(Boolean).join(" "), poblacion: pr.city };
  });
  return ph;
}

/** Distancia en línea recta (km). */
export function kmEntre(a: Punto, b: Punto): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Estimación sin mapas: ×1,3 por carretera, 50 km/h y 5 min de aparcar (0 si es el mismo sitio). */
export function minutosEstimados(a: Punto, b: Punto): number {
  const km = kmEntre(a, b);
  if (km < 0.05) return 0;
  return Math.round(5 + ((km * 1.3) / 50) * 60);
}

/** Km por carretera estimados sin mapas (línea recta ×1,3). */
export const kmEstimados = (a: Punto, b: Punto) => Math.round(kmEntre(a, b) * 1.3 * 10) / 10;

export interface MatrizRutas {
  /** Minutos de coche (fila = desde, columna = hasta). */
  minutos: number[][];
  /** Km por carretera (con un decimal). Si el servicio no da distancias, la estimación. */
  km: number[][];
  fuente: FuenteMatriz;
}

/** Matriz de minutos y km de coche entre todos los puntos (fila = desde, columna = hasta). */
export async function matrizRutas(puntos: Punto[], deps: DepsRutas = {}): Promise<MatrizRutas> {
  const kmEst = () => puntos.map((a) => puntos.map((b) => kmEstimados(a, b)));
  const estimada = () => puntos.map((a) => puntos.map((b) => minutosEstimados(a, b)));
  if (puntos.length < 2) return { minutos: estimada(), km: kmEst(), fuente: "estimacion" };
  const valida = (m: unknown): m is (number | null)[][] =>
    Array.isArray(m) && m.length === puntos.length &&
    m.every((f) => Array.isArray(f) && f.length === puntos.length && f.every((x) => x === null || (typeof x === "number" && x >= 0)));
  // Un hueco sin ruta (null) se rellena con la estimación.
  const aMinutos = (seg: (number | null)[][]) =>
    seg.map((f, i) => f.map((x, j) => (x === null ? minutosEstimados(puntos[i], puntos[j]) : Math.round(x / 60))));
  const aKm = (m: unknown) =>
    valida(m) ? m.map((f, i) => f.map((x, j) => (x === null ? kmEstimados(puntos[i], puntos[j]) : Math.round(x / 100) / 10))) : kmEst();

  if (deps.orsKey) {
    try {
      const j = (await pedir("https://api.openrouteservice.org/v2/matrix/driving-car", deps, {
        method: "POST",
        headers: { Authorization: deps.orsKey, "Content-Type": "application/json" },
        body: JSON.stringify({ locations: puntos.map((p) => [p.lng, p.lat]), metrics: ["duration", "distance"] }),
      })) as { durations?: unknown; distances?: unknown };
      if (valida(j.durations)) return { minutos: aMinutos(j.durations), km: aKm(j.distances), fuente: "ors" };
    } catch (e) {
      console.warn("[visitas] matriz ORS:", (e as Error).message);
    }
  }
  try {
    const coords = puntos.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
    const j = (await pedir(`https://router.project-osrm.org/table/v1/driving/${coords}?annotations=duration,distance`, deps, {
      headers: { "User-Agent": deps.agente ?? "cristaleriabv-visitas/1.0" },
    })) as { code?: string; durations?: unknown; distances?: unknown };
    if (j.code === "Ok" && valida(j.durations)) return { minutos: aMinutos(j.durations), km: aKm(j.distances), fuente: "osrm" };
  } catch (e) {
    console.warn("[visitas] matriz OSRM:", (e as Error).message);
  }
  return { minutos: estimada(), km: kmEst(), fuente: "estimacion" };
}

/** Matriz de minutos de coche entre todos los puntos (fila = desde, columna = hasta). */
export async function matrizMinutos(puntos: Punto[], deps: DepsRutas = {}): Promise<{ minutos: number[][]; fuente: FuenteMatriz }> {
  const { minutos, fuente } = await matrizRutas(puntos, deps);
  return { minutos, fuente };
}

/**
 * Trazado por carretera de una ruta (para dibujarla en el mapa del panel), con el servidor público de OSRM.
 * Devuelve [lat, lng] o null si no responde (el panel dibuja entonces líneas rectas).
 */
export async function trazadoRuta(puntos: Punto[], deps: DepsRutas = {}): Promise<Array<[number, number]> | null> {
  if (puntos.length < 2) return null;
  try {
    const coords = puntos.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
    const j = (await pedir(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=simplified&geometries=geojson`, deps, {
      headers: { "User-Agent": deps.agente ?? "cristaleriabv-visitas/1.0" },
    })) as { code?: string; routes?: Array<{ geometry?: { coordinates?: unknown } }> };
    const c = j.code === "Ok" ? j.routes?.[0]?.geometry?.coordinates : null;
    if (!Array.isArray(c) || c.length < 2) return null;
    const out: Array<[number, number]> = [];
    for (const x of c) {
      if (!Array.isArray(x) || typeof x[0] !== "number" || typeof x[1] !== "number") return null;
      out.push([Math.round(x[1] * 1e5) / 1e5, Math.round(x[0] * 1e5) / 1e5]);
    }
    return out;
  } catch (e) {
    console.warn("[visitas] trazado OSRM:", (e as Error).message);
    return null;
  }
}

/**
 * Función `viaje(a, b)` a partir de puntos con id. Un id sin punto (visita sin coordenadas) cuenta como
 * `sinPunto` minutos (20 por defecto) con cualquiera.
 */
export async function crearViaje(
  puntos: Record<string, Punto | null | undefined>,
  deps: DepsRutas = {},
  sinPunto = 20,
): Promise<{ viaje: (a: string, b: string) => number; km: (a: string, b: string) => number | null; fuente: FuenteMatriz }> {
  const ids = Object.keys(puntos).filter((k) => esPunto(puntos[k]));
  const { minutos, km, fuente } = await matrizRutas(ids.map((k) => puntos[k] as Punto), deps);
  const indice = new Map(ids.map((k, i) => [k, i]));
  return {
    fuente,
    viaje(a, b) {
      if (a === b) return 0;
      const i = indice.get(a);
      const j = indice.get(b);
      return i === undefined || j === undefined ? sinPunto : minutos[i][j];
    },
    /** Km por carretera; null si alguno de los dos no tiene coordenadas. */
    km(a, b) {
      if (a === b) return 0;
      const i = indice.get(a);
      const j = indice.get(b);
      return i === undefined || j === undefined ? null : km[i][j];
    },
  };
}
