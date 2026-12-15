import { useEffect, useRef, useState, type MouseEvent as EventoRaton, type ReactNode } from "react";
import { FileText, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Selector } from "@/components/proyectos/comunes";
import { useTraspasados } from "@/hooks/useContabilidad";
import { useConvertir, useDocumentos, useTotalesDocumentos, type DocumentoLista, type TotalesLista } from "@/hooks/useVentas";
import { euros, fechaCorta } from "@/lib/ventas/calculos";
import { ESTADOS, NOMBRE_TIPO, numeroDocumento, type TipoDocumento } from "@/lib/ventas/tipos";
import {
  columnasFiltradas, hayFiltrosColumnas, ORDEN_POR_DEFECTO, rangoArrastre, seleccionTrasArrastre, SIN_FILTROS, type FiltrosColumnas, type Orden,
} from "@/lib/ventas/filtrosColumnas";
import { cn } from "@/lib/utils";
import { CajaBusqueda, EtiquetaCobro, EtiquetaEstado, Etiqueta, Paginacion, useRetrasado } from "./comunes";
import { FiltroCliente, FiltroEstado, FiltroFecha, FiltroNumero, FiltroTotal, TituloFiltrable } from "./FiltrosTitulos";

/**
 * Lista de presupuestos, albaranes o facturas: buscar por cliente, NIF, referencia o número; filtrar por año y
 * estado; abrir uno o crear uno nuevo. Cada título de columna ordena y filtra (como el autofiltro de Excel).
 * Las filas se eligen arrastrando con el ratón (Ctrl/⌘ para sumar) o con su casilla, y abajo sale una barra como la
 * de Excel con cuántas hay y la suma. En Albaranes, los pendientes elegidos se facturan juntos.
 */
const etiquetas = (d: DocumentoLista, enConta: boolean) => (
  <>
    <EtiquetaEstado d={d} />
    <EtiquetaCobro d={d} />
    {d.origen === "factusol" && <Etiqueta tono="gris">Factusol</Etiqueta>}
    {/* Como la marca «traspasada» de Factusol: la factura ya tiene su asiento en ContaGlass. */}
    {enConta && <Etiqueta tono="gris">ContaGlass</Etiqueta>}
  </>
);

