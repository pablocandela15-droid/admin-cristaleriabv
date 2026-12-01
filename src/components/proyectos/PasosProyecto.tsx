import { useState } from "react";
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, RotateCcw, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfigProyectos, useGuardarProyecto, useLineas } from "@/hooks/useProyectos";
import { AYUDA_PASO, PASOS_FLUJO, anteriorEstado, pendientesPaso, siguienteEstado, type Pendiente, type PestanaFicha } from "@/lib/proyectos/pasos";
import { CONFIG_POR_DEFECTO, etiquetaEstado, type Cliente, type EstadoProyecto, type Proyecto } from "@/lib/proyectos/tipos";
import { cn } from "@/lib/utils";

const NOMBRE_PESTANA: Record<PestanaFicha, string> = {
  resumen: "Resumen", proveedores: "Proveedores", presupuesto: "Presupuesto al cliente", facturas: "Facturas", coste: "Coste y beneficio",
};

/**
 * Paso del proyecto: barra de 13 pasos (se puede pulsar para saltar), qué hay que hacer en el paso,
 * qué falta (aviso, no bloquea; cada cosa lleva a donde se rellena) y botones para avanzar, volver o darlo por perdido.
 */
export function PasosProyecto({ proyecto: p, cliente, puedeEditar, onIr }: {
  proyecto: Proyecto; cliente?: Cliente | null; puedeEditar: boolean;
  /** Al pulsar algo de «Falta»: abrir su pestaña y marcar el campo. */
  onIr?: (x: Pendiente) => void;
}) {
  const { data: lineas = [] } = useLineas(p.id);
  const { data: config = CONFIG_POR_DEFECTO } = useConfigProyectos();
  const guardar = useGuardarProyecto();
  const [perdiendo, setPerdiendo] = useState(false);
  const [motivo, setMotivo] = useState("");

  const estado = p.estado as EstadoProyecto;
  const perdido = estado === "perdido";
  const indice = PASOS_FLUJO.findIndex((x) => x.valor === estado);
  const sig = siguienteEstado(estado);
  const ant = anteriorEstado(estado);
  const faltan = perdido ? [] : pendientesPaso(estado, { proyecto: p, cliente, lineas, multiplicadorMinimo: config.multiplicador_minimo });

  async function cambiar(nuevo: EstadoProyecto, motivoPerdido: string | null = null) {
    try {
      await guardar.mutateAsync({ id: p.id, estado: nuevo, motivo_perdido: motivoPerdido });
      toast.success(nuevo === "perdido" ? "Proyecto marcado como perdido." : `Paso: ${etiquetaEstado(nuevo)}.`);
      setPerdiendo(false);
      setMotivo("");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <section aria-label="Paso del proyecto" className={cn("shrink-0 rounded-lg border p-3", perdido ? "border-red-200 bg-red-50/60 dark:border-red-900 dark:bg-red-950/30" : "bg-muted/30")}>
      {!perdido && (
        <ol className="mb-2 flex gap-1" aria-label="Pasos">
          {PASOS_FLUJO.map((x, i) => (
            <li key={x.valor} className="flex-1">
              <button
                type="button"
                disabled={!puedeEditar || guardar.isPending || i === indice}
                onClick={() => cambiar(x.valor)}
                title={`${i + 1}. ${x.etiqueta}`}
                aria-label={`Ir al paso ${i + 1}: ${x.etiqueta}`}
                aria-current={i === indice ? "step" : undefined}
                className={cn("block h-2 w-full rounded-full transition-colors disabled:cursor-default", i < indice ? "bg-primary/70" : i === indice ? "bg-primary" : "bg-muted-foreground/20 hover:bg-muted-foreground/40")}
              />
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-semibold">
            {perdido ? "Perdido" : `Paso ${indice + 1} de ${PASOS_FLUJO.length}: ${etiquetaEstado(estado)}`}
            {perdido && p.motivo_perdido ? <span className="font-normal text-muted-foreground"> · {p.motivo_perdido}</span> : null}
          </p>
          <p className="text-sm text-muted-foreground">{AYUDA_PASO[estado]}</p>
          {!perdido && (faltan.length ? (
            <p className="flex items-start gap-1 text-sm text-amber-700 dark:text-amber-400">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Falta:{" "}
                {faltan.map((x, i) => (
                  <span key={x.texto}>
                    {i > 0 && " · "}
                    {onIr ? (
                      <button type="button" onClick={() => onIr(x)} title={`Ir a rellenarlo (${NOMBRE_PESTANA[x.pestana]})`}
                        className="font-medium underline decoration-dotted underline-offset-2 hover:text-amber-900 dark:hover:text-amber-300">
                        {x.texto}
                      </button>
                    ) : x.texto}
                  </span>
                ))}
              </span>
            </p>
          ) : (
            <p className="flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {sig ? "Todo listo para pasar al siguiente paso." : "Proyecto terminado."}
            </p>
          ))}
        </div>
        {puedeEditar && (
          <div className="flex flex-wrap items-center gap-2">
            {perdido ? (
              <Button size="sm" variant="outline" disabled={guardar.isPending} onClick={() => cambiar("presupuesto_pasado")}>
                <RotateCcw className="mr-1 h-4 w-4" />Reabrir
              </Button>
            ) : (
              <>
                {ant && (
                  <Button size="sm" variant="ghost" disabled={guardar.isPending} onClick={() => cambiar(ant)}>
                    <ArrowLeft className="mr-1 h-4 w-4" />Paso anterior
                  </Button>
                )}
                {!perdiendo && estado !== "cobrado" && (
                  <Button size="sm" variant="ghost" className="text-red-700 hover:text-red-800 dark:text-red-400" onClick={() => setPerdiendo(true)}>
                    <XCircle className="mr-1 h-4 w-4" />Perdido
                  </Button>
                )}
                {sig && (
                  <Button size="sm" disabled={guardar.isPending} onClick={() => cambiar(sig)}>
                    Siguiente: {etiquetaEstado(sig)}<ArrowRight className="ml-1 h-4 w-4" />
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {perdiendo && !perdido && (
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!motivo.trim()) return toast.error("Apunta por qué se ha perdido (sirve para saber qué presupuestos no salen).");
            void cambiar("perdido", motivo.trim());
          }}
        >
          <Input aria-label="Por qué se ha perdido" autoFocus className="h-9 min-w-[14rem] flex-1" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Por qué se ha perdido: precio, plazo, no contestó…" />
          <Button size="sm" type="submit" variant="destructive" disabled={guardar.isPending}>Marcar como perdido</Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => setPerdiendo(false)}>Cancelar</Button>
        </form>
      )}
    </section>
  );
}
