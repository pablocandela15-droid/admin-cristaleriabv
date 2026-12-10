import { useEffect, useState } from "react";
import { ArrowDownToLine, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Campo, Selector } from "@/components/proyectos/comunes";
import { CajaBusqueda, Etiqueta, Paginacion, useRetrasado } from "@/components/ventas/comunes";
import { useAsientos, useTraspasarVentas } from "@/hooks/useContabilidad";
import { fechasTrimestre, trimestreDe } from "@/lib/contabilidad/calculos";
import { ORIGEN_ASIENTO, TIPOS_ASIENTO, type AsientoConta, type ResultadoTraspaso, type ResumenConta } from "@/lib/contabilidad/tipos";
import { euros, fechaCorta, hoy } from "@/lib/ventas/calculos";

const etiquetas = (a: AsientoConta) => (
  <>
    {a.origen !== "manual" && <Etiqueta tono={a.origen === "factuglass" ? "azul" : "gris"}>{ORIGEN_ASIENTO[a.origen]}</Etiqueta>}
    {a.tipo !== "normal" && <Etiqueta tono="ambar">{TIPOS_ASIENTO.find((t) => t.valor === a.tipo)?.etiqueta}</Etiqueta>}
  </>
);

/** El diario: los asientos del ejercicio, del más reciente al más antiguo. Buscar por concepto o por número; traer lo de FactuGlass. */
export function DiarioConta({ ejercicio, resumen, puedeEditar, onAbrir, onNuevo }: {
  ejercicio: number | null; resumen: ResumenConta | null | undefined; puedeEditar: boolean; onAbrir: (id: string) => void; onNuevo: () => void;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [origen, setOrigen] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [pagina, setPagina] = useState(0);
  const [traer, setTraer] = useState(false);
  const texto = useRetrasado(busqueda);
  const { data, isLoading, isFetching, error } = useAsientos({ ejercicio, busqueda: texto, origen, desde, hasta, pagina });
  const filas = data?.filas ?? [];
  useEffect(() => setPagina(0), [texto, origen, desde, hasta, ejercicio]);
  const pendientes = (resumen?.facturas_sin_traspasar ?? 0) + (resumen?.cobros_sin_traspasar ?? 0);
  const descuadre = resumen?.ejercicios.find((e) => e.ejercicio === ejercicio)?.descuadre ?? 0;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <CajaBusqueda etiqueta="Buscar asiento por concepto o por número" valor={busqueda} onCambio={setBusqueda} className="min-w-[220px]" />
        <Selector value={origen} onChange={setOrigen} className="w-auto">
          <option value="">Todos</option>
          <option value="manual">Hechos a mano</option>
          <option value="factuglass">De FactuGlass</option>
          <option value="contasol">De ContaSOL</option>
        </Selector>
        <Input type="date" aria-label="Desde la fecha" className="w-auto" value={desde} onChange={(e) => setDesde(e.target.value)} />
        <Input type="date" aria-label="Hasta la fecha" className="w-auto" value={hasta} onChange={(e) => setHasta(e.target.value)} />
        {puedeEditar && <Button variant="outline" onClick={() => setTraer(true)}><ArrowDownToLine />Traer de FactuGlass</Button>}
        {puedeEditar && <Button onClick={onNuevo}><Plus />Nuevo asiento</Button>}
      </div>

      {pendientes > 0 && (
        <p className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
          En FactuGlass hay {[
            resumen!.facturas_sin_traspasar > 0 ? (resumen!.facturas_sin_traspasar === 1 ? "1 factura emitida" : `${resumen!.facturas_sin_traspasar} facturas emitidas`) : null,
            resumen!.cobros_sin_traspasar > 0 ? (resumen!.cobros_sin_traspasar === 1 ? "1 cobro" : `${resumen!.cobros_sin_traspasar} cobros`) : null,
          ].filter(Boolean).join(" y ")} sin pasar a la contabilidad.
          {puedeEditar && <> Pulsa «Traer de FactuGlass».</>}
        </p>
      )}
      {!!descuadre && (
        <p className="rounded-md border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-sm">
          El diario de {ejercicio} está descuadrado en {euros(Math.abs(descuadre))}. Suele venir de asientos importados de ContaSOL que ya no cuadraban allí.
        </p>
      )}

      {error ? <p className="text-sm text-destructive">{(error as Error).message}</p>
        : isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
        : filas.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            {texto || origen || desde || hasta ? "Ningún asiento coincide." : "Todavía no hay asientos en este ejercicio. Puedes crearlos aquí, traer las facturas de FactuGlass o importar ContaSOL desde Ajustes."}
          </p>
        ) : (
          <div className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="hidden w-20 sm:table-cell">N.º</TableHead>
                  <TableHead className="hidden w-28 sm:table-cell">Fecha</TableHead>
                  <TableHead><span className="sm:hidden">Asiento</span><span className="hidden sm:inline">Concepto</span></TableHead>
                  <TableHead className="hidden md:table-cell">Origen</TableHead>
                  <TableHead className="text-right">Importe</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map((a) => (
                  <TableRow key={a.id} className="cursor-pointer" onClick={() => onAbrir(a.id)}>
                    <TableCell className="hidden whitespace-nowrap font-medium tabular-nums sm:table-cell">
                      <button type="button" className="underline-offset-2 hover:underline" onClick={(e) => { e.stopPropagation(); onAbrir(a.id); }}>{a.numero}</button>
                      {a.diario !== 1 && <span className="ml-1 text-xs font-normal text-muted-foreground">diario {a.diario}</span>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{fechaCorta(a.fecha)}</TableCell>
                    <TableCell className="w-full max-w-0">
                      <span className="flex flex-wrap items-baseline gap-x-2 sm:hidden">
                        <span className="font-medium">N.º {a.numero}</span>
                        <span className="text-xs text-muted-foreground">{fechaCorta(a.fecha)}{a.diario !== 1 ? ` · diario ${a.diario}` : ""}</span>
                      </span>
                      <span className="block truncate">{a.concepto || "Sin concepto"}</span>
                      <span className="mt-1 flex flex-wrap gap-1 md:hidden">{etiquetas(a)}</span>
                    </TableCell>
                    <TableCell className="hidden md:table-cell"><span className="flex flex-wrap gap-1">{etiquetas(a)}</span></TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{euros(a.importe)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      <Paginacion pagina={pagina} total={data?.total ?? 0} onCambio={setPagina} />
      {traer && <DialogoTraspaso ejercicio={ejercicio} onCerrar={() => setTraer(false)} />}
    </div>
  );
}

/**
 * «Traer de FactuGlass»: pasa a la contabilidad las facturas emitidas y los cobros de un rango de fechas que aún no
 * tengan asiento. Es lo que en ContaSOL se hace desde Diario › FACTUSOL › Facturas entre fechas.
 */
function DialogoTraspaso({ ejercicio, onCerrar }: { ejercicio: number | null; onCerrar: () => void }) {
  const traspasar = useTraspasarVentas();
  const anio = ejercicio ?? Number(hoy().slice(0, 4));
  const trimestre = anio === Number(hoy().slice(0, 4)) ? fechasTrimestre(anio, trimestreDe(hoy())) : { desde: `${anio}-01-01`, hasta: `${anio}-12-31` };
  const [f, setF] = useState({ desde: trimestre.desde, hasta: trimestre.hasta, facturas: true, cobros: true, importadas: false });
  const [resultado, setResultado] = useState<ResultadoTraspaso | null>(null);

  async function traer() {
    if (!f.desde || !f.hasta || f.hasta < f.desde) return toast.error("Pon desde qué fecha y hasta cuál.");
    if (!f.facturas && !f.cobros) return toast.error("Marca las facturas, los cobros o las dos cosas.");
    try {
      setResultado(await traspasar.mutateAsync(f));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92dvh] max-w-xl">
        <DialogHeader>
          <DialogTitle>Traer de FactuGlass</DialogTitle>
          <DialogDescription>
            Cada factura emitida pasa como un asiento (cliente, ventas, IVA, recargo y retención) con su registro en el libro de IVA repercutido, y cada cobro como otro
            (caja o banco contra el cliente). Lo que ya está pasado no se repite. Las cuentas se eligen en Ajustes.
          </DialogDescription>
        </DialogHeader>
        {resultado ? (
          <div className="space-y-2 text-sm" role="status">
            <p className="font-medium">
              {resultado.facturas === 0 && resultado.cobros === 0 ? "No había nada nuevo que pasar en esas fechas."
                : `Hecho: ${resultado.facturas === 1 ? "1 factura" : `${resultado.facturas} facturas`} y ${resultado.cobros === 1 ? "1 cobro" : `${resultado.cobros} cobros`} pasados a la contabilidad.`}
            </p>
            {resultado.omitidos.length > 0 && (
              <div className="text-destructive">
                <p>{resultado.omitidos.length === 1 ? "1 documento no se ha podido pasar:" : `${resultado.omitidos.length} documentos no se han podido pasar:`}</p>
                <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5">
                  {resultado.omitidos.slice(0, 50).map((o, i) => <li key={i}>{o.tipo === "cobro" ? "Cobro de la factura" : "Factura"} {o.documento}: {o.motivo.replace(/^[a-z_]+: /, "")}</li>)}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo id="tr-desde" etiqueta="Desde"><Input id="tr-desde" type="date" value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })} /></Campo>
            <Campo id="tr-hasta" etiqueta="Hasta"><Input id="tr-hasta" type="date" value={f.hasta} onChange={(e) => setF({ ...f, hasta: e.target.value })} /></Campo>
            <div className="space-y-2 text-sm sm:col-span-2">
              <label className="flex items-center gap-2"><input type="checkbox" checked={f.facturas} onChange={(e) => setF({ ...f, facturas: e.target.checked })} />Facturas emitidas</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={f.cobros} onChange={(e) => setF({ ...f, cobros: e.target.checked })} />Cobros de esas facturas</label>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={f.importadas} onChange={(e) => setF({ ...f, importadas: e.target.checked })} />
                <span>También lo importado de Factusol<span className="block text-xs text-muted-foreground">Normalmente no: esas facturas ya se pasaron a ContaSOL en su día. Márcalo solo si no vas a importar ese periodo de ContaSOL.</span></span>
              </label>
            </div>
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onCerrar}>{resultado ? "Cerrar" : "Cancelar"}</Button>
          {!resultado && <Button onClick={traer} disabled={traspasar.isPending}><ArrowDownToLine />{traspasar.isPending ? "Pasando…" : "Traer"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
