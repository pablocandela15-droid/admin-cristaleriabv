import { useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useBorrarProyecto, useClientes, useConfigProyectos, useGuardarCliente, useGuardarProyecto, useLineas } from "@/hooks/useProyectos";
import type { CampoPendiente } from "@/lib/proyectos/pasos";
import { cobroVisita, euros, precioViaje, resumenCostes } from "@/lib/proyectos/calculos";
import { COMPLEJIDADES, CONFIG_POR_DEFECTO, TIPOS_TRABAJO, type Cliente, type Complejidad, type IvaPct, type Proyecto } from "@/lib/proyectos/tipos";
import { cn } from "@/lib/utils";
import { Campo, Selector, leerNumero, tono } from "./comunes";
import { confirmar } from "@/components/ui/confirmar";

const texto = (v: string | null | undefined) => v ?? "";

/** Control donde se rellena cada cosa que pide el paso (para llevar el cursor a él). */
const ID_CAMPO: Record<CampoPendiente, string> = {
  contacto_cliente: "rp-cli-tel", fecha_visita: "rp-visita", distancia_km: "rp-km", fecha_fin: "rp-fin",
};
const RESALTE = "border-amber-500 ring-2 ring-amber-300 dark:border-amber-500 dark:ring-amber-700";
const Falta = () => <span className="ml-1 rounded bg-amber-100 px-1 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">Falta</span>;

