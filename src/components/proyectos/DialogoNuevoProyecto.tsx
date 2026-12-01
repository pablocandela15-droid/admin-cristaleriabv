import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useClientes, useGuardarCliente, useGuardarProyecto } from "@/hooks/useProyectos";
import { TIPOS_CLIENTE, TIPOS_TRABAJO, type TipoCliente } from "@/lib/proyectos/tipos";
import { Campo, Selector, leerNumero } from "./comunes";

/** Nuevo proyecto: nombre, cliente (uno de la lista o uno nuevo), tipo de trabajo y obra. */
export function DialogoNuevoProyecto({ onCerrar, onCreado }: { onCerrar: () => void; onCreado: (id: string) => void }) {
  const { data: clientes = [] } = useClientes();
  const guardarCliente = useGuardarCliente();
  const guardar = useGuardarProyecto();
  const [f, setF] = useState({ nombre: "", cliente_id: "", tipo_trabajo: "", direccion: "", poblacion: "", distancia_km: "" });
  const [nuevoCliente, setNuevoCliente] = useState({ nombre: "", telefono: "", tipo: "particular" as TipoCliente });
  const crearCliente = f.cliente_id === "__nuevo" || clientes.length === 0;
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function crear() {
    if (!f.nombre.trim()) return toast.error("Ponle un nombre al proyecto (por ejemplo «Mampara baño García»).");
    try {
      let clienteId = f.cliente_id;
      if (crearCliente) {
        if (!nuevoCliente.nombre.trim()) return toast.error("Pon el nombre del cliente.");
        const c = await guardarCliente.mutateAsync({ nombre: nuevoCliente.nombre.trim(), telefono: nuevoCliente.telefono || null, tipo: nuevoCliente.tipo });
        clienteId = c.id;
      }
      if (!clienteId) return toast.error("Elige el cliente.");
      const p = await guardar.mutateAsync({
        nombre: f.nombre.trim(), cliente_id: clienteId, tipo_trabajo: f.tipo_trabajo || null, direccion: f.direccion || null,
        poblacion: f.poblacion || null, distancia_km: leerNumero(f.distancia_km), estado: "cliente",
      });
      toast.success(`Proyecto ${p.numero} creado.`);
      onCreado(p.id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const ocupado = guardar.isPending || guardarCliente.isPending;
  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nuevo proyecto</DialogTitle>
          <DialogDescription>Empieza en «Selección de cliente». El resto se completa en su ficha.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo id="np-nombre" etiqueta="Nombre del proyecto" className="sm:col-span-2">
            <Input id="np-nombre" value={f.nombre} onChange={(e) => set("nombre")(e.target.value)} placeholder="Mampara baño García" />
          </Campo>
          <Campo id="np-cliente" etiqueta="Cliente" className="sm:col-span-2">
            <Selector id="np-cliente" value={crearCliente ? "__nuevo" : f.cliente_id} onChange={set("cliente_id")}>
              <option value="">Elige un cliente…</option>
              {clientes.filter((c) => c.activo).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              <option value="__nuevo">+ Cliente nuevo</option>
            </Selector>
          </Campo>
          {crearCliente && (
            <div className="grid gap-3 rounded-md bg-muted/40 p-3 sm:col-span-2 sm:grid-cols-2">
              <Campo id="np-cnombre" etiqueta="Nombre del cliente" className="sm:col-span-2">
                <Input id="np-cnombre" value={nuevoCliente.nombre} onChange={(e) => setNuevoCliente((c) => ({ ...c, nombre: e.target.value }))} />
              </Campo>
              <Campo id="np-ctel" etiqueta="Teléfono">
                <Input id="np-ctel" inputMode="tel" value={nuevoCliente.telefono} onChange={(e) => setNuevoCliente((c) => ({ ...c, telefono: e.target.value }))} />
              </Campo>
              <Campo id="np-ctipo" etiqueta="Tipo">
                <Selector id="np-ctipo" value={nuevoCliente.tipo} onChange={(v) => setNuevoCliente((c) => ({ ...c, tipo: v as TipoCliente }))}>
                  {TIPOS_CLIENTE.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
                </Selector>
              </Campo>
              <p className="text-xs text-muted-foreground sm:col-span-2">Sus descuentos y el resto de su ficha, en la pestaña Clientes.</p>
            </div>
          )}
          <Campo id="np-tipo" etiqueta="Tipo de trabajo">
            <Selector id="np-tipo" value={f.tipo_trabajo} onChange={set("tipo_trabajo")}>
              <option value="">Sin indicar</option>
              {TIPOS_TRABAJO.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
            </Selector>
          </Campo>
          <Campo id="np-km" etiqueta="Km desde el taller (ida)">
            <Input id="np-km" inputMode="decimal" value={f.distancia_km} onChange={(e) => set("distancia_km")(e.target.value)} placeholder="20" />
          </Campo>
          <Campo id="np-dir" etiqueta="Dirección de la obra" className="sm:col-span-2">
            <Input id="np-dir" value={f.direccion} onChange={(e) => set("direccion")(e.target.value)} />
          </Campo>
          <Campo id="np-pob" etiqueta="Población">
            <Input id="np-pob" value={f.poblacion} onChange={(e) => set("poblacion")(e.target.value)} />
          </Campo>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
          <Button onClick={crear} disabled={ocupado}>{ocupado && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Crear proyecto</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
