import { useMemo, useState } from "react";
import { CheckCircle2, Pencil, Plus, Trash2, Trophy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  useBorrarPresupuestoProveedor, useElegirPresupuestoProveedor, usePresupuestosProveedor, useProveedoresProyectos,
} from "@/hooks/useProyectos";
import { euros, redondear } from "@/lib/proyectos/calculos";
import { etiquetaPartida, type PresupuestoProveedor, type Proyecto } from "@/lib/proyectos/tipos";
import { cn } from "@/lib/utils";
import { DialogoPresupuestoProveedor } from "./DialogoPresupuestoProveedor";
import { confirmar } from "@/components/ui/confirmar";
import { ALTO_TABLA_CON_CABECERA_FIJA, CABECERA_FIJA } from "@/components/ui/table";

const fecha = (f: string | null) => (f ? new Date(`${f}T00:00:00`).toLocaleDateString("es-ES") : null);

/** Filas de la comparativa: una por referencia (V1, PV2…); lo que no trae referencia, por su descripción. */
export function filasComparativa(presupuestos: PresupuestoProveedor[]) {
  const filas = new Map<string, { clave: string; etiqueta: string; importes: Record<string, number> }>();
  for (const p of presupuestos) {
    for (const l of p.lineas) {
      const clave = (l.ref ?? "").trim() || `·${l.descripcion.trim().toLowerCase()}`;
      const fila = filas.get(clave) ?? { clave, etiqueta: (l.ref ?? "").trim() || l.descripcion, importes: {} };
      fila.importes[p.id] = redondear((fila.importes[p.id] ?? 0) + Number(l.importe ?? 0));
      filas.set(clave, fila);
    }
  }
  return [...filas.values()];
}

