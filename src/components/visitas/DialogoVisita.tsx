import { useState } from "react";
import { CalendarClock, ExternalLink, Loader2, Mail, MapPin, Phone, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fechaLarga, hm, useAccionVisitas, useGuardarNotasVisita, type Visita } from "@/hooks/useVisitas";
import { EtiquetaEstado, EtiquetaGoogle } from "./etiquetas";
import { SelectorHueco, type Hueco } from "./SelectorHueco";

/** Ficha de una visita: datos del cliente, estado, Google Calendar y, con «Editar», cambiar hora, marcar o cancelar. */
export function DialogoVisita({ visita: v, puedeEditar, onCerrar }: { visita: Visita; puedeEditar: boolean; onCerrar: () => void }) {
  const accion = useAccionVisitas<{ ok: boolean; google: string }>();
  const notas = useGuardarNotasVisita();
  const [internas, setInternas] = useState(v.notas_internas ?? "");
  const [moviendo, setMoviendo] = useState(false);
  const [hueco, setHueco] = useState<Hueco | null>(null);
  const [otroDia, setOtroDia] = useState(false);
  const [forzar, setForzar] = useState(false);
  const [manual, setManual] = useState({ fecha: v.fecha, hora: hm(v.hora_inicio) });
  const mapa = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.lat && v.lng ? `${v.lat},${v.lng}` : `${v.direccion}, ${v.poblacion}`)}`;

  async function hacer(cuerpo: Record<string, unknown>, ok: string) {
    try {
      const r = await accion.mutateAsync(cuerpo);
      toast.success(ok + (r?.google === "error" ? " (Google Calendar ha dado error: se reintentará)" : ""));
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    }
  }

  async function mover() {
    const cuando = forzar ? manual : hueco;
    if (!cuando?.fecha || !cuando.hora) {
      toast.error("Elige el día y la hora nuevos.");
      return;
    }
    if (await hacer({ accion: "editar", id: v.id, cambios: { fecha: cuando.fecha, hora: cuando.hora }, forzar }, "Visita cambiada de hora. Avisa al cliente.")) {
      setMoviendo(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {v.cliente_nombre} <EtiquetaEstado estado={v.estado} />
          </DialogTitle>
          <DialogDescription className="first-letter:uppercase">
            {fechaLarga(v.fecha)}, {hm(v.hora_inicio)}–{hm(v.hora_fin)} · {v.tipo_nombre} · {v.referencia}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 text-sm">
          <p className="flex items-center gap-2"><Phone className="h-4 w-4" /><a className="underline" href={`tel:${v.cliente_telefono.replace(/\s/g, "")}`}>{v.cliente_telefono}</a></p>
          {v.cliente_email && <p className="flex items-center gap-2"><Mail className="h-4 w-4" /><a className="underline" href={`mailto:${v.cliente_email}`}>{v.cliente_email}</a></p>}
          <p className="flex items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0" /> {v.direccion}, {v.poblacion}
            <a className="inline-flex items-center gap-0.5 text-xs underline" href={mapa} target="_blank" rel="noreferrer">Mapa <ExternalLink className="h-3 w-3" /></a>
          </p>
          {v.direccion_mapa && <p className="text-xs text-muted-foreground">En el mapa: {v.direccion_mapa}</p>}
          {!v.lat && <p className="text-xs text-amber-700">No se encontró la dirección en el mapa: el viaje a esta visita se calcula aproximado.</p>}
          {v.notas && <p className="rounded-md bg-muted/50 p-2">{v.notas}</p>}
          {v.hora_reservada && <p className="text-xs text-muted-foreground">Reservó a las {hm(v.hora_reservada)}; cambió de hora al aceptar la propuesta de ruta.</p>}
          {v.motivo_cancelacion && <p className="text-xs text-muted-foreground">Motivo de cancelación: {v.motivo_cancelacion}</p>}
          <div className="flex items-center gap-2">
            <EtiquetaGoogle estado={v.google_estado} />
            {puedeEditar && v.google_estado !== "ok" && v.google_estado !== "sin_conexion" && (
              <Button size="sm" variant="ghost" onClick={() => hacer({ accion: "sincronizar", id: v.id }, "Sincronizado con Google Calendar.")}>
                <RefreshCw className="mr-1 h-3 w-3" /> Reintentar
              </Button>
            )}
          </div>
          {v.google_error && <p className="text-xs text-destructive">{v.google_error}</p>}
          <p className="text-xs text-muted-foreground">
            {v.origen === "web" ? "Reservada en la web" : "Apuntada desde el panel"} el {new Date(v.creado_en).toLocaleString("es-ES")}
            {v.presupuesto_web_id ? " · con solicitud de presupuesto" : ""}
          </p>
        </div>

        <div className="space-y-1">
          <Label htmlFor="v-internas">Notas internas</Label>
          <Textarea id="v-internas" rows={2} value={internas} onChange={(e) => setInternas(e.target.value)} disabled={!puedeEditar} />
          {puedeEditar && internas !== (v.notas_internas ?? "") && (
            <Button size="sm" variant="outline" disabled={notas.isPending} onClick={() => notas.mutate({ id: v.id, notas_internas: internas || null }, { onSuccess: () => toast.success("Notas guardadas."), onError: (e) => toast.error((e as Error).message) })}>
              Guardar notas
            </Button>
          )}
        </div>

        {puedeEditar && v.estado === "reservada" && moviendo && (
          <div className="space-y-2 rounded-md bg-muted/40 p-3">
            {!forzar ? (
              <>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={otroDia} onChange={(e) => setOtroDia(e.target.checked)} /> Buscar en otros días</label>
                <SelectorHueco direccion={v.direccion} poblacion={v.poblacion} tipo={v.tipo_clave} fecha={otroDia ? undefined : v.fecha} excluir={v.id} valor={hueco} onElegir={setHueco} />
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1"><Label htmlFor="v-fecha">Día</Label><Input id="v-fecha" type="date" value={manual.fecha} onChange={(e) => setManual((m) => ({ ...m, fecha: e.target.value }))} /></div>
                <div className="space-y-1"><Label htmlFor="v-hora">Hora</Label><Input id="v-hora" type="time" step={300} value={manual.hora} onChange={(e) => setManual((m) => ({ ...m, hora: e.target.value }))} /></div>
              </div>
            )}
            <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={forzar} onChange={(e) => setForzar(e.target.checked)} /> Poner la hora a mano (guardar igualmente)</label>
            <div className="flex gap-2">
              <Button size="sm" onClick={mover} disabled={accion.isPending}>{accion.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Guardar nueva hora</Button>
              <Button size="sm" variant="ghost" onClick={() => setMoviendo(false)}>Cancelar</Button>
            </div>
          </div>
        )}

        {puedeEditar && (
          <DialogFooter className="flex-wrap gap-2 sm:justify-start">
            {v.estado === "reservada" && !moviendo && (
              <Button variant="outline" onClick={() => setMoviendo(true)}><CalendarClock className="mr-1 h-4 w-4" /> Cambiar hora</Button>
            )}
            {v.estado === "reservada" && (
              <>
                <Button variant="outline" onClick={() => hacer({ accion: "editar", id: v.id, cambios: { estado: "hecha" } }, "Marcada como hecha.")}>Hecha</Button>
                <Button variant="outline" onClick={() => hacer({ accion: "editar", id: v.id, cambios: { estado: "no_presentado" } }, "Marcada: el cliente no estaba.")}>No estaba</Button>
                <Button
                  variant="destructive"
                  onClick={async () => {
                    const motivo = window.prompt("¿Cancelar esta visita? Se quitará de Google Calendar. Motivo (opcional):");
                    if (motivo === null) return;
                    if (await hacer({ accion: "editar", id: v.id, cambios: { estado: "cancelada", motivo } }, "Visita cancelada. Avisa al cliente.")) onCerrar();
                  }}
                >
                  Cancelar visita
                </Button>
              </>
            )}
            {v.estado !== "reservada" && v.estado !== "cancelada" && (
              <Button variant="outline" onClick={() => hacer({ accion: "editar", id: v.id, cambios: { estado: "reservada" }, forzar: true }, "Vuelve a estar reservada.")}>Volver a «reservada»</Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
