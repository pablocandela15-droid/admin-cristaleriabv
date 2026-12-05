import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { CalendarX2, Home, MapPinOff } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { fechaCorta, hm, textoKm, textoMinutos, type RutasVisitas, type Visita } from "@/hooks/useVisitas";
import { colorDia, tramoDeLlegada } from "./calendario";

/**
 * Mapa de la semana: cada visita como un número del color de su día (1, 2, 3… en orden de hora), el taller y la ruta
 * de cada día (por carretera si OSRM responde; si no, en línea recta). Al lado (debajo en el móvil), la ruta de cada
 * día con los km y minutos de cada tramo. Pulsar una visita (en el mapa o en la lista) abre su ficha.
 * Fondo: el estilo «Liberty» de OpenFreeMap (mapa vectorial moderno, gratis, sin clave ni cuenta), dibujado con
 * MapLibre dentro de Leaflet y cargado solo al abrir el mapa. Si el navegador no tiene WebGL o OpenFreeMap no
 * responde, usa el callejero de Esri (también sin clave).
 */
const ESTILO = "https://tiles.openfreemap.org/styles/liberty";
const ATRIBUCION =
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org" target="_blank" rel="noreferrer">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
const RESERVA = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}";
const ATRIBUCION_RESERVA = 'Mapa &copy; <a href="https://www.esri.com" target="_blank" rel="noreferrer">Esri</a>';

function hayWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Pone el fondo del mapa: el vectorial si se puede y, si no, el de reserva. */
function ponerFondo(m: L.Map, vivo: () => boolean) {
  let reservaPuesta = false;
  const reserva = () => {
    if (reservaPuesta || !vivo()) return;
    reservaPuesta = true;
    L.tileLayer(RESERVA, { maxZoom: 19, attribution: ATRIBUCION_RESERVA }).addTo(m);
  };
  if (!hayWebGL()) return reserva();
  Promise.all([import("maplibre-gl"), import("maplibre-gl/dist/maplibre-gl.css")])
    .then(() => import("@maplibre/maplibre-gl-leaflet"))
    .then(() => {
      if (!vivo()) return;
      const gl = L.maplibreGL({ style: ESTILO, attributionControl: false });
      gl.addTo(m);
      m.attributionControl.addAttribution(ATRIBUCION);
      const mapaGL = gl.getMaplibreMap();
      let cargado = false;
      mapaGL.once("load", () => { cargado = true; });
      // Si el estilo no llega (OpenFreeMap caído o bloqueado), se cambia al de reserva.
      mapaGL.on("error", () => {
        if (cargado || !vivo()) return;
        m.removeLayer(gl);
        m.attributionControl.removeAttribution(ATRIBUCION);
        reserva();
      });
    })
    .catch(reserva);
}