/** Presupuestos que han mandado los proveedores para este proyecto, comparados, y cuál se elige. */
export function ProveedoresProyecto({ proyecto: p, puedeEditar }: { proyecto: Proyecto; puedeEditar: boolean }) {
  const { data: presupuestos, isLoading } = usePresupuestosProveedor(p.id);
  const { data: proveedores = [] } = useProveedoresProyectos();
  const elegir = useElegirPresupuestoProveedor();
  const borrar = useBorrarPresupuestoProveedor();
  const [editando, setEditando] = useState<PresupuestoProveedor | "nuevo" | null>(null);

  const nombre = (id: number) => proveedores.find((x) => x.id === id)?.nombre ?? `Proveedor ${id}`;
  const lista = useMemo(() => [...(presupuestos ?? [])].sort((a, b) => a.base - b.base), [presupuestos]);
  const partidas = [...new Set(lista.map((x) => x.partida))];
  const filas = useMemo(() => filasComparativa(lista), [lista]);

  if (isLoading) return <p className="text-sm text-muted-foreground">Cargando…</p>;
  if (presupuestos === null) return <p className="text-sm text-muted-foreground">Falta aplicar la migración de presupuestos de proveedores.</p>;

  async function marcar(x: PresupuestoProveedor, si: boolean) {
    try {
      await elegir.mutateAsync({ p: x, elegir: si });
      toast.success(si ? `Elegido ${nombre(x.proveedor_id)}.` : "Quitada la elección.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function quitar(x: PresupuestoProveedor) {
    if (!(await confirmar({ titulo: "Borrar presupuesto", descripcion: `¿Borrar el presupuesto de ${nombre(x.proveedor_id)}${x.numero ? ` (${x.numero})` : ""}?`, accion: "Borrar" }))) return;
    try {
      await borrar.mutateAsync(x.id);
      toast.success("Presupuesto borrado.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Lo que piden los proveedores por el material de esta obra. Apunta cada presupuesto, compáralos y elige uno.
        </p>
        {puedeEditar && (
          <Button size="sm" onClick={() => setEditando("nuevo")}><Plus className="mr-1 h-4 w-4" />Añadir presupuesto</Button>
        )}
      </div>

      {lista.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Todavía no hay presupuestos de proveedores en este proyecto.</p>
      ) : (
        partidas.map((partida) => {
          const grupo = lista.filter((x) => x.partida === partida);
          const minimo = grupo[0].base;
          return (
            <section key={partida} aria-label={`Presupuestos de ${etiquetaPartida(partida)}`} className="space-y-3">
              <h3 className="text-sm font-semibold">{etiquetaPartida(partida)} · {grupo.length} presupuesto{grupo.length === 1 ? "" : "s"}</h3>
              <div className="grid gap-3 md:grid-cols-2">
                {grupo.map((x, i) => {
                  const diferencia = redondear(x.base - minimo);
                  return (
                    <article key={x.id} aria-label={nombre(x.proveedor_id)}
                      className={cn("space-y-2 rounded-lg border p-3", x.elegido && "border-primary ring-1 ring-primary")}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold">{nombre(x.proveedor_id)}</p>
                          <p className="text-xs text-muted-foreground">
                            {[x.numero && `Nº ${x.numero}`, fecha(x.fecha), x.validez_dias && `validez ${x.validez_dias} días`].filter(Boolean).join(" · ") || "Sin número ni fecha"}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          {x.elegido && <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground"><CheckCircle2 className="h-3 w-3" />Elegido</span>}
                          {i === 0 && grupo.length > 1 && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"><Trophy className="h-3 w-3" />Más barato</span>}
                        </div>
                      </div>
                      <dl className="grid grid-cols-3 gap-1 text-sm">
                        <div><dt className="text-xs text-muted-foreground">Base</dt><dd className="font-semibold tabular-nums">{euros(x.base)}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">IVA {x.iva_pct} %</dt><dd className="tabular-nums">{euros(redondear(x.base * x.iva_pct / 100))}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">Total</dt><dd className="tabular-nums">{euros(x.total ?? redondear(x.base * (1 + x.iva_pct / 100)))}</dd></div>
                      </dl>
                      {i > 0 && diferencia > 0 && (
                        <p className="text-sm text-red-700 dark:text-red-400">{euros(diferencia)} más caro ({(diferencia / minimo * 100).toLocaleString("es-ES", { maximumFractionDigits: 1 })} %)</p>
                      )}
                      {x.condiciones && <p className="text-xs text-muted-foreground">{x.condiciones}</p>}
                      {x.notas && <p className="whitespace-pre-line text-xs">{x.notas}</p>}
                      {puedeEditar && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {x.elegido ? (
                            <Button size="sm" variant="outline" disabled={elegir.isPending} onClick={() => marcar(x, false)}>Quitar elección</Button>
                          ) : (
                            <Button size="sm" disabled={elegir.isPending} onClick={() => marcar(x, true)}>Elegir este</Button>
                          )}
                          <Button size="sm" variant="ghost" onClick={() => setEditando(x)} aria-label={`Cambiar el presupuesto de ${nombre(x.proveedor_id)}`}><Pencil className="h-4 w-4" /></Button>
                          <Button size="sm" variant="ghost" onClick={() => quitar(x)} aria-label={`Borrar el presupuesto de ${nombre(x.proveedor_id)}`}><Trash2 className="h-4 w-4" /></Button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })
      )}

      {lista.length > 0 && filas.length > 0 && (
        <section aria-label="Comparativa línea a línea" className="space-y-2">
          <h3 className="text-sm font-semibold">Comparativa línea a línea (sin IVA)</h3>
          <div className={`overflow-auto rounded-lg border ${ALTO_TABLA_CON_CABECERA_FIJA}`}>
            <table className="w-full text-sm">
              <thead className={`${CABECERA_FIJA} text-left`}>
                <tr>
                  <th className="px-3 py-2 font-medium">Referencia</th>
                  {lista.map((x) => <th key={x.id} className="px-3 py-2 text-right font-medium">{nombre(x.proveedor_id)}</th>)}
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const valores = lista.map((x) => f.importes[x.id]).filter((v): v is number => v != null);
                  const min = valores.length > 1 ? Math.min(...valores) : null;
                  return (
                    <tr key={f.clave} className="border-t">
                      <td className="px-3 py-1.5">{f.etiqueta}</td>
                      {lista.map((x) => {
                        const v = f.importes[x.id];
                        return (
                          <td key={x.id} className={cn("px-3 py-1.5 text-right tabular-nums", v != null && v === min && "font-semibold text-emerald-700 dark:text-emerald-400")}>
                            {v == null ? <span className="text-muted-foreground">—</span> : euros(v)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                <tr className="border-t bg-muted/30 font-semibold">
                  <td className="px-3 py-2">Base del presupuesto</td>
                  {lista.map((x) => <td key={x.id} className="px-3 py-2 text-right tabular-nums">{euros(x.base)}</td>)}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">En verde, el más barato de cada línea. La base puede no ser la suma de las líneas si el proveedor añade recargos o descuentos generales.</p>
        </section>
      )}

      {editando && (
        <DialogoPresupuestoProveedor proyecto={p} presupuesto={editando === "nuevo" ? null : editando} onCerrar={() => setEditando(null)} />
      )}
    </div>
  );
}
