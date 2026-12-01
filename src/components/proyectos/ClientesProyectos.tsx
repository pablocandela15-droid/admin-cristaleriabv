import { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useBorrarCliente, useClientes, useGuardarCliente, useLineasTodas, useListaProyectos } from "@/hooks/useProyectos";
import { euros, totalesPresupuesto } from "@/lib/proyectos/calculos";
import { PARTIDAS, TIPOS_CLIENTE, etiquetaEstado, etiquetaTipoCliente, type Cliente, type TipoCliente } from "@/lib/proyectos/tipos";
import { cn } from "@/lib/utils";
import { Campo, Selector, leerNumero } from "./comunes";
import { confirmar } from "@/components/ui/confirmar";

/** Clientes: lista y ficha (datos, qué hace, descuento por tipo de partida, si se le cobra la visita y sus proyectos). */
export function ClientesProyectos({ puedeEditar, onAbrirProyecto }: { puedeEditar: boolean; onAbrirProyecto: (id: string) => void }) {
  const { data: clientes = [], isLoading } = useClientes();
  const { data: proyectos = [] } = useListaProyectos();
  const { data: lineas = [] } = useLineasTodas();
  const [texto, setTexto] = useState("");
  const [elegido, setElegido] = useState<string | null>(null);
  const [editar, setEditar] = useState<Cliente | "nuevo" | null>(null);
  const lista = clientes.filter((c) => !texto.trim() || [c.nombre, c.telefono ?? "", c.email ?? "", c.poblacion ?? ""].some((x) => x.toLowerCase().includes(texto.trim().toLowerCase())));
  const actual = clientes.find((c) => c.id === elegido) ?? lista[0];
  const proyectosDe = useMemo(() => proyectos.filter((p) => p.cliente_id === actual?.id), [proyectos, actual]);
  const baseDe = (id: string) => totalesPresupuesto(lineas.filter((l) => l.proyecto_id === id)).base;

  return (
    <div className="grid gap-3 md:grid-cols-[260px_1fr]">
      <div className="space-y-2">
        <div className="flex gap-1">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input aria-label="Buscar cliente" className="pl-8" placeholder="Buscar cliente" value={texto} onChange={(e) => setTexto(e.target.value)} />
          </div>
          {puedeEditar && <Button size="icon" aria-label="Nuevo cliente" onClick={() => setEditar("nuevo")}><Plus className="h-4 w-4" /></Button>}
        </div>
        {isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p> : lista.length === 0 ? (
          <p className="text-sm text-muted-foreground">{clientes.length ? "Ningún cliente coincide." : "Todavía no hay clientes."}</p>
        ) : (
          <ul className="max-h-[60vh] space-y-1 overflow-y-auto">
            {lista.map((c) => {
              const n = proyectos.filter((p) => p.cliente_id === c.id).length;
              return (
                <li key={c.id}>
                  <button type="button" onClick={() => setElegido(c.id)}
                    className={cn("w-full rounded-md border px-3 py-2 text-left text-sm", actual?.id === c.id ? "border-primary bg-primary/10" : "hover:bg-muted/50", !c.activo && "opacity-60")}>
                    <span className="block truncate font-medium">{c.nombre}</span>
                    <span className="block text-xs text-muted-foreground">{etiquetaTipoCliente(c.tipo)} · {n} {n === 1 ? "proyecto" : "proyectos"}{!c.activo ? " · desactivado" : ""}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {actual ? (
        <div className="space-y-3 rounded-md border p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{actual.nombre}</h2>
            <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium">{etiquetaTipoCliente(actual.tipo)}</span>
            {puedeEditar && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setEditar(actual)}>Editar ficha</Button>}
          </div>
          <dl className="grid gap-1 text-sm sm:grid-cols-2">
            <div><dt className="inline text-muted-foreground">Contacto: </dt><dd className="inline">{[actual.telefono, actual.email].filter(Boolean).join(" · ") || "—"}</dd></div>
            <div><dt className="inline text-muted-foreground">NIF: </dt><dd className="inline">{actual.nif || "—"}</dd></div>
            <div><dt className="inline text-muted-foreground">Dirección: </dt><dd className="inline">{[actual.direccion, actual.poblacion].filter(Boolean).join(", ") || "—"}</dd></div>
            <div><dt className="inline text-muted-foreground">Pago: </dt><dd className="inline">{actual.condiciones_pago || "—"}</dd></div>
            <div><dt className="inline text-muted-foreground">Cobro de visita y presupuesto: </dt><dd className="inline">{actual.cobra_visita ? "Sí" : "No"}</dd></div>
          </dl>
          {actual.que_hace && <div><h3 className="text-sm font-medium">Qué hace</h3><p className="whitespace-pre-line text-sm">{actual.que_hace}</p></div>}
          <div>
            <h3 className="text-sm font-medium">Descuento por tipo de trabajo</h3>
            <p className="text-sm">
              {PARTIDAS.map((p) => `${p.etiqueta} ${actual.descuentos?.[p.valor] ?? 0} %`).join(" · ")}
            </p>
          </div>
          <div>
            <h3 className="text-sm font-medium">Proyectos</h3>
            {proyectosDe.length === 0 ? <p className="text-sm text-muted-foreground">Ninguno todavía.</p> : (
              <ul className="divide-y text-sm">
                {proyectosDe.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => onAbrirProyecto(p.id)}>{p.nombre}</button>
                    <span className="text-muted-foreground">{p.numero} · {etiquetaEstado(p.estado)}</span>
                    <span className="ml-auto">{euros(baseDe(p.id))}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {actual.notas && <p className="whitespace-pre-line text-sm text-muted-foreground">{actual.notas}</p>}
        </div>
      ) : (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Crea tu primer cliente con el botón +.</p>
      )}
      {editar && <DialogoCliente cliente={editar === "nuevo" ? undefined : editar} onCerrar={() => setEditar(null)} onGuardado={(c) => { setElegido(c.id); setEditar(null); }} />}
    </div>
  );
}

function DialogoCliente({ cliente, onCerrar, onGuardado }: { cliente?: Cliente; onCerrar: () => void; onGuardado: (c: Cliente) => void }) {
  const guardar = useGuardarCliente();
  const borrar = useBorrarCliente();
  const [f, setF] = useState({
    nombre: cliente?.nombre ?? "", nif: cliente?.nif ?? "", telefono: cliente?.telefono ?? "", email: cliente?.email ?? "",
    direccion: cliente?.direccion ?? "", poblacion: cliente?.poblacion ?? "", tipo: (cliente?.tipo ?? "particular") as TipoCliente,
    que_hace: cliente?.que_hace ?? "", condiciones_pago: cliente?.condiciones_pago ?? "", origen: cliente?.origen ?? "",
    cobra_visita: cliente?.cobra_visita ?? true, notas: cliente?.notas ?? "", activo: cliente?.activo ?? true,
  });
  const [dtos, setDtos] = useState<Record<string, string>>(() => Object.fromEntries(PARTIDAS.map((p) => [p.valor, String(cliente?.descuentos?.[p.valor] ?? "")])));
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function guardarCliente() {
    if (!f.nombre.trim()) return toast.error("Pon el nombre del cliente.");
    const descuentos: Record<string, number> = {};
    for (const [k, v] of Object.entries(dtos)) {
      const n = leerNumero(v);
      if (n < 0 || n > 100) return toast.error("Los descuentos van de 0 a 100 %.");
      if (n > 0) descuentos[k] = n;
    }
    try {
      const c = await guardar.mutateAsync({
        id: cliente?.id, nombre: f.nombre.trim(), nif: f.nif || null, telefono: f.telefono || null, email: f.email || null,
        direccion: f.direccion || null, poblacion: f.poblacion || null, tipo: f.tipo, que_hace: f.que_hace || null,
        condiciones_pago: f.condiciones_pago || null, origen: (f.origen || null) as Cliente["origen"], cobra_visita: f.cobra_visita,
        notas: f.notas || null, activo: f.activo, descuentos,
      });
      toast.success("Cliente guardado.");
      onGuardado(c);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function borrarCliente() {
    if (!cliente || !(await confirmar({ titulo: `Borrar a ${cliente.nombre}`, descripcion: "Si tiene proyectos no se puede: desactívalo.", accion: "Borrar" }))) return;
    try {
      await borrar.mutateAsync(cliente.id);
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{cliente ? "Ficha del cliente" : "Nuevo cliente"}</DialogTitle>
          <DialogDescription>Sus descuentos se aplican solos en el presupuesto, en las partes de cada tipo.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo id="dc-nombre" etiqueta="Nombre o razón social" className="sm:col-span-2"><Input id="dc-nombre" value={f.nombre} onChange={(e) => set("nombre")(e.target.value)} /></Campo>
          <Campo id="dc-tipo" etiqueta="Tipo">
            <Selector id="dc-tipo" value={f.tipo} onChange={(v) => setF((x) => ({ ...x, tipo: v as TipoCliente }))}>
              {TIPOS_CLIENTE.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
            </Selector>
          </Campo>
          <Campo id="dc-nif" etiqueta="NIF / CIF"><Input id="dc-nif" value={f.nif} onChange={(e) => set("nif")(e.target.value)} /></Campo>
          <Campo id="dc-tel" etiqueta="Teléfono"><Input id="dc-tel" inputMode="tel" value={f.telefono} onChange={(e) => set("telefono")(e.target.value)} /></Campo>
          <Campo id="dc-email" etiqueta="Email"><Input id="dc-email" type="email" value={f.email} onChange={(e) => set("email")(e.target.value)} /></Campo>
          <Campo id="dc-dir" etiqueta="Dirección"><Input id="dc-dir" value={f.direccion} onChange={(e) => set("direccion")(e.target.value)} /></Campo>
          <Campo id="dc-pob" etiqueta="Población"><Input id="dc-pob" value={f.poblacion} onChange={(e) => set("poblacion")(e.target.value)} /></Campo>
          <Campo id="dc-pago" etiqueta="Condiciones de pago"><Input id="dc-pago" value={f.condiciones_pago} onChange={(e) => set("condiciones_pago")(e.target.value)} placeholder="30 días, al contado…" /></Campo>
          <Campo id="dc-origen" etiqueta="Cómo llegó">
            <Selector id="dc-origen" value={f.origen} onChange={set("origen")}>
              <option value="">Sin indicar</option><option value="web">Web</option><option value="recomendacion">Recomendación</option>
              <option value="recurrente">Recurrente</option><option value="otro">Otro</option>
            </Selector>
          </Campo>
          <Campo id="dc-que" etiqueta="Qué hace (qué suele pedir)" className="sm:col-span-2"><Textarea id="dc-que" rows={3} value={f.que_hace} onChange={(e) => set("que_hace")(e.target.value)} /></Campo>
          <fieldset className="grid grid-cols-2 gap-2 rounded-md border p-3 sm:col-span-2 sm:grid-cols-5">
            <legend className="px-1 text-sm font-medium">Descuento por tipo de trabajo (%)</legend>
            {PARTIDAS.map((p) => (
              <Campo key={p.valor} id={`dc-dto-${p.valor}`} etiqueta={<span className="text-xs">{p.etiqueta}</span>}>
                <Input id={`dc-dto-${p.valor}`} inputMode="decimal" placeholder="0" value={dtos[p.valor]} onChange={(e) => setDtos((d) => ({ ...d, [p.valor]: e.target.value }))} />
              </Campo>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={f.cobra_visita} onChange={(e) => setF((x) => ({ ...x, cobra_visita: e.target.checked }))} />
            Se le cobra la visita y el presupuesto (se descuenta del precio final si acepta)
          </label>
          <Campo id="dc-notas" etiqueta="Notas" className="sm:col-span-2"><Textarea id="dc-notas" rows={2} value={f.notas} onChange={(e) => set("notas")(e.target.value)} /></Campo>
          {cliente && (
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={f.activo} onChange={(e) => setF((x) => ({ ...x, activo: e.target.checked }))} /> Activo (los desactivados no salen al crear proyectos)
            </label>
          )}
        </div>
        <DialogFooter className="gap-2">
          {cliente && <Button variant="ghost" className="mr-auto text-destructive" onClick={borrarCliente} disabled={borrar.isPending}>Borrar</Button>}
          <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
          <Button onClick={guardarCliente} disabled={guardar.isPending}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