export function MapaVisitas({
  dias, porDia, rutas, cargando, errorRutas, onAbrir,
}: {
  dias: string[];
  porDia: Map<string, Visita[]>;
  rutas: RutasVisitas | undefined;
  cargando: boolean;
  errorRutas: string | null;
  onAbrir: (id: string) => void;
}) {
  const conVisitas = dias.filter((f) => (porDia.get(f) ?? []).some((v) => v.estado !== "cancelada"));
  const [sel, setSel] = useState<string>("todos");
  // Si el día elegido se queda sin visitas (otra semana), vuelve a «Todos».
  const elegido = sel !== "todos" && conVisitas.includes(sel) ? sel : "todos";
  const visibles = elegido === "todos" ? conVisitas : [elegido];

  const caja = useRef<HTMLDivElement>(null);
  const mapa = useRef<L.Map | null>(null);
  const capa = useRef<L.LayerGroup | null>(null);

  // El mapa se crea una vez y se destruye al salir.
  useEffect(() => {
    if (!caja.current || mapa.current) return;
    const m = L.map(caja.current, { zoomControl: false, attributionControl: true, scrollWheelZoom: false });
    L.control.zoom({ position: "bottomright", zoomInTitle: "Acercar", zoomOutTitle: "Alejar" }).addTo(m);
    m.attributionControl.setPrefix(false);
    let vivo = true;
    ponerFondo(m, () => vivo);
    m.setView([38.27, -0.7], 10);
    capa.current = L.layerGroup().addTo(m);
    mapa.current = m;
    // Si el contenedor cambia de tamaño (girar el móvil, abrir el menú), el mapa se recoloca.
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(caja.current);
    return () => {
      vivo = false;
      ro.disconnect();
      m.remove();
      mapa.current = null;
      capa.current = null;
    };
  }, []);

  // Marcadores y rutas de los días visibles.
  const firma = JSON.stringify([visibles, rutas?.dias.map((d) => [d.fecha, d.visitas, Boolean(d.trazado)]), [...porDia.entries()].map(([f, l]) => [f, l.map((v) => `${v.id}${v.lat}${v.lng}${v.hora_inicio}${v.estado}`)])]);
  useEffect(() => {
    const m = mapa.current;
    const g = capa.current;
    if (!m || !g) return;
    g.clearLayers();
    const puntos: L.LatLngExpression[] = [];
    const origen = rutas?.origen;
    if (origen) {
      L.marker([origen.lat, origen.lng], {
        icon: L.divIcon({ className: "", html: '<div class="mapa-visitas-taller" aria-hidden="true">⌂</div>', iconSize: [30, 30], iconAnchor: [15, 15] }),
        title: "Taller",
        keyboard: false,
      }).bindTooltip("Taller (salida y vuelta)").addTo(g);
      puntos.push([origen.lat, origen.lng]);
    }
    for (const fecha of visibles) {
      const color = colorDia(fecha);
      const lista = (porDia.get(fecha) ?? []).filter((v) => v.estado !== "cancelada");
      const ruta = rutas?.dias.find((d) => d.fecha === fecha);
      const conPunto = lista.filter((v) => v.lat !== null && v.lng !== null);
      const linea: L.LatLngExpression[] = ruta?.trazado ?? [
        ...(origen ? [[origen.lat, origen.lng] as [number, number]] : []),
        ...conPunto.map((v) => [v.lat!, v.lng!] as [number, number]),
        ...(origen ? [[origen.lat, origen.lng] as [number, number]] : []),
      ];
      if (linea.length >= 2) {
        // Halo blanco debajo para que la ruta se lea sobre cualquier fondo.
        L.polyline(linea, { color: "#ffffff", weight: 8, opacity: 0.8, interactive: false, dashArray: ruta?.trazado ? undefined : "6 8" }).addTo(g);
        L.polyline(linea, { color, weight: 4.5, opacity: 0.95, lineCap: "round", lineJoin: "round", dashArray: ruta?.trazado ? undefined : "6 8" }).addTo(g);
      }
      lista.forEach((v, i) => {
        if (v.lat === null || v.lng === null) return;
        const marca = L.marker([v.lat, v.lng], {
          icon: L.divIcon({
            className: "",
            html: `<div class="mapa-visitas-num${v.estado === "reservada" ? "" : " mapa-visitas-num--hecha"}" style="--c:${color}">${i + 1}</div>`,
            iconSize: [32, 32],
            iconAnchor: [16, 16],
          }),
          title: `${hm(v.hora_inicio)} · ${v.cliente_nombre} · ${v.poblacion}`,
          riseOnHover: true,
        });
        marca.bindTooltip(`<strong>${i + 1} · ${hm(v.hora_inicio)}</strong> ${escapar(v.poblacion)}<br>${escapar(v.cliente_nombre)}`, { direction: "top", offset: [0, -14] });
        marca.on("click", () => onAbrir(v.id));
        marca.addTo(g);
        puntos.push([v.lat, v.lng]);
      });
    }
    if (puntos.length > 1) m.fitBounds(L.latLngBounds(puntos), { padding: [40, 40], maxZoom: 14 });
    else if (puntos.length === 1) m.setView(puntos[0], 13);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firma]);

  const sinUbicacion = visibles.flatMap((f) => (porDia.get(f) ?? []).filter((v) => v.estado !== "cancelada" && (v.lat === null || v.lng === null)));

  return (
    <div className="space-y-3">
      {conVisitas.length > 1 && (
        <div role="tablist" aria-label="Día del mapa" className="-mx-1 flex justify-start gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
          <ChipDia activo={elegido === "todos"} onClick={() => setSel("todos")}>Toda la semana</ChipDia>
          {conVisitas.map((f) => (
            <ChipDia key={f} activo={elegido === f} color={colorDia(f)} onClick={() => setSel(f)}>
              <span className="capitalize">{fechaCorta(f)}</span>
            </ChipDia>
          ))}
        </div>
      )}

      <div className={`grid gap-4 ${conVisitas.length ? "lg:grid-cols-[minmax(0,1fr)_22rem]" : ""}`}>
        <div className="relative isolate z-0 self-start overflow-hidden rounded-2xl border bg-muted shadow-sm lg:sticky lg:top-4">
          <div ref={caja} className="mapa-visitas h-[clamp(18rem,62dvh,42rem)] w-full" role="region" aria-label="Mapa de las visitas" />
          {!conVisitas.length && !cargando && (
            <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center bg-background/30 p-4">
              <div className="flex max-w-xs items-center gap-3 rounded-2xl border bg-background/95 px-4 py-3 shadow-lg backdrop-blur">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted"><CalendarX2 className="h-5 w-5 text-muted-foreground" aria-hidden /></span>
                <div>
                  <p className="text-sm font-semibold">No hay visitas esta semana</p>
                  <p className="text-xs text-muted-foreground">Cambia de semana o apunta una visita nueva.</p>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className={`grid content-start gap-3 md:grid-cols-2 lg:grid-cols-1 ${conVisitas.length ? "" : "hidden"}`}>
          {errorRutas && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 md:col-span-2 lg:col-span-1 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">No se han podido calcular los km: {errorRutas}</p>}
          {visibles.map((fecha) => (
            <RutaDelDia key={fecha} fecha={fecha} lista={(porDia.get(fecha) ?? []).filter((v) => v.estado !== "cancelada")} rutas={rutas} cargando={cargando} onAbrir={onAbrir} />
          ))}
          {sinUbicacion.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg border border-dashed p-3 text-sm text-muted-foreground md:col-span-2 lg:col-span-1">
              <MapPinOff className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Sin ubicación en el mapa: {sinUbicacion.map((v) => `${v.cliente_nombre} (${v.poblacion})`).join(", ")}. Revisa la dirección en su ficha.</span>
            </p>
          )}
          {rutas && rutas.fuente === "estimacion" && conVisitas.length > 0 && (
            <p className="text-xs text-muted-foreground md:col-span-2 lg:col-span-1">Km aproximados: el servicio de mapas no ha respondido y se han estimado por la distancia en línea recta.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function ChipDia({ activo, color, onClick, children }: { activo: boolean; color?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={activo}
      onClick={onClick}
      className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${activo ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
    >
      {color && <span className="h-2.5 w-2.5 rounded-full ring-2 ring-background" style={{ background: color }} aria-hidden />}
      {children}
    </button>
  );
}

/** La ruta de un día: taller → visitas (con los km y minutos de cada tramo) → taller. */
export function RutaDelDia({ fecha, lista, rutas, cargando, onAbrir }: {
  fecha: string;
  lista: Visita[];
  rutas: RutasVisitas | undefined;
  cargando: boolean;
  onAbrir: (id: string) => void;
}) {
  const ruta = rutas?.dias.find((d) => d.fecha === fecha);
  const color = colorDia(fecha);
  const llegada = useMemo(() => tramoDeLlegada(ruta), [ruta]);
  const vuelta = ruta?.tramos.at(-1);
  return (
    <section className="rounded-xl border bg-card p-3" aria-label={`Ruta del ${fechaCorta(fecha)}`}>
      <header className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold capitalize">
          <span className="h-3 w-3 rounded-full" style={{ background: color }} aria-hidden />
          {fechaCorta(fecha)}
        </h3>
        {cargando && !ruta ? <Skeleton className="h-4 w-24" /> : ruta ? (
          <p className="text-xs tabular-nums text-muted-foreground"><strong className="text-foreground">{textoKm(ruta.km)}</strong> · {textoMinutos(ruta.minutos)} de coche</p>
        ) : null}
      </header>
      <ol className="space-y-0">
        <li className="flex items-center gap-2 py-1 text-xs text-muted-foreground"><Home className="h-4 w-4" aria-hidden /> Salida del taller</li>
        {lista.map((v, i) => {
          const t = llegada.get(v.id);
          return (
            <li key={v.id}>
              {t && <Tramo km={t.km} minutos={t.minutos} />}
              <button
                type="button"
                onClick={() => onAbrir(v.id)}
                className="flex min-h-11 w-full items-center gap-3 rounded-lg px-1 py-1.5 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: color }}>{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium"><span className="tabular-nums">{hm(v.hora_inicio)}</span> · {v.poblacion}</span>
                  <span className="block truncate text-xs text-muted-foreground">{v.cliente_nombre}{v.estado !== "reservada" ? ` · ${v.estado === "hecha" ? "hecha" : "no estaba"}` : ""}</span>
                </span>
              </button>
            </li>
          );
        })}
        {vuelta && <li><Tramo km={vuelta.km} minutos={vuelta.minutos} /></li>}
        <li className="flex items-center gap-2 py-1 text-xs text-muted-foreground"><Home className="h-4 w-4" aria-hidden /> Vuelta al taller</li>
      </ol>
    </section>
  );
}

export function Tramo({ km, minutos }: { km: number | null; minutos: number }) {
  return (
    <p className="ml-[0.85rem] border-l-2 border-dashed border-border py-0.5 pl-4 text-xs tabular-nums text-muted-foreground">
      {textoKm(km)} · {textoMinutos(minutos)}
    </p>
  );
}

function escapar(t: string): string {
  return t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
