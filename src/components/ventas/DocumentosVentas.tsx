import { useEffect, useState } from "react";
import { FileText, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Selector } from "@/components/proyectos/comunes";
import { useTraspasados } from "@/hooks/useContabilidad";
import { useConvertir, useDocumentos, type DocumentoLista } from "@/hooks/useVentas";
import { euros, fechaCorta } from "@/lib/ventas/calculos";
import { ESTADOS, NOMBRE_TIPO, numeroDocumento, type TipoDocumento } from "@/lib/ventas/tipos";
import { CajaBusqueda, EtiquetaCobro, EtiquetaEstado, Etiqueta, Paginacion, useRetrasado } from "./comunes";

/**
 * Lista de presupuestos, albaranes o facturas: buscar por cliente, NIF, referencia o número; filtrar por año y
 * estado; abrir uno o crear uno nuevo. En Albaranes se marcan varios pendientes del mismo cliente y se facturan juntos.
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
  const [pagina, setPagina] = useState(0);
  const [marcados, setMarcados] = useState<DocumentoLista[]>([]);
  const texto = useRetrasado(busqueda);
  const { data, isLoading, isFetching, error } = useDocumentos({ tipo, ejercicio: ejercicio ? Number(ejercicio) : null, busqueda: texto, estado, pagina });
  const convertir = useConvertir();
  const nombre = NOMBRE_TIPO[tipo];
  const filas = data?.filas ?? [];
  const { data: traspasados } = useTraspasados(tipo === "factura" ? filas.filter((d) => d.estado === "emitida").map((d) => d.id) : []);
  const enConta = (d: DocumentoLista) => !!traspasados?.[d.id];

  useEffect(() => setPagina(0), [texto, ejercicio, estado]);

  const marcar = (d: DocumentoLista, si: boolean) => setMarcados((m) => (si ? [...m.filter((x) => x.id !== d.id), d] : m.filter((x) => x.id !== d.id)));
  async function facturarMarcados() {
    try {
      const id = await convertir.mutateAsync({ origenes: marcados.map((m) => m.id), tipo: "factura" });
      setMarcados([]);
      toast.success(marcados.length === 1 ? "Factura creada en borrador con el albarán." : `Factura creada en borrador con los ${marcados.length} albaranes.`);
      onAbrir(id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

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
          {ESTADOS[tipo].map((e) => <option key={e.valor} value={e.valor}>{e.etiqueta}</option>)}
          {tipo === "factura" && <option value="sin_cobrar">Sin cobrar del todo</option>}
        </Selector>
        {puedeEditar && <Button onClick={() => onNuevo(tipo)}><Plus />Nuev{tipo === "factura" ? "a" : "o"} {nombre.uno.toLowerCase()}</Button>}
      </div>

      {tipo === "albaran" && puedeEditar && marcados.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
          <span>{marcados.length === 1 ? "1 albarán marcado" : `${marcados.length} albaranes marcados`} ({euros(marcados.reduce((t, m) => t + m.total, 0))})</span>
          <Button size="sm" className="ml-auto" onClick={facturarMarcados} disabled={convertir.isPending}><FileText />Facturar juntos</Button>
          <Button size="sm" variant="ghost" onClick={() => setMarcados([])}>Quitar marcas</Button>
        </div>
      )}

      {error ? <p className="text-sm text-destructive">{(error as Error).message}</p>
        : isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
        : filas.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            {texto || ejercicio || estado ? `Ningún ${nombre.uno.toLowerCase()} coincide.` : `Todavía no hay ${nombre.varios.toLowerCase()}.`}
          </p>
        ) : (
          <div className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
            <Table>
              <TableHeader>
                <TableRow>
                  {tipo === "albaran" && puedeEditar && <TableHead className="w-8"><span className="sr-only">Marcar para facturar</span></TableHead>}
                  {/* En el móvil la fila es una ficha: número, fecha y estado van dentro de la celda del cliente. Esa celda («w-full max-w-0»)
                      se queda con el hueco que sobra y corta el texto: la tabla nunca es más ancha que la página. */}
                  <TableHead className="hidden sm:table-cell">Número</TableHead>
                  <TableHead className="hidden sm:table-cell">Fecha</TableHead>
                  <TableHead><span className="sm:hidden">{nombre.uno}</span><span className="hidden sm:inline">Cliente</span></TableHead>
                  <TableHead className="hidden sm:table-cell">Estado</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map((d) => (
                  <TableRow key={d.id} className="cursor-pointer" onClick={() => onAbrir(d.id)}>
                    {tipo === "albaran" && puedeEditar && (
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        {d.estado === "pendiente" && (
                          <input type="checkbox" aria-label={`Marcar el albarán ${numeroDocumento(d)} para facturar`} checked={marcados.some((m) => m.id === d.id)}
                            onChange={(e) => marcar(d, e.target.checked)} />
                        )}
                      </TableCell>
                    )}
                    <TableCell className="hidden whitespace-nowrap font-medium sm:table-cell">
                      <button type="button" className="text-left underline-offset-2 hover:underline" onClick={(e) => { e.stopPropagation(); onAbrir(d.id); }}>{numeroDocumento(d)}</button>
                      {d.rectifica_id && <span className="ml-1 text-xs text-muted-foreground">rectificativa</span>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{fechaCorta(d.fecha)}</TableCell>
                    <TableCell className="w-full max-w-0">
                      <span className="flex flex-wrap items-baseline gap-x-2 sm:hidden">
                        <span className="font-medium">{numeroDocumento(d)}</span>
                        <span className="text-xs text-muted-foreground">{fechaCorta(d.fecha)}{d.rectifica_id ? " · rectificativa" : ""}</span>
                      </span>
                      <span className="block truncate">{d.cliente_nombre}</span>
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
    </div>
  );
}
