import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useCrearProveedor, useGuardarPresupuestoProveedor, useProveedoresProyectos } from "@/hooks/useProyectos";
import { euros, redondear } from "@/lib/proyectos/calculos";
import { TIPOS_TRABAJO, type LineaProveedor, type PresupuestoProveedor, type Proyecto } from "@/lib/proyectos/tipos";
import { Campo, Selector, leerNumero } from "./comunes";

type FilaLinea = { ref: string; descripcion: string; cantidad: string; unidad: string; importe: string };
const NUEVO = "__nuevo__";
const filaVacia = (): FilaLinea => ({ ref: "", descripcion: "", cantidad: "", unidad: "m2", importe: "" });

/** Alta o cambio de un presupuesto de proveedor, con sus líneas. */
export function DialogoPresupuestoProveedor({ proyecto, presupuesto: x, onCerrar }: { proyecto: Proyecto; presupuesto: PresupuestoProveedor | null; onCerrar: () => void }) {
  const { data: proveedores = [] } = useProveedoresProyectos();
  const guardar = useGuardarPresupuestoProveedor();
  const crearProveedor = useCrearProveedor();
  const [f, setF] = useState(() => ({
    proveedor_id: x ? String(x.proveedor_id) : "",
    proveedor_nuevo: "",
    partida: x?.partida ?? proyecto.tipo_trabajo ?? "vidrio",
    numero: x?.numero ?? "",
    fecha: x?.fecha ?? "",
    validez_dias: x?.validez_dias != null ? String(x.validez_dias) : "",
    condiciones: x?.condiciones ?? "",
    base: x ? String(x.base) : "",
    iva_pct: String(x?.iva_pct ?? 21),
    notas: x?.notas ?? "",
  }));
  const [lineas, setLineas] = useState<FilaLinea[]>(() =>
    x?.lineas.length
      ? x.lineas.map((l) => ({ ref: l.ref ?? "", descripcion: l.descripcion, cantidad: l.cantidad != null ? String(l.cantidad) : "", unidad: l.unidad ?? "", importe: l.importe != null ? String(l.importe) : "" }))
      : [filaVacia()],
  );
  const set = (k: keyof typeof f) => (v: string) => setF((a) => ({ ...a, [k]: v }));
  const setLinea = (i: number, k: keyof FilaLinea, v: string) => setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const suma = redondear(lineas.reduce((s, l) => s + leerNumero(l.importe), 0));
  const ocupado = guardar.isPending || crearProveedor.isPending;

  async function enviar() {
    const validas = lineas.filter((l) => l.descripcion.trim() || l.ref.trim() || l.importe.trim());
    if (validas.some((l) => !l.descripcion.trim())) return toast.error("Cada línea necesita una descripción.");
    if (f.proveedor_id === NUEVO ? f.proveedor_nuevo.trim().length < 2 : !f.proveedor_id) return toast.error("Elige el proveedor (o escribe el nombre del nuevo).");
    const base = f.base.trim() ? leerNumero(f.base) : suma;
    try {
      const proveedorId = f.proveedor_id === NUEVO ? await crearProveedor.mutateAsync(f.proveedor_nuevo.trim()) : Number(f.proveedor_id);
      const filas: LineaProveedor[] = validas.map((l) => ({
        ref: l.ref.trim() || null,
        descripcion: l.descripcion.trim(),
        cantidad: l.cantidad.trim() ? leerNumero(l.cantidad) : null,
        unidad: l.unidad.trim() || null,
        importe: l.importe.trim() ? leerNumero(l.importe) : null,
      }));
      const iva = Number(f.iva_pct);
      await guardar.mutateAsync({
        id: x?.id, proyecto_id: proyecto.id, proveedor_id: proveedorId, partida: f.partida, numero: f.numero.trim() || null,
        fecha: f.fecha || null, validez_dias: f.validez_dias.trim() ? Math.round(leerNumero(f.validez_dias)) : null,
        condiciones: f.condiciones.trim() || null, base, iva_pct: iva, total: redondear(base * (1 + iva / 100)), lineas: filas, notas: f.notas.trim() || null,
      });
      toast.success("Presupuesto de proveedor guardado.");
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{x ? "Cambiar" : "Añadir"} presupuesto de proveedor</DialogTitle>
          <DialogDescription>Copia las líneas tal como vienen en el papel; usa la misma referencia (V1, PV2…) en todos los proveedores para compararlas.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo id="pp-prov" etiqueta="Proveedor" className="sm:col-span-2">
            <Selector id="pp-prov" value={f.proveedor_id} onChange={set("proveedor_id")}>
              <option value="">Elige…</option>
              {proveedores.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              <option value={NUEVO}>+ Proveedor nuevo…</option>
            </Selector>
          </Campo>
          <Campo id="pp-partida" etiqueta="Partida">
            <Selector id="pp-partida" value={f.partida} onChange={set("partida")}>
              {TIPOS_TRABAJO.map((p) => <option key={p.valor} value={p.valor}>{p.etiqueta}</option>)}
            </Selector>
          </Campo>
          {f.proveedor_id === NUEVO && (
            <Campo id="pp-prov-nuevo" etiqueta="Nombre del proveedor nuevo" className="sm:col-span-3">
              <Input id="pp-prov-nuevo" autoFocus value={f.proveedor_nuevo} onChange={(e) => set("proveedor_nuevo")(e.target.value)} />
            </Campo>
          )}
          <Campo id="pp-num" etiqueta="Nº de presupuesto"><Input id="pp-num" value={f.numero} onChange={(e) => set("numero")(e.target.value)} /></Campo>
          <Campo id="pp-fecha" etiqueta="Fecha"><Input id="pp-fecha" type="date" value={f.fecha} onChange={(e) => set("fecha")(e.target.value)} /></Campo>
          <Campo id="pp-validez" etiqueta="Validez (días)"><Input id="pp-validez" inputMode="numeric" value={f.validez_dias} onChange={(e) => set("validez_dias")(e.target.value)} /></Campo>
          <Campo id="pp-cond" etiqueta="Condiciones (pago, portes, plazo…)" className="sm:col-span-3">
            <Input id="pp-cond" value={f.condiciones} onChange={(e) => set("condiciones")(e.target.value)} />
          </Campo>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Líneas</legend>
          <div className="hidden grid-cols-[5rem_1fr_5rem_4rem_6rem_2rem] gap-2 text-xs text-muted-foreground sm:grid">
            <span>Ref.</span><span>Descripción</span><span>Cantidad</span><span>Unidad</span><span>Importe €</span><span />
          </div>
          {lineas.map((l, i) => (
            <div key={i} className="grid grid-cols-[5rem_1fr] gap-2 sm:grid-cols-[5rem_1fr_5rem_4rem_6rem_2rem]">
              <Input aria-label={`Referencia de la línea ${i + 1}`} value={l.ref} onChange={(e) => setLinea(i, "ref", e.target.value)} placeholder="V1" />
              <Input aria-label={`Descripción de la línea ${i + 1}`} value={l.descripcion} onChange={(e) => setLinea(i, "descripcion", e.target.value)} />
              <Input aria-label={`Cantidad de la línea ${i + 1}`} inputMode="decimal" value={l.cantidad} onChange={(e) => setLinea(i, "cantidad", e.target.value)} />
              <Input aria-label={`Unidad de la línea ${i + 1}`} value={l.unidad} onChange={(e) => setLinea(i, "unidad", e.target.value)} />
              <Input aria-label={`Importe de la línea ${i + 1}`} inputMode="decimal" value={l.importe} onChange={(e) => setLinea(i, "importe", e.target.value)} />
              <Button type="button" size="icon" variant="ghost" aria-label={`Quitar la línea ${i + 1}`} onClick={() => setLineas((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [filaVacia()]))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => setLineas((ls) => [...ls, filaVacia()])}><Plus className="mr-1 h-4 w-4" />Añadir línea</Button>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-3">
          <Campo id="pp-base" etiqueta="Base sin IVA (€)" ayuda={<>Suma de las líneas: {euros(suma)}{suma > 0 && <> · <button type="button" className="underline" onClick={() => set("base")(String(suma))}>usar</button></>}</>}>
            <Input id="pp-base" inputMode="decimal" value={f.base} onChange={(e) => set("base")(e.target.value)} placeholder={String(suma)} />
          </Campo>
          <Campo id="pp-iva" etiqueta="IVA">
            <Selector id="pp-iva" value={f.iva_pct} onChange={set("iva_pct")}>
              <option value="21">21 %</option><option value="10">10 %</option><option value="0">0 %</option>
            </Selector>
          </Campo>
          <Campo id="pp-total" etiqueta="Total con IVA">
            <p className="flex h-10 items-center text-sm tabular-nums">{euros(redondear((f.base.trim() ? leerNumero(f.base) : suma) * (1 + Number(f.iva_pct) / 100)))}</p>
          </Campo>
          <Campo id="pp-notas" etiqueta="Notas" className="sm:col-span-3">
            <Textarea id="pp-notas" rows={2} value={f.notas} onChange={(e) => set("notas")(e.target.value)} />
          </Campo>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
          <Button onClick={enviar} disabled={ocupado}>{ocupado && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
