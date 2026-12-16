import { useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { confirmar } from "@/components/ui/confirmar";
import { previstoSeriesFactusol, quitarTandaSeriesFactusol, readmitirSeriesFactusol, useRefrescarVentas, useSeriesFactusol } from "@/hooks/useVentas";
import { avisarActividadVentas } from "@/lib/candadoVentas";
import { miles, nombreSeries, quitarSeriesPorTandas, textosDeQuitar } from "@/lib/ventas/quitarSeries";
import { ALTO_TABLA_CON_CABECERA_FIJA, CABECERA_FIJA } from "@/components/ui/table";

// ---------------------------------------------------------------------------
// Series de Factusol que hay en el panel (en Factusol cada documento lleva una: 1-000123, 9-000045…) y botón para
// quitar del panel las que no se quieran: borra sus presupuestos, albaranes y facturas importados y la importación
// deja de traerlas. Solo lo puede hacer un super admin, y antes de borrar se enseñan las cifras exactas. No toca
// clientes, artículos, lo hecho en el panel ni ContaGlass. Migración 20261211300000_ventas_series_factusol.
// ---------------------------------------------------------------------------

type Fase = { tipo: "reposo" } | { tipo: "contando" } | { tipo: "borrando"; hecho: number; total: number };

export function SeriesFactusol() {
  const { data } = useSeriesFactusol();
  const refrescar = useRefrescarVentas();
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [fase, setFase] = useState<Fase>({ tipo: "reposo" });
  const ocupado = fase.tipo !== "reposo";

  if (!data || (data.series.length === 0 && data.excluidas.length === 0)) return null;
  const elegidas = data.series.map((s) => s.serie).filter((s) => marcadas.includes(s));
  const marcar = (serie: string, si: boolean) => setMarcadas((m) => (si ? [...m.filter((x) => x !== serie), serie] : m.filter((x) => x !== serie)));

  async function quitar() {
    if (!elegidas.length) return;
    try {
      setFase({ tipo: "contando" });
      const previsto = await previstoSeriesFactusol(elegidas);
      if (previsto.documentos === 0) {
        toast.info(previsto.bloqueados > 0 ? "De esas series solo quedan documentos de los que cuelga algo hecho en el panel: no se quitan." : "De esas series ya no queda nada que quitar.");
        return;
      }
      if (!(await confirmar(textosDeQuitar(previsto)))) return;
      setFase({ tipo: "borrando", hecho: 0, total: previsto.documentos });
      const r = await quitarSeriesPorTandas(previsto.series, {
        tanda: quitarTandaSeriesFactusol,
        alAvanzar: (a) => { avisarActividadVentas(); setFase({ tipo: "borrando", ...a }); },
      });
      setMarcadas([]);
      toast.success(`${miles(r.borrados)} ${r.borrados === 1 ? "documento borrado" : "documentos borrados"} de ${nombreSeries(previsto.series)}.`
        + (r.bloqueados > 0 ? ` ${miles(r.bloqueados)} no se ${r.bloqueados === 1 ? "ha quitado" : "han quitado"} porque de ${r.bloqueados === 1 ? "él" : "ellos"} cuelga algo hecho en el panel.` : ""));
    } catch (e) {
      toast.error(`${(e as Error).message} Lo que ya se ha borrado, borrado está: vuelve a pulsar para seguir con el resto.`, { duration: 15000 });
    } finally {
      setFase({ tipo: "reposo" });
      refrescar();
    }
  }

  async function readmitir(serie: string) {
    const si = await confirmar({
      titulo: `Volver a admitir la serie ${serie}`,
      descripcion: `La importación de Factusol volverá a traer los documentos de la serie ${serie}. No trae nada por sí sola: después hay que importar otra vez.`,
      accion: "Volver a admitirla", destructiva: false,
    });
    if (!si) return;
    try {
      await readmitirSeriesFactusol([serie]);
      toast.success(`La serie ${serie} vuelve a entrar en la importación.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      refrescar();
    }
  }

  return (
    <section className="space-y-3 rounded-md border p-3 sm:p-4" aria-labelledby="series-factusol">
      <div>
        <h3 id="series-factusol" className="font-medium">Series de Factusol</h3>
        <p className="text-sm text-muted-foreground">
          En Factusol cada documento lleva su serie delante del número (1-000123, 9-000045…). Aquí ves cuántos hay importados de cada una
          {data.puede_quitar ? " y puedes quitar del panel las series que no quieras: se borran sus documentos importados y la importación deja de traerlas." : "."}
        </p>
      </div>

      {data.series.length > 0 && (
        <div className={`overflow-auto ${ALTO_TABLA_CON_CABECERA_FIJA}`}>
        <table className="w-full text-sm">
          <thead className={`${CABECERA_FIJA} text-left text-xs text-muted-foreground`}>
            <tr>
              <th className="py-1 pr-2 font-medium sm:pr-3">Serie</th>
              <th className="py-1 pr-2 text-right font-medium sm:pr-3"><abbr className="no-underline sm:hidden" title="Presupuestos">Pres.</abbr><span className="hidden sm:inline">Presupuestos</span></th>
              <th className="py-1 pr-2 text-right font-medium sm:pr-3"><abbr className="no-underline sm:hidden" title="Albaranes">Alb.</abbr><span className="hidden sm:inline">Albaranes</span></th>
              <th className="py-1 pr-2 text-right font-medium sm:pr-3"><abbr className="no-underline sm:hidden" title="Facturas">Fact.</abbr><span className="hidden sm:inline">Facturas</span></th>
              <th className="hidden py-1 pr-3 text-right font-medium sm:table-cell">Líneas</th>
              <th className="hidden py-1 text-right font-medium sm:table-cell">Cobros</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.series.map((s) => (
              <tr key={s.serie}>
                <td className="py-1 pr-2 font-medium sm:pr-3">
                  {data.puede_quitar ? (
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 sm:min-h-8 sm:gap-2">
                      <Checkbox checked={marcadas.includes(s.serie)} disabled={ocupado} onCheckedChange={(v) => marcar(s.serie, v === true)} aria-label={`Quitar la serie ${s.serie}`} />
                      {s.serie}
                    </label>
                  ) : s.serie}
                </td>
                <td className="py-1 pr-2 text-right tabular-nums sm:pr-3">{miles(s.presupuestos)}</td>
                <td className="py-1 pr-2 text-right tabular-nums sm:pr-3">{miles(s.albaranes)}</td>
                <td className="py-1 pr-2 text-right tabular-nums sm:pr-3">{miles(s.facturas)}</td>
                <td className="hidden py-1 pr-3 text-right tabular-nums sm:table-cell">{miles(s.lineas)}</td>
                <td className="hidden py-1 text-right tabular-nums sm:table-cell">{miles(s.cobros)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}

      {data.puede_quitar && data.series.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="destructive" onClick={quitar} disabled={ocupado || elegidas.length === 0}>
            <Trash2 />{elegidas.length === 0 ? "Marca las series que quieras quitar" : `Quitar ${nombreSeries(elegidas)}…`}
          </Button>
          <p className="text-xs text-muted-foreground">Antes de borrar te enseña cuánto se va. No toca clientes, artículos, lo hecho en el panel ni ContaGlass.</p>
        </div>
      )}
      {!data.puede_quitar && data.series.length > 0 && <p className="text-xs text-muted-foreground">Quitar una serie del panel solo lo puede hacer un super admin.</p>}

      {fase.tipo === "contando" && <p className="text-sm text-muted-foreground" role="status">Contando lo que se va a borrar…</p>}
      {fase.tipo === "borrando" && (
        <div className="space-y-1" role="status">
          <div className="h-2 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${fase.total > 0 ? Math.round((fase.hecho / fase.total) * 100) : 0}%` }} /></div>
          <p className="text-sm text-muted-foreground">Borrando · {miles(fase.hecho)} de {miles(fase.total)} documentos. No cierres esta pestaña.</p>
        </div>
      )}

      {data.excluidas.length > 0 && (
        <div className="space-y-1 text-sm">
          <p>La importación de Factusol no trae {nombreSeries(data.excluidas)}.</p>
          {data.puede_quitar && (
            <div className="flex flex-wrap gap-2">
              {data.excluidas.map((s) => <Button key={s} size="sm" variant="outline" disabled={ocupado} onClick={() => readmitir(s)}>Volver a admitir la serie {s}</Button>)}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
