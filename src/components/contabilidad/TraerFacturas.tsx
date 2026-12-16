import { useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Campo } from "@/components/proyectos/comunes";
import { Etiqueta } from "@/components/ventas/comunes";
import { useContabilizarFacturas, useFacturasPendientes, useProponerCuentasIA, useTraspasarVentas } from "@/hooks/useContabilidad";
import { fechasTrimestre, trimestreDe } from "@/lib/contabilidad/calculos";
import { ORIGEN_PROPUESTA, type FacturaAContabilizar, type FacturaPendiente, type OrigenPropuesta, type ResultadoContabilizar, type TipoPendiente } from "@/lib/contabilidad/tipos";
import { euros, fechaCorta, hoy } from "@/lib/ventas/calculos";

const TONO_PROPUESTA: Record<OrigenPropuesta, "verde" | "azul" | "ambar" | "gris"> = { aprendida: "verde", historial: "verde", ia: "azul", ajustes: "gris" };
const soloDigitos = (v: string) => v.replace(/\D/g, "").slice(0, 12);

/** Lo que el usuario ha cambiado a mano en una fila (vacío = lo propuesto). */
interface Cambio { tercero?: string; cuenta?: string }

/**
 * «Traer facturas»: la lista de facturas que aún no tienen asiento (las recibidas de proveedor del módulo Facturas o las
 * emitidas de FactuGlass), cada una con las cuentas que le tocan: la usada la última vez con ese proveedor, la más usada
 * antes en la contabilidad, la que propone la IA (Claude) o la de Ajustes. Se revisan, se cambian si hace falta y se
 * contabilizan las elegidas: un asiento y su registro de IVA por factura.
 */
