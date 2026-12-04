import { Route } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fechaCorta, hm, type ConfigVisitas, type Visita } from "@/hooks/useVisitas";
import { COLOR_ESTADO, aMin, colocarDia, diaIso, rangoHoras } from "./calendario";

const PX_HORA = 64;

/**
 * Vista de calendario de una semana: columnas por día, horas en vertical, las franjas de reserva sombreadas y cada
 * visita como un bloque del alto de su duración. Sábado y domingo solo salen si tienen franja o visitas.
 */
export function CalendarioSemana({
  dias, todos, porDia, config, hoy, puedeEditar, onAbrir, onOptimizar,
}: {
  dias: string[];
  /** Enseñar todos los días pasados (también sábado y domingo sin franja ni visitas): la vista de un día del móvil. */
  todos?: boolean;
  porDia: Map<string, Visita[]>;
  config: ConfigVisitas | null | undefined;
  hoy: string;
  puedeEditar: boolean;
  onAbrir: (id: string) => void;
  onOptimizar: (fecha: string) => void;
}) {
  const franjas = config?.franjas ?? [];
  const visibles = todos ? dias : dias.filter((f) => diaIso(f) <= 5 || franjas.some((x) => x.dia === diaIso(f)) || (porDia.get(f) ?? []).length > 0);
  const { desde, hasta } = rangoHoras(franjas, visibles.flatMap((f) => porDia.get(f) ?? []));
  const alto = ((hasta - desde) / 60) * PX_HORA;
  const y = (min: number) => ((min - desde) / 60) * PX_HORA;
  const horas = Array.from({ length: (hasta - desde) / 60 + 1 }, (_, i) => desde + i * 60);
  const ahora = new Date();
  const minAhora = ahora.getHours() * 60 + ahora.getMinutes();

  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <div className={visibles.length > 1 ? "min-w-[680px]" : ""} style={{ display: "grid", gridTemplateColumns: `3rem repeat(${visibles.length}, minmax(0, 1fr))` }}>
        {/* Cabecera */}
        <div className="sticky left-0 z-20 border-b bg-card" />
        {visibles.map((f) => {
          const activas = (porDia.get(f) ?? []).filter((v) => v.estado === "reservada").length;
          const bloqueado = config?.fechas_bloqueadas?.includes(f);
          return (
            <div key={f} className={`flex min-h-12 items-center justify-between gap-1 border-b border-l px-2 py-1 ${f === hoy ? "border-b-2 border-b-primary" : ""}`}>
              <div className="min-w-0">
                <p className={`truncate text-sm font-semibold capitalize ${f === hoy ? "text-primary" : ""}`}>{fechaCorta(f)}</p>
                {bloqueado && <p className="text-[11px] text-muted-foreground">Bloqueado</p>}
              </div>
              {puedeEditar && activas >= 2 && f > hoy && (
                <Button size="icon" variant="ghost" className="h-9 w-9 shrink-0" aria-label={`Optimizar la ruta del ${fechaCorta(f)}`} title="Optimizar ruta" onClick={() => onOptimizar(f)}>
                  <Route className="h-4 w-4" />
                </Button>
              )}
            </div>
          );
        })}

        {/* Horas */}
        <div className="sticky left-0 z-10 bg-card" style={{ height: alto }}>
          <div className="relative h-full">
            {horas.slice(0, -1).map((h) => (
              <span key={h} className="absolute right-1 -translate-y-1/2 text-[11px] tabular-nums text-muted-foreground" style={{ top: y(h) }}>
                {h === desde ? "" : `${String(h / 60).padStart(2, "0")}:00`}
              </span>
            ))}
          </div>
        </div>

        {/* Días */}
        {visibles.map((f) => {
          const dia = diaIso(f);
          const bloqueado = config?.fechas_bloqueadas?.includes(f);
          return (
            <div key={f} className={`relative border-l ${f === hoy ? "bg-primary/[0.025]" : ""}`} style={{ height: alto }} aria-label={fechaCorta(f)} role="group">
              {horas.slice(1, -1).map((h) => (
                <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-border/70" style={{ top: y(h) }} />
              ))}
              {franjas.filter((x) => x.dia === dia).map((x) => (
                <div
                  key={x.inicio}
                  className={`pointer-events-none absolute inset-x-0 border-y ${bloqueado ? "border-muted bg-muted/60" : "border-primary/20 bg-primary/[0.07]"}`}
                  style={{ top: y(aMin(x.inicio)), height: y(aMin(x.fin)) - y(aMin(x.inicio)) }}
                  title={`Franja ${x.inicio}–${x.fin}`}
                >
                  <span className="absolute right-1 top-0.5 text-[10px] font-medium text-primary/70">{x.inicio}–{x.fin}</span>
                </div>
              ))}
              {f === hoy && minAhora >= desde && minAhora <= hasta && (
                <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-red-500" style={{ top: y(minAhora) }} aria-hidden />
              )}
              {colocarDia(porDia.get(f) ?? []).map(({ visita: v, columna, columnas }) => {
                const ini = aMin(v.hora_inicio);
                const h = Math.max(22, y(ini + v.duracion_min) - y(ini) - 2);
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onAbrir(v.id)}
                    title={`${hm(v.hora_inicio)}–${hm(v.hora_fin)} · ${v.cliente_nombre} · ${v.poblacion} · ${v.tipo_nombre}`}
                    className={`absolute z-[5] overflow-hidden rounded-md border-l-4 px-2 py-1 text-left text-xs shadow-sm transition hover:z-20 hover:shadow-md focus-visible:z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${COLOR_ESTADO[v.estado]}`}
                    style={{ top: y(ini) + 1, height: h, left: `calc(${(columna / columnas) * 100}% + 2px)`, width: `calc(${100 / columnas}% - 4px)` }}
                  >
                    <span className="block truncate font-semibold tabular-nums">{hm(v.hora_inicio)} {v.poblacion}</span>
                    {h >= 36 && <span className="block truncate">{v.cliente_nombre}</span>}
                    {h >= 52 && <span className="block truncate opacity-75">{v.tipo_nombre}</span>}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
