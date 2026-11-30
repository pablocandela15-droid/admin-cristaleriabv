import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fechaLarga, useAccionVisitas, useConfigVisitas } from "@/hooks/useVisitas";
import { SelectorHueco, type Hueco } from "./SelectorHueco";

/** Apuntar una visita desde el panel (por ejemplo, un cliente que llama). Se puede forzar fuera de las franjas. */
export function DialogoNuevaVisita({ onCerrar }: { onCerrar: () => void }) {
  const { data: config } = useConfigVisitas();
  const crear = useAccionVisitas<{ referencia: string; google: string }>();
  const [f, setF] = useState({ nombre: "", telefono: "", email: "", direccion: "", poblacion: "", tipo: "", notas: "", notas_internas: "" });
  const [hueco, setHueco] = useState<Hueco | null>(null);
  const [forzar, setForzar] = useState(false);
  const [manual, setManual] = useState({ fecha: "", hora: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const tipo = f.tipo || config?.tipos[0]?.clave || "";

  async function guardar() {
    const cuando = forzar ? manual : hueco;
    if (!cuando?.fecha || !cuando.hora) {
      toast.error(forzar ? "Pon el día y la hora." : "Busca las horas libres y elige una.");
      return;
    }
    try {
      const r = await crear.mutateAsync({
        accion: "crear", ...f, tipo, email: f.email || null, fecha: cuando.fecha, hora: cuando.hora, forzar,
      });
      toast.success(`Visita ${r.referencia} apuntada${r.google === "ok" ? " y añadida a Google Calendar" : ""}.`);
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Apuntar visita técnica</DialogTitle>
          <DialogDescription>Para un cliente que llama o escribe. Se guarda en la agenda y en Google Calendar.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="nv-nombre">Nombre</Label><Input id="nv-nombre" value={f.nombre} onChange={set("nombre")} /></div>
          <div className="space-y-1"><Label htmlFor="nv-tel">Teléfono</Label><Input id="nv-tel" inputMode="tel" value={f.telefono} onChange={set("telefono")} /></div>
          <div className="space-y-1"><Label htmlFor="nv-email">Email (opcional)</Label><Input id="nv-email" type="email" value={f.email} onChange={set("email")} /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="nv-dir">Dirección (calle y número)</Label><Input id="nv-dir" value={f.direccion} onChange={set("direccion")} /></div>
          <div className="space-y-1"><Label htmlFor="nv-pob">Población</Label><Input id="nv-pob" value={f.poblacion} onChange={set("poblacion")} /></div>
          <div className="space-y-1">
            <Label htmlFor="nv-tipo">Tipo de visita</Label>
            <select id="nv-tipo" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={tipo} onChange={set("tipo")}>
              {(config?.tipos ?? []).map((t) => <option key={t.clave} value={t.clave}>{t.nombre} ({t.minutos} min)</option>)}
            </select>
          </div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="nv-notas">Notas (salen en el calendario)</Label><Textarea id="nv-notas" rows={2} value={f.notas} onChange={set("notas")} /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="nv-int">Notas internas</Label><Textarea id="nv-int" rows={2} value={f.notas_internas} onChange={set("notas_internas")} /></div>
        </div>
        <div className="space-y-2 rounded-md bg-muted/40 p-3">
          {!forzar ? (
            <>
              <SelectorHueco direccion={f.direccion} poblacion={f.poblacion} tipo={tipo} valor={hueco} onElegir={setHueco} />
              {hueco && <p className="text-sm font-medium">Elegido: {fechaLarga(hueco.fecha)} a las {hueco.hora}</p>}
            </>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="nv-fecha">Día</Label><Input id="nv-fecha" type="date" value={manual.fecha} onChange={(e) => setManual((m) => ({ ...m, fecha: e.target.value }))} /></div>
              <div className="space-y-1"><Label htmlFor="nv-hora">Hora</Label><Input id="nv-hora" type="time" step={300} value={manual.hora} onChange={(e) => setManual((m) => ({ ...m, hora: e.target.value }))} /></div>
            </div>
          )}
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={forzar} onChange={(e) => setForzar(e.target.checked)} />
            Poner a mano el día y la hora (fuera de franja o encima de otra visita)
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
          <Button onClick={guardar} disabled={crear.isPending}>
            {crear.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Guardar visita
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
