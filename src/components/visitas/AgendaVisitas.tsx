import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, MapPin, Plus, Route } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  fechaCorta, hm, hoyIso, lunesDe, sumarDias, useConfigVisitas, useVisita, useVisitasEntre, type Visita,
} from "@/hooks/useVisitas";
import { DialogoVisita } from "./DialogoVisita";
import { DialogoNuevaVisita } from "./DialogoNuevaVisita";
import { DialogoOptimizar } from "./DialogoOptimizar";
import { EtiquetaEstado, EtiquetaGoogle } from "./etiquetas";

/** Semana a semana: cada día con sus franjas y sus visitas. «Editar»: apuntar, abrir y optimizar. */
export function AgendaVisitas({ puedeEditar, visitaInicial }: { puedeEditar: boolean; visitaInicial: string | null }) {
  const [lunes, setLunes] = useState(() => lunesDe(hoyIso()));
  const domingo = sumarDias(lunes, 6);
  const { data: config } = useConfigVisitas();
  const { data: visitas, isLoading, isError, error } = useVisitasEntre(lunes, domingo);
  const [abierta, setAbierta] = useState<string | null>(visitaInicial);
  const [nueva, setNueva] = useState(false);
  const [optimizar, setOptimizar] = useState<string | null>(null);
  const [verCanceladas, setVerCanceladas] = useState(false);

  // Si se abre desde un aviso (?id=…), salta a la semana de esa visita.
  const { data: inicial } = useVisita(visitaInicial);
  useEffect(() => {
    if (inicial) setLunes(lunesDe(inicial.fecha));
  }, [inicial]);

  const dias = useMemo(() => Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i)), [lunes]);
  const porDia = useMemo(() => {
    const m = new Map<string, Visita[]>();
    for (const v of visitas ?? []) {
      if (!verCanceladas && v.estado === "cancelada") continue;
      m.set(v.fecha, [...(m.get(v.fecha) ?? []), v]);
    }
    return m;
  }, [visitas, verCanceladas]);
  const visitaAbierta = (visitas ?? []).find((v) => v.id === abierta) ?? (inicial?.id === abierta ? inicial : null);
  const hoy = hoyIso();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Semana anterior" onClick={() => setLunes(sumarDias(lunes, -7))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" onClick={() => setLunes(lunesDe(hoyIso()))}>Hoy</Button>
          <Button variant="outline" size="icon" aria-label="Semana siguiente" onClick={() => setLunes(sumarDias(lunes, 7))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <span className="ml-2 text-sm font-medium">{fechaCorta(lunes)} – {fechaCorta(domingo)}</span>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            <input type="checkbox" checked={verCanceladas} onChange={(e) => setVerCanceladas(e.target.checked)} /> Ver canceladas
          </label>
          {puedeEditar && (
            <Button onClick={() => setNueva(true)}>
              <Plus className="mr-1 h-4 w-4" /> Apuntar visita
            </Button>
          )}
        </div>
      </div>

      {config && !config.activo && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          Las reservas desde la web están apagadas: los clientes siguen pidiendo la visita por WhatsApp. Se encienden en Ajustes.
        </p>
      )}
      {isError && <p className="text-sm text-destructive">No se pudieron cargar las visitas: {(error as Error).message}</p>}

      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {dias.map((fecha) => {
          const dia = new Date(`${fecha}T12:00:00Z`).getUTCDay() || 7;
          const franjas = (config?.franjas ?? []).filter((f) => f.dia === dia);
          const lista = porDia.get(fecha) ?? [];
          const activas = lista.filter((v) => v.estado === "reservada");
          if (!franjas.length && !lista.length) return null;
          const bloqueado = config?.fechas_bloqueadas?.includes(fecha);
          return (
            <section key={fecha} className={`rounded-lg border p-3 ${fecha === hoy ? "border-primary" : ""}`} aria-label={fechaCorta(fecha)}>
              <header className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold capitalize">{fechaCorta(fecha)}</h2>
                  <p className="text-xs text-muted-foreground">
                    {franjas.length ? franjas.map((f) => `${f.inicio}–${f.fin}`).join(" · ") : "Sin franja"}
                    {bloqueado ? " · día bloqueado" : ""}
                  </p>
                </div>
                {puedeEditar && activas.length >= 2 && fecha > hoy && (
                  <Button size="sm" variant="outline" onClick={() => setOptimizar(fecha)}>
                    <Route className="mr-1 h-4 w-4" /> Optimizar ruta
                  </Button>
                )}
              </header>
              {isLoading ? (
                <Skeleton className="h-12 w-full" />
              ) : lista.length === 0 ? (
                <p className="text-xs text-muted-foreground">Sin visitas.</p>
              ) : (
                <ul className="space-y-1.5">
                  {lista.map((v) => (
                    <li key={v.id}>
                      <button
                        type="button"
                        onClick={() => setAbierta(v.id)}
                        className={`w-full rounded-md border px-2 py-1.5 text-left transition hover:bg-muted ${v.estado === "cancelada" ? "opacity-60 line-through" : ""}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-sm font-semibold">{hm(v.hora_inicio)}–{hm(v.hora_fin)}</span>
                          <span className="flex gap-1">
                            {v.estado !== "reservada" && <EtiquetaEstado estado={v.estado} />}
                            <EtiquetaGoogle estado={v.google_estado} compacta />
                          </span>
                        </div>
                        <p className="truncate text-sm">{v.cliente_nombre}</p>
                        <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                          <MapPin className="h-3 w-3 shrink-0" /> {v.poblacion} · {v.tipo_nombre}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      {!isLoading && (visitas ?? []).length === 0 && (config?.franjas ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">No hay franjas configuradas. Añádelas en Ajustes.</p>
      )}

      {visitaAbierta && (
        <DialogoVisita visita={visitaAbierta} puedeEditar={puedeEditar} onCerrar={() => setAbierta(null)} />
      )}
      {nueva && <DialogoNuevaVisita onCerrar={() => setNueva(false)} />}
      {optimizar && <DialogoOptimizar fecha={optimizar} onCerrar={() => setOptimizar(null)} />}
    </div>
  );
}
