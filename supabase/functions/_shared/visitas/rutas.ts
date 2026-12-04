// ============================================================================
//  Visitas técnicas · direcciones y tiempos de coche (sin Deno: fetch inyectable)
// ----------------------------------------------------------------------------
//  Sin coste por defecto:
//   · Con ORS_API_KEY (OpenRouteService, plan gratuito: 2.000 matrices y 1.000
//     búsquedas al día), direcciones y tiempos van por ORS.
//   · Sin clave: direcciones con Nominatim (OpenStreetMap) y tiempos con el
//     servidor público de OSRM. Son gratis pero sin garantía: para un uso
//     así (unas pocas reservas al día) basta.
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
  fuente: "ors" | "nominatim";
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

/** Texto de búsqueda: «calle, población, Alicante, España» (sin repetir la población). */
export function textoBusqueda(direccion: string, poblacion: string): string {
  const d = direccion.trim();
  const p = poblacion.trim();
  const partes = [d];
  if (p && !d.toLowerCase().includes(p.toLowerCase())) partes.push(p);
  partes.push("España");
  return partes.join(", ");
}

export async function geocodificar(direccion: string, poblacion: string, deps: DepsRutas = {}): Promise<Lugar | null> {
  const q = textoBusqueda(direccion, poblacion);
  if (deps.orsKey) {
    try {
      const u = new URL("https://api.openrouteservice.org/geocode/search");
      u.searchParams.set("text", q);
      u.searchParams.set("boundary.country", "ES");
      u.searchParams.set("focus.point.lat", String(CENTRO_ZONA.lat));
      u.searchParams.set("focus.point.lon", String(CENTRO_ZONA.lng));
      u.searchParams.set("size", "1");
      const j = (await pedir(u.toString(), deps, { headers: { Authorization: deps.orsKey } })) as {
        features?: Array<{ geometry?: { coordinates?: [number, number] }; properties?: { label?: string } }>;
      };
      const f = j.features?.[0];
      const c = f?.geometry?.coordinates;
      if (c && esPunto({ lat: c[1], lng: c[0] })) return { lat: c[1], lng: c[0], etiqueta: f?.properties?.label ?? q, fuente: "ors" };
    } catch (e) {
      console.warn("[visitas] geocodificar ORS:", (e as Error).message);
    }
  }
  try {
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
    if (p && esPunto(p)) return { ...p, etiqueta: r?.display_name ?? q, fuente: "nominatim" };
  } catch (e) {
    console.warn("[visitas] geocodificar Nominatim:", (e as Error).message);
  }
  return null;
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
