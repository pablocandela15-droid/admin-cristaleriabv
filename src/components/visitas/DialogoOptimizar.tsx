import { useEffect, useState } from "react";
import { ArrowRight, Loader2, Route } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fechaLarga, llamarVisitasPanel, useAccionVisitas, type ResultadoFranja } from "@/hooks/useVisitas";

const FUENTES = { ors: "OpenRouteService", osrm: "OpenStreetMap (OSRM)", estimacion: "estimación por distancia" };

/**
 * Optimizar la ruta de un día a mano: primero se simula (no guarda nada) y, si ahorra, «Proponer a los clientes»
 * crea las propuestas (y con la API de WhatsApp las envía). Nada cambia hasta que cada cliente acepta.
 */
export function DialogoOptimizar({ fecha, onCerrar }: { fecha: string; onCerrar: () => void }) {
  const [sim, setSim] = useState<ResultadoFranja[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const proponer = useAccionVisitas<{ franjas: ResultadoFranja[] }>();

  useEffect(() => {
    llamarVisitasPanel<{ franjas: ResultadoFranja[] }>({ accion: "optimizar", fecha, simular: true })
      .then((r) => setSim(r.franjas))
      .catch((e) => setError((e as Error).message));
  }, [fecha]);

  const hayPropuesta = sim?.some((f) => f.resultado === "propuesta");

  async function confirmar() {
    try {
      const r = await proponer.mutateAsync({ accion: "optimizar", fecha });
      const creadas = r.franjas.reduce((n, f) => n + (f.propuestas ?? 0), 0);
      const enviadas = r.franjas.reduce((n, f) => n + (f.enviadas ?? 0), 0);
      if (r.franjas.some((f) => f.resultado === "ya_optimizada")) toast.info("Alguna franja ya se había optimizado: no se repite.");
      toast.success(creadas ? `${creadas} propuesta(s) creadas${enviadas ? `, ${enviadas} enviadas por WhatsApp` : ". Envíalas desde «Cambios de hora»"}.` : "No hay cambios que proponer.");
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Route className="h-5 w-5" /> Ruta del {fechaLarga(fecha)}</DialogTitle>
          <DialogDescription>
            Se prueban todos los órdenes posibles con los tiempos de coche, saliendo y volviendo al taller. Si se ahorra, se propone a los clientes afectados una hora nueva: no cambia nada hasta que aceptan.
          </DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!sim && !error && <p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" /> Calculando…</p>}
        {sim?.map((f) => (
          <section key={f.franja.inicio} className="space-y-2 rounded-md border p-3 text-sm">
            <h3 className="font-semibold">Franja {f.franja.inicio}–{f.franja.fin}</h3>
            {f.resultado === "pocas" && <p className="text-muted-foreground">Hay menos de 2 visitas que se puedan mover: nada que optimizar.</p>}
            {f.resultado === "error" && <p className="text-destructive">{f.error}</p>}
            {f.viajeActual !== undefined && f.viajeNuevo !== undefined && (
              <p>
                Coche: <strong>{f.viajeActual} min</strong> ahora → <strong>{f.viajeNuevo} min</strong> con el mejor orden
                {f.viajeActual > f.viajeNuevo ? ` (ahorra ${f.viajeActual - f.viajeNuevo} min)` : ""}.
                {f.fuente && <span className="block text-xs text-muted-foreground">Tiempos: {FUENTES[f.fuente]}.</span>}
              </p>
            )}
            {f.orden && (
              <ol className="list-decimal space-y-0.5 pl-5">
                {f.orden.map((o) => <li key={o.visita_id}><span className="font-mono">{o.hora}</span> · {o.cliente} · {o.poblacion}</li>)}
              </ol>
            )}
            {f.resultado === "propuesta" && f.cambios && (
              <div>
                <p className="font-medium">Cambios a proponer:</p>
                <ul className="space-y-0.5">
                  {f.cambios.map((c) => (
                    <li key={c.visita_id} className="flex items-center gap-1">
                      {c.cliente} ({c.poblacion}): <span className="font-mono">{c.hora_actual}</span> <ArrowRight className="h-3 w-3" /> <span className="font-mono font-semibold">{c.hora_nueva}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {f.resultado === "sin_cambios" && <p className="text-muted-foreground">El orden actual ya es el mejor (o se ahorra menos del mínimo de Ajustes).</p>}
          </section>
        ))}
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>Cerrar</Button>
          {hayPropuesta && (
            <Button onClick={confirmar} disabled={proponer.isPending}>
              {proponer.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Proponer a los clientes
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