export function TraerFacturas({ ejercicio, onCerrar }: { ejercicio: number | null; onCerrar: () => void }) {
  const anio = ejercicio ?? Number(hoy().slice(0, 4));
  const periodo = anio === Number(hoy().slice(0, 4)) ? fechasTrimestre(anio, trimestreDe(hoy())) : { desde: `${anio}-01-01`, hasta: `${anio}-12-31` };
  const [tipo, setTipo] = useState<TipoPendiente>("recibidas");
  const [desde, setDesde] = useState(periodo.desde);
  const [hasta, setHasta] = useState(periodo.hasta);
  const [importadas, setImportadas] = useState(false);
  const [verYaHechas, setVerYaHechas] = useState(false);
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [cambios, setCambios] = useState<Record<string, Cambio>>({});
  const [resultado, setResultado] = useState<ResultadoContabilizar | null>(null);

  const fechasBien = !!desde && !!hasta && desde <= hasta;
  const { data, isLoading, isFetching, error } = useFacturasPendientes({ tipo, desde, hasta, importadas, activo: fechasBien });
  const proponer = useProponerCuentasIA();
  const contabilizar = useContabilizarFacturas();
  const traspasarCobros = useTraspasarVentas();
  const recibidas = tipo === "recibidas";

  const yaHechas = (data ?? []).filter((f) => f.ya_contabilizada).length;
  const filas = useMemo(() => (data ?? []).filter((f) => verYaHechas || !f.ya_contabilizada), [data, verYaHechas]);
  // Al cambiar de lista o de fechas, la selección y lo tecleado empiezan de cero.
  useEffect(() => { setElegidas(new Set()); setCambios({}); setResultado(null); }, [tipo, desde, hasta, importadas]);
  // Lo elegido que ya no está en la lista (contabilizado) sale de la selección.
  useEffect(() => {
    const ids = new Set(filas.map((f) => f.id));
    setElegidas((s) => (Array.from(s).every((id) => ids.has(id)) ? s : new Set(Array.from(s).filter((id) => ids.has(id)))));
  }, [filas]);

  const cuentaDe = (f: FacturaPendiente) => cambios[f.id]?.cuenta ?? (recibidas ? f.cuenta_gasto ?? "" : f.cuenta_ventas ?? "");
  const terceroDe = (f: FacturaPendiente) => cambios[f.id]?.tercero ?? (f.cuenta_tercero ?? f.raiz_tercero);
  const cambiar = (id: string, c: Cambio) => setCambios((x) => ({ ...x, [id]: { ...x[id], ...c } }));
  const todas = filas.length > 0 && filas.every((f) => elegidas.has(f.id));
  const alternar = (id: string) => setElegidas((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const elegidasFilas = filas.filter((f) => elegidas.has(f.id));
  // La IA, para las elegidas; sin elegir ninguna, para las que solo tienen la cuenta de Ajustes.
  const paraIA = (elegidasFilas.length ? elegidasFilas : filas.filter((f) => f.origen_propuesta === "ajustes" && !f.ya_contabilizada)).map((f) => f.id);

  async function pedirIA() {
    if (!paraIA.length) return toast.info("No hay facturas a las que proponer cuentas.");
    try {
      const n = await proponer.mutateAsync({ tipo: recibidas ? "recibida" : "emitida", ids: paraIA });
      // Las cambiadas a mano siguen como estaban; las demás enseñan ya la propuesta nueva.
      toast.success(n === 0 ? "La IA no ha encontrado una cuenta mejor que la que ya había." : n === 1 ? "La IA ha propuesto la cuenta de 1 factura." : `La IA ha propuesto las cuentas de ${n} facturas.`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function contabilizarElegidas() {
    if (!elegidasFilas.length) return toast.error("Marca las facturas que quieres contabilizar.");
    for (const f of elegidasFilas) {
      const cuenta = cuentaDe(f);
      if (recibidas && !/^[26][0-9]{2,11}$/.test(cuenta)) return toast.error(`La factura ${f.numero}: la cuenta de gasto tiene que empezar por 6 (o por 2 si es inmovilizado).`);
      if (!recibidas && cuenta && !/^7[0-9]{2,11}$/.test(cuenta)) return toast.error(`La factura ${f.numero}: la cuenta de ventas tiene que empezar por 7.`);
      if (recibidas && !/^4[0-9]{2,11}$/.test(terceroDe(f))) return toast.error(`La factura ${f.numero}: la cuenta del proveedor tiene que empezar por 4 (400, 410…).`);
    }
    const lista: FacturaAContabilizar[] = elegidasFilas.map((f) => recibidas
      ? { tipo: "recibida", id: f.id, cuenta_tercero: terceroDe(f), cuenta_gasto: cuentaDe(f) }
      : { tipo: "emitida", id: f.id, cuenta_ventas: cuentaDe(f) || null });
    try {
      const r = await contabilizar.mutateAsync(lista);
      setResultado(r);
      if (r.facturas > 0) toast.success(r.facturas === 1 ? "1 factura contabilizada." : `${r.facturas} facturas contabilizadas.`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function traerCobros() {
    try {
      const r = await traspasarCobros.mutateAsync({ desde, hasta, facturas: false, cobros: true, importadas });
      toast.success(r.cobros === 0 ? "No había cobros nuevos en esas fechas." : r.cobros === 1 ? "1 cobro pasado a la contabilidad." : `${r.cobros} cobros pasados a la contabilidad.`);
      if (r.omitidos.length) toast.error(`${r.omitidos.length} cobros no se han podido pasar: ${r.omitidos[0].motivo.replace(/^[a-z_]+: /, "")}`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="flex max-h-[94dvh] max-w-6xl flex-col">
        <DialogHeader>
          <DialogTitle>Traer facturas</DialogTitle>
          <DialogDescription>
            Las facturas que aún no tienen asiento, con las cuentas que les tocan. Revisa las cuentas (puedes cambiarlas o pedírselas a la IA), marca las que quieras
            y pulsa «Contabilizar»: cada una pasa como un asiento con su registro en el libro de IVA. La próxima factura del mismo proveedor ya sale con sus cuentas.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-3">
          <div role="tablist" aria-label="Qué facturas" className="inline-flex rounded-md border p-0.5">
            {([["recibidas", "Recibidas (proveedores)"], ["emitidas", "Emitidas (FactuGlass)"]] as const).map(([v, e]) => (
              <button key={v} type="button" role="tab" aria-selected={tipo === v} onClick={() => setTipo(v)}
                className={`rounded px-3 py-1.5 text-sm ${tipo === v ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{e}</button>
            ))}
          </div>
          <Campo id="tf-desde" etiqueta="Desde"><Input id="tf-desde" type="date" className="w-auto" value={desde} onChange={(e) => setDesde(e.target.value)} /></Campo>
          <Campo id="tf-hasta" etiqueta="Hasta"><Input id="tf-hasta" type="date" className="w-auto" value={hasta} onChange={(e) => setHasta(e.target.value)} /></Campo>
          {recibidas ? (
            yaHechas > 0 && (
              <label className="flex items-center gap-2 pb-2 text-sm">
                <input type="checkbox" checked={verYaHechas} onChange={(e) => setVerYaHechas(e.target.checked)} />
                Enseñar las {yaHechas} que ya están en la contabilidad (de ContaSOL)
              </label>
            )
          ) : (
            <label className="flex items-center gap-2 pb-2 text-sm" title="Normalmente no: esas facturas ya se pasaron a ContaSOL en su día.">
              <input type="checkbox" checked={importadas} onChange={(e) => setImportadas(e.target.checked)} />También lo importado de Factusol
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={pedirIA} disabled={proponer.isPending || !paraIA.length}>
            <Sparkles />{proponer.isPending ? "La IA está mirando las facturas…" : elegidasFilas.length ? `Proponer cuentas con IA (${paraIA.length})` : `Proponer con IA las que van con Ajustes (${paraIA.length})`}
          </Button>
          <span className="text-sm text-muted-foreground">
            {filas.length === 0 ? "" : `${filas.length} ${filas.length === 1 ? "factura" : "facturas"}${elegidasFilas.length ? ` · ${elegidasFilas.length} marcadas · ${euros(elegidasFilas.reduce((s, f) => s + f.total, 0))}` : ""}`}
          </span>
        </div>

        {resultado && resultado.omitidos.length > 0 && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="status">
            <p>{resultado.omitidos.length === 1 ? "1 factura no se ha podido contabilizar:" : `${resultado.omitidos.length} facturas no se han podido contabilizar:`}</p>
            <ul className="mt-1 max-h-28 list-disc space-y-0.5 overflow-y-auto pl-5">
              {resultado.omitidos.slice(0, 50).map((o, i) => <li key={i}>Factura {o.documento}: {o.motivo.replace(/^[a-z_]+: /, "")}</li>)}
            </ul>
          </div>
        )}

        <div className={`min-h-0 flex-1 overflow-auto rounded-md border ${isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}`}>
          {!fechasBien ? <p className="p-4 text-sm text-muted-foreground">Pon desde qué fecha y hasta cuál.</p>
            : error ? <p className="p-4 text-sm text-destructive">{(error as Error).message}</p>
            : isLoading ? <p className="p-4 text-sm text-muted-foreground">Buscando facturas…</p>
            : filas.length === 0 ? <p className="p-4 text-sm text-muted-foreground">No hay facturas {recibidas ? "de proveedor" : "emitidas"} por contabilizar en esas fechas.</p>
            : (
              <table className="w-full min-w-[860px] text-sm">
                <thead className="sticky top-0 z-10 bg-background shadow-[0_1px_0_hsl(var(--border))]">
                  <tr className="text-left text-muted-foreground">
                    <th className="w-8 p-2"><input type="checkbox" aria-label="Marcar todas" checked={todas} onChange={() => setElegidas(todas ? new Set() : new Set(filas.map((f) => f.id)))} /></th>
                    <th className="p-2 font-medium">Fecha</th>
                    <th className="p-2 font-medium">Factura</th>
                    <th className="p-2 font-medium">{recibidas ? "Proveedor" : "Cliente"}</th>
                    <th className="p-2 text-right font-medium">Total</th>
                    <th className="p-2 font-medium">{recibidas ? "Cuenta del proveedor" : "Cuenta del cliente"}</th>
                    <th className="p-2 font-medium">{recibidas ? "Cuenta de gasto" : "Cuenta de ventas"}</th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f) => {
                    const cambiada = cambios[f.id]?.cuenta !== undefined;
                    const origen: OrigenPropuesta | "mano" = cambiada ? "mano" : f.origen_propuesta;
                    const nombreCuenta = recibidas ? f.cuenta_gasto_nombre : f.cuenta_ventas_nombre;
                    return (
                      <tr key={f.id} className={`border-t align-top ${elegidas.has(f.id) ? "bg-primary/5" : ""}`}>
                        <td className="p-2"><input type="checkbox" aria-label={`Marcar la factura ${f.numero}`} checked={elegidas.has(f.id)} onChange={() => alternar(f.id)} /></td>
                        <td className="whitespace-nowrap p-2 tabular-nums">{fechaCorta(f.fecha)}</td>
                        <td className="p-2">
                          <span className="font-medium">{f.numero}</span>
                          <span className="mt-1 flex flex-wrap gap-1">
                            {f.ya_contabilizada && <Etiqueta tono="ambar">Ya en la contabilidad</Etiqueta>}
                            {!f.verificada && <Etiqueta tono="ambar">Sin revisar</Etiqueta>}
                            {f.importada && <Etiqueta tono="gris">De Factusol</Etiqueta>}
                          </span>
                        </td>
                        <td className="max-w-[260px] p-2">
                          <span className="block truncate">{f.tercero || "Sin nombre"}</span>
                          {f.resumen && <span className="block truncate text-xs text-muted-foreground" title={f.resumen}>{f.resumen}</span>}
                        </td>
                        <td className="whitespace-nowrap p-2 text-right tabular-nums">
                          {euros(f.total)}
                          <span className="block text-xs text-muted-foreground">base {euros(f.base)}</span>
                        </td>
                        <td className="p-2">
                          {recibidas ? (
                            <Input aria-label={`Cuenta del proveedor de la factura ${f.numero}`} inputMode="numeric" className="h-8 w-28 tabular-nums" value={terceroDe(f)}
                              onChange={(e) => cambiar(f.id, { tercero: soloDigitos(e.target.value) })} />
                          ) : <span className="tabular-nums">{f.cuenta_tercero ?? f.raiz_tercero}</span>}
                          <span className="mt-0.5 block max-w-[180px] truncate text-xs text-muted-foreground">
                            {f.cuenta_tercero && terceroDe(f) === f.cuenta_tercero ? f.cuenta_tercero_nombre : f.tercero_nuevo || terceroDe(f).length <= 4 ? "Cuenta nueva" : ""}
                          </span>
                        </td>
                        <td className="p-2">
                          <div className="flex items-center gap-1.5">
                            <Input aria-label={`${recibidas ? "Cuenta de gasto" : "Cuenta de ventas"} de la factura ${f.numero}`} inputMode="numeric" className="h-8 w-28 tabular-nums"
                              placeholder={recibidas ? "" : "Ajustes"} value={cuentaDe(f)} onChange={(e) => cambiar(f.id, { cuenta: soloDigitos(e.target.value) })} />
                            <Etiqueta tono={origen === "mano" ? "ambar" : TONO_PROPUESTA[origen]}>{origen === "mano" ? "A mano" : ORIGEN_PROPUESTA[origen]}</Etiqueta>
                          </div>
                          <span className="mt-0.5 block max-w-[260px] text-xs text-muted-foreground" title={f.motivo}>
                            {!cambiada && nombreCuenta ? <><span className="text-foreground">{nombreCuenta}</span> · </> : null}{cambiada ? "Cambiada a mano." : f.motivo}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
        </div>

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div>
            {!recibidas && (
              <Button variant="ghost" onClick={traerCobros} disabled={traspasarCobros.isPending || !fechasBien}>
                {traspasarCobros.isPending ? "Pasando cobros…" : "Pasar también los cobros de estas fechas"}
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onCerrar}>Cerrar</Button>
            <Button onClick={contabilizarElegidas} disabled={contabilizar.isPending || !elegidasFilas.length}>
              <ArrowDownToLine />{contabilizar.isPending ? "Contabilizando…" : elegidasFilas.length ? `Contabilizar ${elegidasFilas.length}` : "Contabilizar"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