export function DocumentosVentas({ tipo, ejercicios, puedeEditar, onAbrir, onNuevo }: {
  tipo: TipoDocumento; ejercicios: number[]; puedeEditar: boolean; onAbrir: (id: string) => void; onNuevo: (tipo: TipoDocumento) => void;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [ejercicio, setEjercicio] = useState("");
  const [estado, setEstado] = useState("");
  const [columnas, setColumnas] = useState<FiltrosColumnas>(SIN_FILTROS);
  const [orden, setOrden] = useState<Orden>(ORDEN_POR_DEFECTO);
  const [pagina, setPagina] = useState(0);
  const [marcados, setMarcados] = useState<DocumentoLista[]>([]);
  const texto = useRetrasado(busqueda);
  const columnasRetrasadas = useRetrasado(columnas);
  const filtro = { tipo, ejercicio: ejercicio ? Number(ejercicio) : null, busqueda: texto, estado, columnas: columnasRetrasadas };
  const { data, isLoading, isFetching, error } = useDocumentos({ ...filtro, pagina, orden });
  const { data: totales } = useTotalesDocumentos(filtro);
  const convertir = useConvertir();
  const nombre = NOMBRE_TIPO[tipo];
  const filas = data?.filas ?? [];
  const { data: traspasados } = useTraspasados(tipo === "factura" ? filas.filter((d) => d.estado === "emitida").map((d) => d.id) : []);
  const enConta = (d: DocumentoLista) => !!traspasados?.[d.id];
  const filtradas = columnasFiltradas(columnas);
  const hayFiltros = hayFiltrosColumnas(columnas) || !!estado;
  const cambiar = (c: Partial<FiltrosColumnas>) => setColumnas((f) => ({ ...f, ...c }));
  const opcionesEstado = [...ESTADOS[tipo], ...(tipo === "factura" ? [{ valor: "sin_cobrar", etiqueta: "Sin cobrar del todo" }] : [])];

  useEffect(() => setPagina(0), [texto, ejercicio, estado, columnasRetrasadas, orden]);

  // ─── Elegir filas arrastrando ────────────────────────────────────────────
  // Se pulsa con el botón izquierdo sobre una fila (también sobre su casilla) y, sin soltar, se pasa por otras:
  // quedan elegidas todas las del tramo. Un clic sin arrastrar sigue abriendo el documento. Con Ctrl/⌘ el tramo se
  // suma a lo elegido (o lo quita si se empezó sobre una fila ya elegida); Mayús+clic elige desde la última fila
  // pulsada, como en Excel. La fila bajo el ratón se busca por su posición en cada movimiento (no con «mouseenter»,
  // que no llega si se empieza en la casilla o el navegador no lo manda mientras se arrastra).
  const arrastre = useRef<{ desde: number; hasta: number; sumar: boolean; quitar: boolean; base: DocumentoLista[]; x: number; y: number } | null>(null);
  const huboArrastre = useRef(false);
  const ancla = useRef<number | null>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const marcado = (d: DocumentoLista) => marcados.some((m) => m.id === d.id);
  const filasRef = useRef(filas);
  filasRef.current = filas;

  useEffect(() => {
    if (!arrastrando) return;
    const mover = (e: MouseEvent) => {
      const a = arrastre.current;
      if (!a) return;
      // Un temblor de unos píxeles al hacer clic no es arrastrar.
      if (!huboArrastre.current && Math.abs(e.clientX - a.x) < 4 && Math.abs(e.clientY - a.y) < 4) return;
      const tr = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("tr[data-indice]");
      const i = tr ? Number(tr.dataset.indice) : a.hasta;
      if (!huboArrastre.current || i !== a.hasta) {
        a.hasta = i;
        huboArrastre.current = true;
        setMarcados(seleccionTrasArrastre(a.base, rangoArrastre(filasRef.current, a.desde, a.hasta), a));
      }
    };
    const soltar = () => { arrastre.current = null; setArrastrando(false); };
    window.addEventListener("mousemove", mover);
    window.addEventListener("mouseup", soltar);
    return () => { window.removeEventListener("mousemove", mover); window.removeEventListener("mouseup", soltar); };
  }, [arrastrando]);

  function empezarArrastre(e: EventoRaton, i: number) {
    if (e.button !== 0 || e.shiftKey || (e.target as HTMLElement).closest("a,select,textarea,input:not([type=checkbox])")) return;
    const sumar = e.ctrlKey || e.metaKey;
    arrastre.current = { desde: i, hasta: i, sumar, quitar: sumar && marcado(filas[i]), base: marcados, x: e.clientX, y: e.clientY };
    huboArrastre.current = false;
    // Que no se seleccione el texto de la tabla (en la casilla no, para que el clic la siga marcando).
    if (!(e.target as HTMLElement).closest("input")) e.preventDefault();
    setArrastrando(true);
  }
  function pulsarFila(e: EventoRaton, d: DocumentoLista, i: number) {
    if (huboArrastre.current) { huboArrastre.current = false; return; }
    if (e.shiftKey && ancla.current != null) {
      e.preventDefault();
      setMarcados((m) => seleccionTrasArrastre(m, rangoArrastre(filas, ancla.current!, i), { sumar: true, quitar: false }));
      return;
    }
    ancla.current = i;
    if (e.ctrlKey || e.metaKey) { marcar(d, !marcado(d)); return; }
    onAbrir(d.id);
  }
  function pulsarCasilla(e: EventoRaton, d: DocumentoLista, i: number) {
    e.stopPropagation();
    if (huboArrastre.current) { huboArrastre.current = false; e.preventDefault(); return; }
    if (e.shiftKey && ancla.current != null) {
      e.preventDefault();
      setMarcados((m) => seleccionTrasArrastre(m, rangoArrastre(filas, ancla.current!, i), { sumar: true, quitar: false }));
      return;
    }
    ancla.current = i;
    marcar(d, !marcado(d));
  }

  const marcar = (d: DocumentoLista, si: boolean) => setMarcados((m) => (si ? [...m.filter((x) => x.id !== d.id), d] : m.filter((x) => x.id !== d.id)));
  const todosEnPagina = filas.length > 0 && filas.every(marcado);
  const marcarPagina = (si: boolean) => setMarcados((m) => (si ? [...m.filter((x) => !filas.some((f) => f.id === x.id)), ...filas] : m.filter((x) => !filas.some((f) => f.id === x.id))));
  const albaranesPendientes = marcados.filter((m) => m.estado === "pendiente");

  async function facturarMarcados() {
    try {
      const id = await convertir.mutateAsync({ origenes: albaranesPendientes.map((m) => m.id), tipo: "factura" });
      setMarcados([]);
      toast.success(albaranesPendientes.length === 1 ? "Factura creada en borrador con el albarán." : `Factura creada en borrador con los ${albaranesPendientes.length} albaranes.`);
      onAbrir(id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const titulo = (props: Omit<Parameters<typeof TituloFiltrable>[0], "orden" | "onOrden">) => <TituloFiltrable orden={orden} onOrden={setOrden} {...props} />;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <CajaBusqueda etiqueta={`Buscar ${nombre.varios.toLowerCase()} por cliente, NIF, referencia o número`} valor={busqueda} onCambio={setBusqueda} className="min-w-[220px]" />
        <Selector value={ejercicio} onChange={setEjercicio} className="w-auto">
          <option value="">Todos los años</option>
          {ejercicios.map((e) => <option key={e} value={e}>{e}</option>)}
        </Selector>
        <Selector value={estado} onChange={setEstado} className="w-auto">
          <option value="">Todos los estados</option>
          {opcionesEstado.map((e) => <option key={e.valor} value={e.valor}>{e.etiqueta}</option>)}
        </Selector>
        {puedeEditar && <Button onClick={() => onNuevo(tipo)}><Plus />Nuev{tipo === "factura" ? "a" : "o"} {nombre.uno.toLowerCase()}</Button>}
      </div>

      {hayFiltros && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Filtrando por {[filtradas.numero && "número", filtradas.fecha && "fecha", filtradas.cliente && "cliente", estado && "estado", filtradas.total && "total"].filter(Boolean).join(", ")}.</span>
          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => { setColumnas(SIN_FILTROS); setEstado(""); }}><X />Quitar filtros</Button>
        </div>
      )}

      {error ? <p className="text-sm text-destructive">{(error as Error).message}</p>
        : isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
        : filas.length === 0 && !texto && !ejercicio && !hayFiltros ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Todavía no hay {nombre.varios.toLowerCase()}.</p>
        ) : (
          <div className={cn(isFetching ? "opacity-70 transition-opacity" : "transition-opacity", arrastrando && "select-none")}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    <input type="checkbox" aria-label="Elegir todas las filas de esta página" checked={todosEnPagina} disabled={filas.length === 0}
                      onChange={(e) => marcarPagina(e.target.checked)} />
                  </TableHead>
                  {/* En el móvil la fila es una ficha: número, fecha y estado van dentro de la celda del cliente. Esa celda («w-full max-w-0»)
                      se queda con el hueco que sobra y corta el texto: la tabla nunca es más ancha que la página. Su título reúne
                      en el móvil los filtros de las columnas que no se ven. */}
                  <TableHead className="hidden sm:table-cell">
                    {titulo({ titulo: "Número", campos: ["numero"], activo: filtradas.numero, onQuitar: () => cambiar({ numeroDesde: "", numeroHasta: "" }),
                      children: <FiltroNumero f={columnas} cambiar={cambiar} /> })}
                  </TableHead>
                  <TableHead className="hidden sm:table-cell">
                    {titulo({ titulo: "Fecha", campos: ["fecha"], activo: filtradas.fecha, onQuitar: () => cambiar({ fechaDesde: "", fechaHasta: "" }),
                      children: <FiltroFecha f={columnas} cambiar={cambiar} /> })}
                  </TableHead>
                  <TableHead className="hidden whitespace-nowrap md:table-cell">Cód. cliente</TableHead>
                  <TableHead>
                    <span className="sm:hidden">
                      {titulo({
                        titulo: nombre.uno, campos: ["fecha", "numero", "cliente_nombre", "estado"],
                        activo: filtradas.numero || filtradas.fecha || filtradas.cliente || !!estado,
                        onQuitar: () => { cambiar({ numeroDesde: "", numeroHasta: "", fechaDesde: "", fechaHasta: "", cliente: "" }); setEstado(""); },
                        children: <>
                          <FiltroCliente f={columnas} cambiar={cambiar} id="f-cliente-movil" />
                          <FiltroFecha f={columnas} cambiar={cambiar} id="f-fecha-movil" />
                          <FiltroNumero f={columnas} cambiar={cambiar} id="f-numero-movil" />
                          <FiltroEstado estado={estado} onEstado={setEstado} opciones={opcionesEstado} />
                        </>,
                      })}
                    </span>
                    <span className="hidden sm:inline">
                      {titulo({ titulo: "Cliente", campos: ["cliente_nombre"], activo: filtradas.cliente, onQuitar: () => cambiar({ cliente: "" }),
                        children: <FiltroCliente f={columnas} cambiar={cambiar} /> })}
                    </span>
                  </TableHead>
                  <TableHead className="hidden sm:table-cell">
                    {titulo({ titulo: "Estado", campos: ["estado"], activo: !!estado, onQuitar: () => setEstado(""),
                      children: <FiltroEstado estado={estado} onEstado={setEstado} opciones={opcionesEstado} /> })}
                  </TableHead>
                  <TableHead className="text-right">
                    {titulo({ titulo: "Total", campos: ["total"], activo: filtradas.total, onQuitar: () => cambiar({ totalDesde: "", totalHasta: "" }), alinear: "end",
                      children: <FiltroTotal f={columnas} cambiar={cambiar} /> })}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="py-6 text-center text-sm text-muted-foreground">Ningún {nombre.uno.toLowerCase()} coincide con los filtros.</TableCell>
                  </TableRow>
                )}
                {filas.map((d, i) => (
                  <TableRow key={d.id} data-indice={i} className="cursor-pointer" data-state={marcado(d) ? "selected" : undefined} aria-selected={marcado(d)}
                    onMouseDown={(e) => empezarArrastre(e, i)} onClick={(e) => pulsarFila(e, d, i)}>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Elegir ${nombre.articulo} ${numeroDocumento(d)}`} checked={marcado(d)} readOnly
                        onClick={(e) => pulsarCasilla(e, d, i)} />
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap font-medium sm:table-cell">
                      <button type="button" className="text-left underline-offset-2 hover:underline" onClick={(e) => { e.stopPropagation(); pulsarFila(e, d, i); }}>{numeroDocumento(d)}</button>
                      {d.rectifica_id && <span className="ml-1 text-xs text-muted-foreground">rectificativa</span>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{fechaCorta(d.fecha)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap tabular-nums text-muted-foreground md:table-cell">{d.cliente_codigo ?? "—"}</TableCell>
                    <TableCell className="w-full max-w-0">
                      <span className="flex flex-wrap items-baseline gap-x-2 sm:hidden">
                        <span className="font-medium">{numeroDocumento(d)}</span>
                        <span className="text-xs text-muted-foreground">{fechaCorta(d.fecha)}{d.rectifica_id ? " · rectificativa" : ""}</span>
                      </span>
                      <span className="block truncate">
                        {d.cliente_codigo && <span className="mr-1 tabular-nums text-muted-foreground md:hidden" title="Código de cliente">{d.cliente_codigo} ·</span>}
                        <span>{d.cliente_nombre}</span>
                      </span>
                      {d.referencia && <span className="block truncate text-xs text-muted-foreground">{d.referencia}</span>}
                      <span className="mt-1 flex flex-wrap gap-1 sm:hidden">{etiquetas(d, enConta(d))}</span>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <span className="flex flex-wrap gap-1">{etiquetas(d, enConta(d))}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{euros(d.total)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      <Paginacion pagina={pagina} total={data?.total ?? 0} onCambio={setPagina} />

      {(filas.length > 0 || marcados.length > 0) && (
        <BarraPie totales={totales} marcados={marcados} nombre={nombre} onQuitar={() => setMarcados([])}
          accion={tipo === "albaran" && puedeEditar && marcados.length > 0 && (
            <Button size="sm" onClick={facturarMarcados} disabled={convertir.isPending || albaranesPendientes.length === 0}
              title={albaranesPendientes.length < marcados.length ? "Solo se facturan los albaranes pendientes" : undefined}>
              <FileText />Facturar juntos{albaranesPendientes.length < marcados.length ? ` (${albaranesPendientes.length} pendientes)` : ""}
            </Button>
          )} />
      )}
    </div>
  );
}

const plural = (n: number, nombre: { uno: string; varios: string }) => `${n.toLocaleString("es-ES")} ${(n === 1 ? nombre.uno : nombre.varios).toLowerCase()}`;

/**
 * Barra de abajo, como la de Excel y el pie de las listas de Factusol. Siempre: cuántos documentos cumplen los filtros
 * (año, periodo, estado, buscador…) y la suma de su total y base imponible, de todas las páginas; las facturas
 * anuladas se cuentan pero no suman. Si hay filas elegidas, además cuántas, su suma y la media. Se queda pegada al pie
 * de la pantalla mientras se baja por la tabla.
 */
export function BarraPie({ totales, marcados, nombre, onQuitar, accion }: {
  totales: TotalesLista | undefined; marcados: DocumentoLista[]; nombre: { uno: string; varios: string }; onQuitar: () => void; accion?: ReactNode;
}) {
  const suma = marcados.reduce((t, m) => t + m.total, 0);
  const base = marcados.reduce((t, m) => t + m.base_imponible, 0);
  return (
    <div role="status" aria-live="polite" aria-label="Totales"
      className="sticky bottom-0 z-20 space-y-1 rounded-md border bg-background/95 px-3 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] text-sm shadow-md backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {totales ? (
          <>
            <span className="font-medium">{plural(totales.documentos, nombre)}</span>
            <span>Total: <span className="font-semibold tabular-nums">{euros(totales.total)}</span></span>
            <span className="text-muted-foreground">Base imponible: <span className="tabular-nums">{euros(totales.base_imponible)}</span></span>
            {totales.anulados > 0 && <span className="text-xs text-muted-foreground">({totales.anulados} anulad{totales.anulados === 1 ? "a" : "as"}, sin sumar)</span>}
          </>
        ) : <span className="text-muted-foreground">Sumando…</span>}
      </div>
      {marcados.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-primary/30 pt-1">
          <span className="font-medium text-primary">{plural(marcados.length, nombre)} elegid{nombre.uno === "Factura" ? "a" : "o"}{marcados.length === 1 ? "" : "s"}</span>
          <span>Suma: <span className="font-semibold tabular-nums">{euros(suma)}</span></span>
          <span className="text-muted-foreground">Base imponible: <span className="tabular-nums">{euros(base)}</span></span>
          {marcados.length > 1 && <span className="text-muted-foreground">Media: <span className="tabular-nums">{euros(suma / marcados.length)}</span></span>}
          <span className="ml-auto flex items-center gap-2">
            {accion}
            <Button size="sm" variant="ghost" onClick={onQuitar}><X />Quitar selección</Button>
          </span>
        </div>
      )}
    </div>
  );
}
