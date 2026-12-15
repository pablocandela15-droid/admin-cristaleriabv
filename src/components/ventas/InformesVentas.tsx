import { Fragment, useMemo, useState } from "react";
import { Download, Eye, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Campo, Selector } from "@/components/proyectos/comunes";
import { buscarClientes, useConfigVentas, useExtracto } from "@/hooks/useVentas";
import { euros, fechaCorta, hoy } from "@/lib/ventas/calculos";
import {
  agruparPorCliente, anioDe, compararFacturas, MODOS_EXTRACTO, nombreCliente, sumar, type FilaExtracto, type FiltroExtracto, type ModoExtracto,
} from "@/lib/ventas/informes";
import { abrirPdfInforme, descargarPdfInforme } from "@/lib/ventas/pdfInforme";
import type { ClienteVentas } from "@/lib/ventas/tipos";
import { cn } from "@/lib/utils";
import { BuscadorConLista, useRetrasado } from "./comunes";

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * FactuGlass › Informes: extracto de cobros de las facturas emitidas, como el «Listado de pagos clasificado por
 * proveedor» de Factusol pero de los clientes. Por cliente (cada uno con sus totales) o por facturas (una sola
 * lista), entre dos fechas, de un cliente o de todos, y solo lo pendiente o todo. Se ve aquí y sale en PDF.
 * Pulsar una factura la abre.
 */
