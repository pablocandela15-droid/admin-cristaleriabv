import { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useClientes, useConfigProyectos, useLineasTodas, useListaProyectos } from "@/hooks/useProyectos";
import { bajoMinimo, euros, totalesPresupuesto } from "@/lib/proyectos/calculos";
import { COLUMNAS, TIPOS_TRABAJO, columnaEstado, etiquetaEstado, etiquetaPartida, type ColumnaTablero, type LineaProyecto, type Proyecto } from "@/lib/proyectos/tipos";
import { cn } from "@/lib/utils";
import { Selector } from "./comunes";
import { DialogoNuevoProyecto } from "./DialogoNuevoProyecto";

const fecha = (iso: string | null) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString("es-ES", { day: "numeric", month: "numeric" }) : "");

/** Lo que importa de un proyecto en su tarjeta, según en qué paso está. */
function cifraTarjeta(p: Proyecto, lineas: LineaProyecto[], multMin: number): { texto: string; aviso?: boolean } {
  const col = columnaEstado(p.estado);
  const base = totalesPresupuesto(lineas).base;
  if (col === "en_curso") {
    if (p.estado === "esperando_material" && p.fecha_entrega) return { texto: `Material para el ${fecha(p.fecha_entrega)}` };
    if (p.fecha_entrega) return { texto: `Entrega el ${fecha(p.fecha_entrega)}` };
    return { texto: base ? `${euros(base)} sin IVA` : "Sin presupuesto" };
  }
  if (col === "hechos") return { texto: base ? `${euros(base)} sin IVA` : "Sin presupuesto" };
  if (col === "perdidos") return { texto: p.motivo_perdido || "Sin motivo apuntado" };
  if (p.fecha_visita && !lineas.length) return { texto: `Visita el ${fecha(p.fecha_visita)}` };
  if (!lineas.length) return { texto: "Sin presupuesto todavía" };
  const bajo = lineas.some((l) => bajoMinimo(l, multMin));
  return { texto: `${euros(base)} sin IVA${bajo ? ` · material bajo ×${multMin}` : ""}`, aviso: bajo };
}

export function TableroProyectos({ puedeEditar, onAbrir }: { puedeEditar: boolean; onAbrir: (id: string) => void }) {
  const { data: proyectos = [], isLoading } = useListaProyectos();
  const { data: clientes = [] } = useClientes();
  const { data: lineas = [] } = useLineasTodas();
  const { data: config } = useConfigProyectos();
  const [texto, setTexto] = useState("");
  const [tipo, setTipo] = useState("");
  const [cliente, setCliente] = useState("");
  const [verPerdidos, setVerPerdidos] = useState(false);
  const [nuevo, setNuevo] = useState(false);

  const nombreCliente = useMemo(() => new Map(clientes.map((c) => [c.id, c.nombre])), [clientes]);
  const lineasDe = useMemo(() => {
    const m = new Map<string, LineaProyecto[]>();
    for (const l of lineas) m.set(l.proyecto_id, [...(m.get(l.proyecto_id) ?? []), l]);
    return m;
  }, [lineas]);
  const filtrados = proyectos.filter((p) => {
    const t = texto.trim().toLowerCase();
    if (t && ![p.nombre, p.numero, nombreCliente.get(p.cliente_id) ?? "", p.direccion ?? "", p.poblacion ?? ""].some((x) => x.toLowerCase().includes(t))) return false;
    if (tipo && p.tipo_trabajo !== tipo) return false;
    if (cliente && p.cliente_id !== cliente) return false;
    return true;
  });
  const columnas = COLUMNAS.filter((c) => c.valor !== "perdidos" || verPerdidos);
  const porColumna = (c: ColumnaTablero) => filtrados.filter((p) => columnaEstado(p.estado) === c);
  const perdidos = porColumna("perdidos").length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Buscar proyecto" placeholder="Buscar proyecto, cliente u obra" className="pl-8" value={texto} onChange={(e) => setTexto(e.target.value)} />
        </div>
        <Selector value={tipo} onChange={setTipo} className="w-auto" id="filtro-tipo">
          <option value="">Tipo de trabajo</option>
          {TIPOS_TRABAJO.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
        </Selector>
        <Selector value={cliente} onChange={setCliente} className="w-auto max-w-[200px]" id="filtro-cliente">
          <option value="">Cliente</option>
          {clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </Selector>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground pointer-coarse:min-h-11">
          <input type="checkbox" className="h-4 w-4 accent-primary pointer-coarse:h-5 pointer-coarse:w-5" checked={verPerdidos} onChange={(e) => setVerPerdidos(e.target.checked)} /> Ver perdidos ({perdidos})
        </label>
        {puedeEditar && (
          <Button className="ml-auto" onClick={() => setNuevo(true)}>
            <Plus className="mr-1 h-4 w-4" /> Nuevo proyecto
          </Button>
        )}
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Cargando proyectos…</p>
      ) : (
        <div className={cn("grid gap-3", verPerdidos ? "md:grid-cols-2 xl:grid-cols-4" : "md:grid-cols-3")}>
          {columnas.map((c) => {
            const lista = porColumna(c.valor);
            return (
              <section key={c.valor} aria-label={c.etiqueta} className="min-w-0 space-y-2 rounded-lg bg-muted/30 p-2">
                <h2 className="px-1 text-sm font-semibold">{c.etiqueta} · {lista.length}</h2>
                {lista.length === 0 && <p className="px-1 py-3 text-xs text-muted-foreground">Ninguno.</p>}
                {lista.map((p) => {
                  const cifra = cifraTarjeta(p, lineasDe.get(p.id) ?? [], config?.multiplicador_minimo ?? 2);
                  return (
                    <button key={p.id} type="button" onClick={() => onAbrir(p.id)}
                      className="block w-full rounded-md border bg-card p-3 text-left shadow-sm transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-medium">{p.nombre}</span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">{p.numero}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {nombreCliente.get(p.cliente_id) ?? "Cliente"} · {etiquetaEstado(p.estado)}
                        {p.tipo_trabajo ? ` · ${etiquetaPartida(p.tipo_trabajo)}` : ""}
                      </span>
                      <span className={cn("mt-1 block text-xs", cifra.aviso ? "text-red-700 dark:text-red-400" : "")}>{cifra.texto}</span>
                    </button>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
      {nuevo && <DialogoNuevoProyecto onCerrar={() => setNuevo(false)} onCreado={(id) => { setNuevo(false); onAbrir(id); }} />}
    </div>
  );
}