export function ResumenProyecto({ proyecto: p, puedeEditar, onBorrado, marcados, enfocar }: {
  proyecto: Proyecto; puedeEditar: boolean; onBorrado: () => void;
  /** Lo que pide el paso actual y no está: se resalta. */
  marcados?: ReadonlySet<CampoPendiente>;
  /** Campo pulsado en «Falta» (n cambia en cada pulsación): se lleva el cursor a él. */
  enfocar?: { campo: CampoPendiente; n: number } | null;
}) {
  const { data: clientes = [] } = useClientes();
  const { data: config = CONFIG_POR_DEFECTO } = useConfigProyectos();
  const { data: lineas = [] } = useLineas(p.id);
  const guardar = useGuardarProyecto();
  const borrar = useBorrarProyecto();
  const [f, setF] = useState(() => aFormulario(p));
  useEffect(() => setF(aFormulario(p)), [p]);
  const set = (k: keyof ReturnType<typeof aFormulario>) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const cliente = clientes.find((c) => c.id === f.cliente_id);
  const sugerido = cobroVisita(leerNumero(f.distancia_km), (f.complejidad || null) as Complejidad | null, config);
  const falta = (c: CampoPendiente) => marcados?.has(c) ?? false;
  useEffect(() => {
    if (!enfocar) return;
    // Tras cambiar de pestaña el campo tarda un momento en estar en pantalla.
    const t = window.setTimeout(() => {
      const el = document.getElementById(ID_CAMPO[enfocar.campo]);
      el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
      el?.focus();
    }, 50);
    return () => window.clearTimeout(t);
  }, [enfocar]);
  const cifras = resumenCostes({ lineas, horas: [], facturas: [], viajesReales: 0, distanciaKm: p.distancia_km, config });

  async function guardarCambios() {
    if (!f.nombre.trim()) return toast.error("El proyecto necesita un nombre.");
    try {
      await guardar.mutateAsync({
        id: p.id, nombre: f.nombre.trim(), cliente_id: f.cliente_id, tipo_trabajo: f.tipo_trabajo || null,
        direccion: f.direccion || null, poblacion: f.poblacion || null,
        distancia_km: leerNumero(f.distancia_km), fecha_visita: f.fecha_visita || null, fecha_entrega: f.fecha_entrega || null,
        fecha_fin: f.fecha_fin || null, responsable: f.responsable || null, notas: f.notas || null,
        complejidad: (f.complejidad || null) as Complejidad | null, visita_cobrada: leerNumero(f.visita_cobrada),
        visita_iva_pct: Number(f.visita_iva_pct) as IvaPct, validez_dias: Math.max(1, Math.round(leerNumero(f.validez_dias)) || 30),
      });
      toast.success("Proyecto guardado.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function borrarProyecto() {
    if (!(await confirmar({ titulo: `Borrar el proyecto ${p.numero}`, descripcion: "Se borran su presupuesto, sus horas y sus asignaciones de facturas (las facturas no).", accion: "Borrar proyecto" }))) return;
    try {
      await borrar.mutateAsync(p.id);
      toast.success("Proyecto borrado.");
      onBorrado();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const ro = !puedeEditar;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <div className="grid content-start gap-3 sm:grid-cols-2">
        <Campo id="rp-nombre" etiqueta="Nombre">
          <Input id="rp-nombre" disabled={ro} value={f.nombre} onChange={(e) => set("nombre")(e.target.value)} />
        </Campo>
        <Campo id="rp-cliente" etiqueta="Cliente">
          <Selector id="rp-cliente" disabled={ro} value={f.cliente_id} onChange={set("cliente_id")}>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </Selector>
        </Campo>
        <Campo id="rp-tipo" etiqueta="Tipo de trabajo">
          <Selector id="rp-tipo" disabled={ro} value={f.tipo_trabajo} onChange={set("tipo_trabajo")}>
            <option value="">Sin indicar</option>
            {TIPOS_TRABAJO.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
          </Selector>
        </Campo>
        <Campo id="rp-resp" etiqueta="Responsable">
          <Input id="rp-resp" disabled={ro} value={f.responsable} onChange={(e) => set("responsable")(e.target.value)} />
        </Campo>
        <Campo id="rp-dir" etiqueta="Dirección de la obra" className="sm:col-span-2">
          <Input id="rp-dir" disabled={ro} value={f.direccion} onChange={(e) => set("direccion")(e.target.value)} />
        </Campo>
        <Campo id="rp-pob" etiqueta="Población">
          <Input id="rp-pob" disabled={ro} value={f.poblacion} onChange={(e) => set("poblacion")(e.target.value)} />
        </Campo>
        <Campo id="rp-km" etiqueta={<>Km desde el taller (ida){falta("distancia_km") && <Falta />}</>} ayuda={`Cada viaje: ${euros(precioViaje(leerNumero(f.distancia_km), config.euros_cada_10km))}`}>
          <Input id="rp-km" className={cn(falta("distancia_km") && RESALTE)} disabled={ro} inputMode="decimal" value={f.distancia_km} onChange={(e) => set("distancia_km")(e.target.value)} />
        </Campo>
        <Campo id="rp-visita" etiqueta={<>Visita técnica{falta("fecha_visita") && <Falta />}</>}><Input id="rp-visita" className={cn(falta("fecha_visita") && RESALTE)} type="date" disabled={ro} value={f.fecha_visita} onChange={(e) => set("fecha_visita")(e.target.value)} /></Campo>
        <Campo id="rp-entrega" etiqueta="Entrega o montaje previsto"><Input id="rp-entrega" type="date" disabled={ro} value={f.fecha_entrega} onChange={(e) => set("fecha_entrega")(e.target.value)} /></Campo>
        <Campo id="rp-fin" etiqueta={<>Terminado el{falta("fecha_fin") && <Falta />}</>}><Input id="rp-fin" className={cn(falta("fecha_fin") && RESALTE)} type="date" disabled={ro} value={f.fecha_fin} onChange={(e) => set("fecha_fin")(e.target.value)} /></Campo>
        <Campo id="rp-validez" etiqueta="Validez del presupuesto (días)"><Input id="rp-validez" inputMode="numeric" disabled={ro} value={f.validez_dias} onChange={(e) => set("validez_dias")(e.target.value)} /></Campo>

        <fieldset className="grid gap-3 rounded-md border p-3 sm:col-span-2 sm:grid-cols-3">
          <legend className="px-1 text-sm font-medium">Cobro de visita y presupuesto</legend>
          <p className="text-xs text-muted-foreground sm:col-span-3">
            Desplazamiento ({config.euros_cada_10km} € cada 10 km) + presupuesto según su complejidad. Si el cliente acepta, se descuenta del precio final.
            {cliente && !cliente.cobra_visita && <strong className="text-foreground"> A {cliente.nombre} no se le cobra la visita (ficha del cliente).</strong>}
          </p>
          <Campo id="rp-compl" etiqueta="Complejidad">
            <Selector id="rp-compl" disabled={ro} value={f.complejidad} onChange={set("complejidad")}>
              <option value="">Sin cobrar presupuesto</option>
              {COMPLEJIDADES.map((c) => <option key={c.valor} value={c.valor}>{c.etiqueta} ({euros(config.cobro_presupuesto[c.valor])})</option>)}
            </Selector>
          </Campo>
          <Campo id="rp-cobrado" etiqueta="Cobrado (sin IVA)" ayuda={sugerido > 0 ? `Sugerido: ${euros(sugerido)}` : undefined}>
            <div className="flex gap-1">
              <Input id="rp-cobrado" disabled={ro} inputMode="decimal" value={f.visita_cobrada} onChange={(e) => set("visita_cobrada")(e.target.value)} />
              {!ro && sugerido > 0 && <Button type="button" variant="outline" size="sm" className="h-10" onClick={() => set("visita_cobrada")(String(sugerido))}>Usar</Button>}
            </div>
          </Campo>
          <Campo id="rp-civa" etiqueta="IVA de lo cobrado">
            <Selector id="rp-civa" disabled={ro} value={f.visita_iva_pct} onChange={set("visita_iva_pct")}>
              <option value="21">21 %</option><option value="10">10 %</option><option value="0">0 %</option>
            </Selector>
          </Campo>
        </fieldset>

        <Campo id="rp-notas" etiqueta="Notas" className="sm:col-span-2">
          <Textarea id="rp-notas" rows={4} disabled={ro} value={f.notas} onChange={(e) => set("notas")(e.target.value)} />
        </Campo>
        {puedeEditar && (
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button onClick={guardarCambios} disabled={guardar.isPending}>{guardar.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Guardar</Button>
            <Button variant="ghost" className="ml-auto text-destructive" onClick={borrarProyecto} disabled={borrar.isPending}><Trash2 className="mr-1 h-4 w-4" />Borrar proyecto</Button>
          </div>
        )}
      </div>

      <aside className="space-y-3">
        <div className="rounded-md border p-3 text-sm">
          <h3 className="mb-2 font-medium">Cifras previstas (sin IVA)</h3>
          <dl className="space-y-1">
            <div className="flex justify-between"><dt>Precio al cliente</dt><dd className="font-medium">{euros(cifras.precio)}</dd></div>
            <div className="flex justify-between"><dt>Coste previsto</dt><dd>{euros(cifras.costePrevisto)}</dd></div>
            <div className="flex justify-between"><dt>Beneficio previsto</dt><dd className={`font-medium ${tono(cifras.precio ? cifras.beneficioPrevisto > 0 : null)}`}>{euros(cifras.beneficioPrevisto)}</dd></div>
          </dl>
        </div>
        {cliente && (
          <div className={cn("rounded-md border p-3 text-sm", falta("contacto_cliente") && RESALTE)}>
            <h3 className="mb-1 font-medium">{cliente.nombre}{falta("contacto_cliente") && <Falta />}</h3>
            {!cliente.telefono && !cliente.email && puedeEditar ? (
              <ContactoCliente cliente={cliente} />
            ) : (
              <p className="text-muted-foreground">{[cliente.telefono, cliente.email].filter(Boolean).join(" · ") || "Sin contacto apuntado"}</p>
            )}
            {cliente.que_hace && <p className="mt-1">{cliente.que_hace}</p>}
            {Object.keys(cliente.descuentos ?? {}).length > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">Descuentos: {Object.entries(cliente.descuentos).map(([k, v]) => `${k.replace("_", " ")} ${v} %`).join(", ")}</p>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

/** Apuntar el teléfono o el email del cliente sin salir del proyecto. */
function ContactoCliente({ cliente }: { cliente: Cliente }) {
  const guardar = useGuardarCliente();
  const [telefono, setTelefono] = useState("");
  const [email, setEmail] = useState("");
  async function enviar() {
    if (!telefono.trim() && !email.trim()) return toast.error("Apunta el teléfono o el email.");
    try {
      await guardar.mutateAsync({ id: cliente.id, nombre: cliente.nombre, telefono: telefono.trim() || null, email: email.trim() || null });
      toast.success("Contacto del cliente guardado.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground">Sin contacto apuntado. Apúntalo aquí:</p>
      <Input id="rp-cli-tel" aria-label="Teléfono del cliente" inputMode="tel" placeholder="Teléfono" value={telefono} onChange={(e) => setTelefono(e.target.value)} />
      <Input id="rp-cli-email" aria-label="Email del cliente" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <Button size="sm" onClick={enviar} disabled={guardar.isPending}>{guardar.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Guardar contacto</Button>
    </div>
  );
}

function aFormulario(p: Proyecto) {
  return {
    nombre: p.nombre, cliente_id: p.cliente_id, tipo_trabajo: texto(p.tipo_trabajo),
    direccion: texto(p.direccion), poblacion: texto(p.poblacion), distancia_km: String(p.distancia_km ?? 0), fecha_visita: texto(p.fecha_visita),
    fecha_entrega: texto(p.fecha_entrega), fecha_fin: texto(p.fecha_fin), responsable: texto(p.responsable), notas: texto(p.notas),
    complejidad: texto(p.complejidad), visita_cobrada: String(p.visita_cobrada ?? 0), visita_iva_pct: String(p.visita_iva_pct ?? 21),
    validez_dias: String(p.validez_dias ?? 30),
  };
}