export function InformesVentas({ onAbrir }: { onAbrir: (id: string) => void }) {
  const anio = anioDe(hoy());
  const [modo, setModo] = useState<ModoExtracto>("cliente");
  const [desde, setDesde] = useState(anio.desde);
  const [hasta, setHasta] = useState(anio.hasta);
  const [cliente, setCliente] = useState<ClienteVentas | null>(null);
  const [soloPendientes, setSoloPendientes] = useState(true);
  const [trabajando, setTrabajando] = useState(false);
  const { data: config } = useConfigVentas();

  const fechasBien = FECHA.test(desde) && FECHA.test(hasta) && desde <= hasta;
  const filtroVivo: FiltroExtracto = { desde, hasta, cliente_id: cliente?.id ?? null, soloPendientes };
  const filtro = useRetrasado(filtroVivo, 400);
  const { data: filas = [], isLoading, isFetching, error } = useExtracto(fechasBien ? filtro : null);
  const grupos = useMemo(() => (modo === "cliente" ? agruparPorCliente(filas) : []), [modo, filas]);
  const lista = useMemo(() => (modo === "factura" ? [...filas].sort(compararFacturas) : []), [modo, filas]);
  const sumas = useMemo(() => sumar(filas), [filas]);
  const nombreElegido = cliente ? nombreCliente(cliente.codigo == null ? null : String(cliente.codigo), cliente.nombre) : null;

  const pdf = async (descargar: boolean) => {
    if (!fechasBien) { toast.error("Revisa las fechas: «Desde» tiene que ser anterior a «Hasta»."); return; }
    setTrabajando(true);
    try {
      const datos = { modo, filtro, filas, empresa: config?.razon_social ?? null, cliente: nombreElegido };
      await (descargar ? descargarPdfInforme(datos) : abrirPdfInforme(datos));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setTrabajando(false);
    }
  };

  const filaFactura = (f: FilaExtracto, conCliente: boolean) => (
    <TableRow key={f.id} className="cursor-pointer" onClick={() => onAbrir(f.id)}>
      <TableCell className="whitespace-nowrap font-medium">
        <button type="button" className="text-left hover:underline" onClick={(e) => { e.stopPropagation(); onAbrir(f.id); }}>{f.numero}</button>
        <span className="block text-xs font-normal text-muted-foreground sm:hidden">{fechaCorta(f.fecha)}</span>
      </TableCell>
      <TableCell className="hidden whitespace-nowrap sm:table-cell">{fechaCorta(f.fecha)}</TableCell>
      {conCliente && <TableCell className="w-full max-w-0 truncate">{nombreCliente(f.cliente_codigo, f.cliente_nombre)}</TableCell>}
      <TableCell className="whitespace-nowrap text-right tabular-nums">{euros(f.total)}</TableCell>
      <TableCell className="hidden whitespace-nowrap md:table-cell">{fechaCorta(f.fecha_cobro)}</TableCell>
      <TableCell className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{euros(f.cobrado)}</TableCell>
      <TableCell className={cn("whitespace-nowrap text-right font-medium tabular-nums", f.pendiente === 0 && "font-normal text-muted-foreground")}>{euros(f.pendiente)}</TableCell>
    </TableRow>
  );
  const filaTotales = (etiqueta: string, s: { total: number; cobrado: number; pendiente: number }, conCliente: boolean, clave: string) => (
    <TableRow key={clave} className="bg-muted/40 font-semibold hover:bg-muted/40">
      <TableCell colSpan={conCliente ? 2 : 1} className="sm:hidden">{etiqueta}</TableCell>
      <TableCell colSpan={conCliente ? 3 : 2} className="hidden sm:table-cell">{etiqueta}</TableCell>
      <TableCell className="whitespace-nowrap text-right tabular-nums">{euros(s.total)}</TableCell>
      <TableCell className="hidden md:table-cell" />
      <TableCell className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{euros(s.cobrado)}</TableCell>
      <TableCell className="whitespace-nowrap text-right tabular-nums">{euros(s.pendiente)}</TableCell>
    </TableRow>
  );
  const conCliente = modo === "factura";

  return (
    <div className="space-y-3">
      <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,10rem))_minmax(0,1fr)]">
        <Campo id="inf-modo" etiqueta="Extracto">
          <Selector id="inf-modo" value={modo} onChange={(v) => setModo(v as ModoExtracto)}>
            {MODOS_EXTRACTO.map((m) => <option key={m.valor} value={m.valor}>{m.etiqueta}</option>)}
          </Selector>
        </Campo>
        <Campo id="inf-desde" etiqueta="Desde">
          <Input id="inf-desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
        </Campo>
        <Campo id="inf-hasta" etiqueta="Hasta">
          <Input id="inf-hasta" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </Campo>
        <div className="space-y-1">
          <span className="text-sm font-medium leading-none">Cliente</span>
          {cliente ? (
            <div className="flex h-10 items-center gap-2 rounded-md border bg-muted/40 px-3 text-sm">
              <span className="min-w-0 flex-1 truncate">{nombreElegido}</span>
              <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Quitar el cliente (ver todos)" onClick={() => setCliente(null)}><X /></Button>
            </div>
          ) : (
            <BuscadorConLista<ClienteVentas>
              etiqueta="Todos los clientes (busca uno por nombre, NIF o código)"
              buscar={buscarClientes} clave={(c) => c.id} onElegir={setCliente}
              pintar={(c) => (
                <>
                  <span className="block truncate font-medium">{c.nombre}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[c.codigo ? `n.º ${c.codigo}` : null, c.nif, c.poblacion].filter(Boolean).join(" · ")}</span>
                </>
              )}
            />
          )}
        </div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-3">
          <Switch checked={soloPendientes} onCheckedChange={setSoloPendientes} aria-label="Solo facturas con importe pendiente de cobro" />
          Solo las facturas con algo pendiente de cobro
        </label>
        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          <Button variant="outline" onClick={() => pdf(false)} disabled={trabajando || isFetching}><Eye />Ver PDF</Button>
          <Button variant="outline" onClick={() => pdf(true)} disabled={trabajando || isFetching}><Download />Descargar</Button>
        </div>
      </div>

      {!fechasBien ? (
        <p className="text-sm text-destructive">Revisa las fechas: «Desde» tiene que ser anterior a «Hasta».</p>
      ) : error ? (
        <p className="text-sm text-destructive">{(error as Error).message}</p>
      ) : isLoading ? (
        <p className="text-sm text-muted-foreground">Cargando…</p>
      ) : filas.length === 0 ? (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No hay facturas emitidas con estos filtros.</p>
      ) : (
        <>
          <p className={cn("text-sm text-muted-foreground", isFetching && "opacity-60")}>
            {sumas.facturas.toLocaleString("es-ES")} {sumas.facturas === 1 ? "factura" : "facturas"}
            {modo === "cliente" && <> de {grupos.length.toLocaleString("es-ES")} {grupos.length === 1 ? "cliente" : "clientes"}</>}
            {" · "}Total {euros(sumas.total)} · Cobrado {euros(sumas.cobrado)} · Pendiente <span className="font-medium text-foreground">{euros(sumas.pendiente)}</span>
          </p>
          <div className={cn("rounded-md border", isFetching && "opacity-60")}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Factura</TableHead>
                  <TableHead className="hidden sm:table-cell">Fecha</TableHead>
                  {conCliente && <TableHead>Cliente</TableHead>}
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="hidden md:table-cell">Fec. cobro</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Cobrado</TableHead>
                  <TableHead className="text-right">Pendiente</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {modo === "cliente"
                  ? grupos.map((g) => (
                    <Fragment key={g.clave}>
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={6} className="pt-4 font-semibold">Cliente: {nombreCliente(g.codigo, g.nombre)}</TableCell>
                      </TableRow>
                      {g.filas.map((f) => filaFactura(f, false))}
                      {filaTotales("Totales del cliente", g, false, `t-${g.clave}`)}
                    </Fragment>
                  ))
                  : lista.map((f) => filaFactura(f, true))}
                {filaTotales("Totales generales", sumas, conCliente, "t-generales")}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
