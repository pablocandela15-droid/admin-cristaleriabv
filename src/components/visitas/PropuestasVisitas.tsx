import { useState } from "react";
import { ArrowRight, Loader2, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fechaLarga, hm, llamarVisitasPanel, useAccionVisitas, usePropuestas, type Propuesta } from "@/hooks/useVisitas";

const ESTADO: Record<Propuesta["estado"], { texto: string; clase: string }> = {
  pendiente: { texto: "Esperando respuesta", clase: "bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100" },
  aceptada: { texto: "Aceptada", clase: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100" },
  rechazada: { texto: "Prefiere su hora", clase: "bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-slate-100" },
  caducada: { texto: "Sin respuesta", clase: "bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-slate-100" },
  anulada: { texto: "Anulada", clase: "bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-slate-100" },
};

/**
 * Las horas nuevas que propone el optimizador de ruta y lo que ha respondido cada cliente. Sin la API de WhatsApp,
 * aquí se envían a mano: «Enviar por WhatsApp» abre el chat con el mensaje y el enlace ya escritos.
 */
export function PropuestasVisitas({ puedeEditar }: { puedeEditar: boolean }) {
  const { data, isLoading, isError, error } = usePropuestas();
  const accion = useAccionVisitas();
  const [abriendo, setAbriendo] = useState<string | null>(null);

  async function enviar(p: Propuesta) {
    setAbriendo(p.id);
    // Se abre la ventana antes de esperar a la función: si no, el navegador la bloquea por no venir de un clic.
    const ventana = window.open("", "_blank");
    try {
      const r = await llamarVisitasPanel<{ enlace: string; mensaje: string; whatsapp: string | null }>({ accion: "envio_manual", propuesta_id: p.id });
      if (!r.whatsapp) {
        ventana?.close();
        await navigator.clipboard?.writeText(r.mensaje).catch(() => undefined);
        toast.info("Ese teléfono no parece un móvil: el mensaje se ha copiado para enviarlo por otra vía.");
        return;
      }
      if (ventana) ventana.location.href = r.whatsapp;
      else window.location.href = r.whatsapp;
      await accion.mutateAsync({ accion: "marcar_enviada", propuesta_id: p.id });
      toast.success("Marcada como enviada. Cuando el cliente pulse el enlace, verás aquí su respuesta.");
    } catch (e) {
      ventana?.close();
      toast.error((e as Error).message);
    } finally {
      setAbriendo(null);
    }
  }

  if (isLoading) return <Skeleton className="h-24 w-full" />;
  if (isError) return <p className="text-sm text-destructive">No se pudieron cargar: {(error as Error).message}</p>;
  if (!data?.length) {
    return (
      <p className="text-sm text-muted-foreground">
        Todavía no hay cambios de hora. Una semana antes de cada día con visitas se calcula la ruta más corta y, si ahorra tiempo, aparece aquí lo que se propone a cada cliente.
      </p>
    );
  }

  return (
    <ul className="space-y-2">
      {data.map((p) => {
        const e = ESTADO[p.estado];
        return (
          <li key={p.id} className="rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{p.visita?.cliente_nombre ?? "Visita borrada"} <span className="text-muted-foreground">· {p.visita?.poblacion}</span></p>
                <p className="flex items-center gap-1 text-muted-foreground">
                  {p.visita ? fechaLarga(p.visita.fecha).replace(/^./, (c) => c.toUpperCase()) : ""}: <span className="font-mono">{hm(p.hora_actual)}</span>
                  <ArrowRight className="h-3 w-3" /> <span className="font-mono font-semibold text-foreground">{hm(p.hora_propuesta)}</span>
                </p>
              </div>
              <Badge className={e.clase} variant="secondary">{e.texto}</Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {p.enviada_en
                ? `Enviada ${p.enviada_por === "whatsapp_api" ? "por WhatsApp automático" : "a mano"} el ${new Date(p.enviada_en).toLocaleString("es-ES")}`
                : "Sin enviar todavía"}
              {p.estado === "pendiente" && ` · caduca el ${new Date(p.caduca_en).toLocaleString("es-ES")}`}
              {p.respondida_en && ` · respondió el ${new Date(p.respondida_en).toLocaleString("es-ES")}`}
            </p>
            {p.envio_error && <p className="text-xs text-destructive">WhatsApp automático: {p.envio_error}</p>}
            {p.estado === "aceptada" && p.aplicada && <p className="text-xs text-emerald-700 dark:text-emerald-300">Hora cambiada en la agenda y en Google Calendar.</p>}
            {p.sin_aplicar && <p className="text-xs text-amber-700">No se aplicó: otros clientes del día no aceptaron y la ruta ya no cuadraba. Se mantiene su hora y conviene avisarle.</p>}
            {p.estado === "aceptada" && !p.aplicada && !p.sin_aplicar && <p className="text-xs text-muted-foreground">Se aplicará cuando respondan los demás del día (o caduquen).</p>}
            {puedeEditar && p.estado === "pendiente" && (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant={p.enviada_en ? "outline" : "default"} onClick={() => enviar(p)} disabled={abriendo === p.id}>
                  {abriendo === p.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <MessageCircle className="mr-1 h-4 w-4" />}
                  {p.enviada_en ? "Reenviar por WhatsApp" : "Enviar por WhatsApp"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => accion.mutate({ accion: "anular_propuesta", propuesta_id: p.id }, {
                    onSuccess: () => toast.success("Propuesta anulada: el cliente mantiene su hora."),
                    onError: (er) => toast.error((er as Error).message),
                  })}
                >
                  Anular
                </Button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
