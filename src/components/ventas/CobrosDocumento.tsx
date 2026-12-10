import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { confirmar } from "@/components/ui/confirmar";
import { Campo, Selector, leerNumero } from "@/components/proyectos/comunes";
import { useBorrarCobro, useFormasPago, useGuardarCobro } from "@/hooks/useVentas";
import { euros, fechaCorta, hoy } from "@/lib/ventas/calculos";
import type { CobroVenta, DocumentoVenta } from "@/lib/ventas/tipos";

/** Cobros de una factura emitida o de un albarán: lo cobrado, lo que falta y el alta de un cobro (o una devolución, en negativo). */
export function CobrosDocumento({ documento: d, cobros, puedeEditar }: { documento: DocumentoVenta; cobros: CobroVenta[]; puedeEditar: boolean }) {
  const { data: formas = [] } = useFormasPago();
  const guardar = useGuardarCobro();
  const borrar = useBorrarCobro();
  const pendiente = Math.round((d.total - d.cobrado) * 100) / 100;
  const [nuevo, setNuevo] = useState<{ fecha: string; importe: string; concepto: string; forma_pago_id: string } | null>(null);
  const nombreForma = (id: string | null) => formas.find((f) => f.id === id)?.descripcion ?? "";

  const abrir = () => setNuevo({ fecha: hoy(), importe: pendiente !== 0 ? String(pendiente).replace(".", ",") : "", concepto: "", forma_pago_id: d.forma_pago_id ?? "" });

  async function anadir() {
    if (!nuevo) return;
    const importe = Math.round(leerNumero(nuevo.importe) * 100) / 100;
    if (!importe) { toast.error("Pon el importe cobrado (en negativo si es una devolución)."); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nuevo.fecha)) { toast.error("Pon la fecha del cobro."); return; }
    try {
      await guardar.mutateAsync({ documento_id: d.id, fecha: nuevo.fecha, importe, concepto: nuevo.concepto.trim() || null, forma_pago_id: nuevo.forma_pago_id || null });
      toast.success(importe < 0 ? "Devolución apuntada." : "Cobro apuntado.");
      setNuevo(null);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function quitar(c: CobroVenta) {
    if (!(await confirmar({ titulo: "Quitar este cobro", descripcion: `${fechaCorta(c.fecha)} · ${euros(c.importe)}. El documento volverá a quedar pendiente por ese importe.`, accion: "Quitar" }))) return;
    try {
      await borrar.mutateAsync(c.id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <section className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 className="text-sm font-medium">Cobros</h3>
        <p className="text-sm text-muted-foreground">
          Cobrado <span className="font-medium text-foreground tabular-nums">{euros(d.cobrado)}</span> de {euros(d.total)}
          {pendiente !== 0 && <> · falta <span className="font-medium text-foreground tabular-nums">{euros(pendiente)}</span></>}
        </p>
        {puedeEditar && !nuevo && <Button size="sm" variant="outline" className="ml-auto" onClick={abrir}><Plus />Apuntar cobro</Button>}
      </div>

      {cobros.length > 0 && (
        <ul className="divide-y text-sm">
          {cobros.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
              <span className="w-20 tabular-nums">{fechaCorta(c.fecha)}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{[c.concepto, nombreForma(c.forma_pago_id), c.importe < 0 ? "Devolución" : null].filter(Boolean).join(" · ") || "Cobro"}</span>
              <span className="tabular-nums">{euros(c.importe)}</span>
              {puedeEditar && (
                <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label={`Quitar el cobro del ${fechaCorta(c.fecha)}`} onClick={() => quitar(c)} disabled={borrar.isPending}><Trash2 /></Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {cobros.length === 0 && !nuevo && <p className="text-sm text-muted-foreground">Sin cobros apuntados.</p>}

      {nuevo && (
        <div className="grid items-end gap-2 sm:grid-cols-12">
          <Campo id="co-fecha" etiqueta="Fecha" className="sm:col-span-2"><Input id="co-fecha" type="date" value={nuevo.fecha} onChange={(e) => setNuevo({ ...nuevo, fecha: e.target.value })} /></Campo>
          <Campo id="co-importe" etiqueta="Importe" className="sm:col-span-2"><Input id="co-importe" inputMode="decimal" className="text-right" value={nuevo.importe} onChange={(e) => setNuevo({ ...nuevo, importe: e.target.value })} /></Campo>
          <Campo id="co-forma" etiqueta="Forma de pago" className="sm:col-span-3">
            <Selector id="co-forma" value={nuevo.forma_pago_id} onChange={(v) => setNuevo({ ...nuevo, forma_pago_id: v })}>
              <option value="">Sin indicar</option>
              {formas.filter((f) => f.activo || f.id === nuevo.forma_pago_id).map((f) => <option key={f.id} value={f.id}>{f.descripcion}</option>)}
            </Selector>
          </Campo>
          <Campo id="co-concepto" etiqueta="Concepto" className="sm:col-span-3"><Input id="co-concepto" value={nuevo.concepto} onChange={(e) => setNuevo({ ...nuevo, concepto: e.target.value })} /></Campo>
          <div className="flex gap-2 sm:col-span-2">
            <Button className="flex-1" onClick={anadir} disabled={guardar.isPending}>Apuntar</Button>
            <Button variant="ghost" onClick={() => setNuevo(null)}>Cancelar</Button>
          </div>
        </div>
      )}
    </section>
  );
}
