import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useBorrarLinea, useConfigProyectos, useLineas, useProveedoresProyectos } from "@/hooks/useProyectos";
import { bajoMinimo, costeLinea, euros, importeLinea, multiplicador, porcentaje, resumenCostes, totalesPresupuesto, veces } from "@/lib/proyectos/calculos";
import { CONFIG_POR_DEFECTO, etiquetaPartida, type Cliente, type LineaProyecto, type Proyecto, type TipoLinea } from "@/lib/proyectos/tipos";
import { cn } from "@/lib/utils";
import { tono } from "./comunes";
import { DialogoLinea } from "./DialogoLinea";
import { confirmar } from "@/components/ui/confirmar";
import { ALTO_TABLA_CON_CABECERA_FIJA, CABECERA_FIJA } from "@/components/ui/table";

const conIva = (n: number, iva: number) => Math.round(n * (1 + iva / 100) * 100) / 100;

/** Presupuesto al cliente: partes con su descuento y su IVA, totales por tipo de IVA y comprobación del ×2. */
export function PresupuestoProyecto({ proyecto: p, cliente, puedeEditar }: { proyecto: Proyecto; cliente?: Cliente; puedeEditar: boolean }) {
  const { data: lineas = [], isLoading } = useLineas(p.id);
  const { data: config = CONFIG_POR_DEFECTO } = useConfigProyectos();
  const { data: proveedores = [] } = useProveedoresProyectos();
  const borrar = useBorrarLinea();
  const [mostrarIva, setMostrarIva] = useState(false);
  const [dialogo, setDialogo] = useState<{ tipo: TipoLinea; linea?: LineaProyecto } | null>(null);
  const t = totalesPresupuesto(lineas, p.visita_cobrada, p.visita_iva_pct);
  const r = resumenCostes({ lineas, horas: [], facturas: [], viajesReales: 0, distanciaKm: p.distancia_km, config });
  const bajos = lineas.filter((l) => bajoMinimo(l, config.multiplicador_minimo));
  const nombreProveedor = (id: number | null) => (id ? proveedores.find((x) => x.id === id)?.nombre : undefined);
  const ver = (n: number, iva: number) => euros(mostrarIva ? conIva(n, iva) : n);
  const motivosIva0 = [...new Set(lineas.filter((l) => Number(l.iva_pct) === 0 && l.motivo_iva).map((l) => l.motivo_iva as string))];

  async function quitar(l: LineaProyecto) {
    if (!(await confirmar({ titulo: "Quitar línea", descripcion: `¿Quitar «${l.descripcion}» del presupuesto?`, accion: "Quitar" }))) return;
    try {
      await borrar.mutateAsync({ id: l.id, proyecto_id: p.id });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {puedeEditar && (
          <>
            <Button size="sm" onClick={() => setDialogo({ tipo: "material" })}><Plus className="mr-1 h-4 w-4" />Material</Button>
            <Button size="sm" variant="outline" onClick={() => setDialogo({ tipo: "mano_obra" })}><Plus className="mr-1 h-4 w-4" />Mano de obra</Button>
            <Button size="sm" variant="outline" onClick={() => setDialogo({ tipo: "desplazamiento" })}><Plus className="mr-1 h-4 w-4" />Desplazamiento</Button>
            <Button size="sm" variant="outline" onClick={() => setDialogo({ tipo: "otro" })}><Plus className="mr-1 h-4 w-4" />Otra parte</Button>
          </>
        )}
        <div className="ml-auto inline-flex rounded-full border p-0.5 text-sm" role="group" aria-label="Importes">
          <button type="button" aria-pressed={!mostrarIva} onClick={() => setMostrarIva(false)} className={cn("rounded-full px-3 py-1", !mostrarIva && "bg-primary/15 font-medium")}>Sin IVA</button>
          <button type="button" aria-pressed={mostrarIva} onClick={() => setMostrarIva(true)} className={cn("rounded-full px-3 py-1", mostrarIva && "bg-primary/15 font-medium")}>Con IVA</button>
        </div>
      </div>

      {isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p> : lineas.length === 0 ? (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Todavía no hay partes. Empieza por el material del proveedor elegido.</p>
      ) : (
        <div className={`overflow-auto rounded-md border ${ALTO_TABLA_CON_CABECERA_FIJA}`}>
          <table className="w-full min-w-[720px] text-sm">
            <thead className={`${CABECERA_FIJA} text-left text-xs text-muted-foreground`}>
              <tr>
                <th className="px-2 py-2 font-medium">Parte</th>
                <th className="px-2 py-2 font-medium">Descripción</th>
                <th className="px-2 py-2 text-right font-medium">Precio</th>
                <th className="px-2 py-2 text-right font-medium">Dto.</th>
                <th className="px-2 py-2 text-right font-medium">Importe</th>
                <th className="px-2 py-2 text-right font-medium">IVA</th>
                <th className="px-2 py-2 text-right font-medium">Coste</th>
                {puedeEditar && <th className="w-16 px-2 py-2"><span className="sr-only">Acciones</span></th>}
              </tr>
            </thead>
            <tbody>
              {lineas.map((l) => {
                const imp = importeLinea(l);
                const coste = costeLinea(l);
                const bajo = bajoMinimo(l, config.multiplicador_minimo);
                return (
                  <tr key={l.id} className={cn("border-t align-top", l.pendiente && "text-muted-foreground")}>
                    <td className="px-2 py-2 font-medium">{etiquetaPartida(l.partida)}</td>
                    <td className="px-2 py-2">
                      {l.descripcion}
                      <span className="block text-xs text-muted-foreground">
                        {l.pendiente ? "Falta presupuesto del proveedor" : `${l.cantidad} ${l.unidad} × ${euros(l.precio_unitario)}`}
                        {nombreProveedor(l.proveedor_id) ? ` · ${nombreProveedor(l.proveedor_id)}` : ""}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right">{l.pendiente ? "—" : ver(Number(l.cantidad) * Number(l.precio_unitario), Number(l.iva_pct))}</td>
                    <td className="px-2 py-2 text-right">{Number(l.descuento_pct) ? `${l.descuento_pct} %` : "—"}</td>
                    <td className="px-2 py-2 text-right font-medium">{l.pendiente ? "—" : ver(imp, Number(l.iva_pct))}</td>
                    <td className="px-2 py-2 text-right">{l.iva_pct} %</td>
                    <td className="px-2 py-2 text-right text-xs">
                      {l.pendiente ? "—" : euros(coste)}
                      {l.tipo === "material" && !l.pendiente && coste > 0 && (
                        <span className={cn("block", tono(!bajo))}>{veces(multiplicador(imp, coste))}</span>
                      )}
                    </td>
                    {puedeEditar && (
                      <td className="px-1 py-1 text-right">
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Cambiar ${l.descripcion}`} onClick={() => setDialogo({ tipo: l.tipo, linea: l })}><Pencil className="h-4 w-4" /></Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Quitar ${l.descripcion}`} onClick={() => quitar(l)}><Trash2 className="h-4 w-4" /></Button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {motivosIva0.length > 0 && (
        <p className="rounded-md bg-muted/40 p-2 text-xs">Las partes con IVA 0 %: {motivosIva0.join(" · ")}.</p>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <div className={cn("rounded-md border p-3 text-sm", bajos.length ? "border-red-300 bg-red-50/60 dark:bg-red-950/20" : "border-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/20")}>
          <p className="font-medium">Beneficio previsto {euros(r.beneficioPrevisto)} ({porcentaje(r.margenPrevisto)})</p>
          {bajos.length ? (
            <p className={tono(false)}>Material por debajo de ×{config.multiplicador_minimo}: {bajos.map((l) => l.descripcion).join(", ")}</p>
          ) : (
            <p className={tono(r.multMaterialPrevisto == null ? null : true)}>
              {r.multMaterialPrevisto == null ? "Sin material con coste todavía" : `Material a ${veces(r.multMaterialPrevisto)} del coste: cumple tu mínimo ×${config.multiplicador_minimo}`}
            </p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">Coste previsto {euros(r.costePrevisto)}, con el {config.material_general_pct} % de material general.</p>
          {cliente && Object.keys(cliente.descuentos ?? {}).length > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              Descuentos de {cliente.nombre}: {Object.entries(cliente.descuentos).map(([k, v]) => `${etiquetaPartida(k).toLowerCase()} ${v} %`).join(", ")}
            </p>
          )}
        </div>
        <dl className="space-y-1 rounded-md border p-3 text-sm">
          {t.grupos.map((g) => (
            <div key={g.iva} className="contents">
              <div className="flex justify-between"><dt>Base imponible ({g.iva} %)</dt><dd>{euros(g.base)}</dd></div>
              <div className="flex justify-between"><dt>IVA {g.iva} %</dt><dd>{euros(g.cuota)}</dd></div>
            </div>
          ))}
          {t.descuento > 0 && <div className="flex justify-between text-xs text-muted-foreground"><dt>Descuentos aplicados</dt><dd>−{euros(t.descuento)}</dd></div>}
          <div className="flex justify-between border-t pt-1 font-semibold"><dt>Total</dt><dd>{euros(t.total)}</dd></div>
          {t.yaCobrado > 0 && (
            <>
              <div className="flex justify-between text-primary"><dt>Visita y presupuesto ya cobrados</dt><dd>−{euros(t.yaCobrado)}</dd></div>
              <div className="flex justify-between border-t pt-1 text-base font-semibold"><dt>Queda por cobrar</dt><dd>{euros(t.quedaPorCobrar)}</dd></div>
            </>
          )}
          <p className="pt-1 text-xs text-muted-foreground">Válido {p.validez_dias} días.</p>
        </dl>
      </div>

      {dialogo && (
        <DialogoLinea proyecto={p} cliente={cliente} tipo={dialogo.tipo} linea={dialogo.linea} orden={lineas.length} onCerrar={() => setDialogo(null)} />
      )}
    </div>
  );
}
