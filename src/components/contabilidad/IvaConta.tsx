import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Selector } from "@/components/proyectos/comunes";
import { Etiqueta } from "@/components/ventas/comunes";
import { useLibroIva } from "@/hooks/useContabilidad";
import { exportarCsvConta } from "./comunes";
import { csv, fechasTrimestre } from "@/lib/contabilidad/calculos";
import type { LibroIva, RegistroIva } from "@/lib/contabilidad/tipos";
import { cantidad, euros, fechaCorta } from "@/lib/ventas/calculos";

interface PorTipo { iva_pct: number; base: number; cuota: number; recargo: number }

/** Bases y cuotas de unos registros, agrupadas por tipo de IVA (lo que pide la liquidación). */
function porTipo(registros: RegistroIva[]): PorTipo[] {
  const m = new Map<number, PorTipo>();
  for (const r of registros) {
    for (const l of r.lineas) {
      const t = m.get(l.iva_pct) ?? { iva_pct: l.iva_pct, base: 0, cuota: 0, recargo: 0 };
      t.base += l.base; t.cuota += l.cuota; t.recargo += l.recargo;
      m.set(l.iva_pct, t);
    }
  }
  return [...m.values()].sort((a, b) => b.iva_pct - a.iva_pct);
}
const suma = (rs: RegistroIva[], k: "base" | "cuota" | "recargo" | "retencion" | "total") => Math.round(rs.reduce((t, r) => t + r[k], 0) * 100) / 100;

/**
 * Libros de IVA: facturas emitidas (repercutido) y recibidas (soportado), por trimestre o entre fechas, con el
 * resumen por tipos y la diferencia entre lo repercutido y lo soportado deducible del periodo.
 */
export function IvaConta({ ejercicio, onAbrirAsiento }: { ejercicio: number | null; onAbrirAsiento: (id: string) => void }) {
  const [libro, setLibro] = useState<LibroIva>("repercutido");
  const [periodo, setPeriodo] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  useEffect(() => {
    if (periodo === "fechas") return;
    const f = periodo && ejercicio ? fechasTrimestre(ejercicio, Number(periodo)) : { desde: "", hasta: "" };
    setDesde(f.desde);
    setHasta(f.hasta);
  }, [periodo, ejercicio]);

  const repercutido = useLibroIva({ libro: "repercutido", ejercicio, desde, hasta });
  const soportado = useLibroIva({ libro: "soportado", ejercicio, desde, hasta });
  const actual = libro === "repercutido" ? repercutido : soportado;
  const filas = useMemo(() => actual.data ?? [], [actual.data]);
  const tipos = useMemo(() => porTipo(filas), [filas]);
  const cuotaRepercutida = suma(repercutido.data ?? [], "cuota") + suma(repercutido.data ?? [], "recargo");
  const cuotaDeducible = suma((soportado.data ?? []).filter((r) => r.deducible), "cuota");
  const resultado = Math.round((cuotaRepercutida - cuotaDeducible) * 100) / 100;

  const exportar = () => exportarCsvConta(`iva-${libro}-${ejercicio}${periodo && periodo !== "fechas" ? `-${periodo}T` : ""}.csv`, csv(
    ["N.º", "Fecha", "Factura", "Nombre", "NIF", "Base", "Cuota de IVA", "Recargo", "Retención", "Total", ...(libro === "soportado" ? ["Deducible"] : [])],
    filas.map((r) => [r.numero, r.fecha, r.factura, r.nombre, r.nif, r.base, r.cuota, r.recargo, r.retencion, r.total, ...(libro === "soportado" ? [r.deducible ? "Sí" : "No"] : [])]),
  ));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Selector value={libro} onChange={(v) => setLibro(v as LibroIva)} className="w-auto">
          <option value="repercutido">Facturas emitidas (repercutido)</option>
          <option value="soportado">Facturas recibidas (soportado)</option>
        </Selector>
        <Selector value={periodo} onChange={setPeriodo} className="w-auto">
          <option value="">Todo el ejercicio</option>
          {[1, 2, 3, 4].map((t) => <option key={t} value={t}>{t}.º trimestre</option>)}
          <option value="fechas">Entre fechas</option>
        </Selector>
        {periodo === "fechas" && (
          <>
            <Input type="date" aria-label="Desde la fecha" className="w-auto" value={desde} onChange={(e) => setDesde(e.target.value)} />
            <Input type="date" aria-label="Hasta la fecha" className="w-auto" value={hasta} onChange={(e) => setHasta(e.target.value)} />
          </>
        )}
        {filas.length > 0 && <Button variant="outline" className="ml-auto" onClick={exportar}><Download />Exportar</Button>}
      </div>

      {(repercutido.data?.length || soportado.data?.length) ? (
        <div className="grid gap-2 rounded-md border p-3 text-sm sm:grid-cols-3" role="status">
          <p>IVA repercutido<span className="block text-base font-medium tabular-nums">{euros(cuotaRepercutida)}</span></p>
          <p>IVA soportado deducible<span className="block text-base font-medium tabular-nums">{euros(cuotaDeducible)}</span></p>
          <p>{resultado >= 0 ? "Diferencia a ingresar" : "Diferencia a compensar o devolver"}<span className="block text-base font-medium tabular-nums">{euros(Math.abs(resultado))}</span></p>
          <p className="text-xs text-muted-foreground sm:col-span-3">Es la suma de los libros en el periodo elegido, para comprobar el modelo 303 con la gestoría. No tiene en cuenta prorratas, regímenes especiales ni compensaciones de periodos anteriores.</p>
        </div>
      ) : null}

      {actual.error ? <p className="text-sm text-destructive">{(actual.error as Error).message}</p>
        : actual.isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
        : filas.length === 0 ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No hay registros en el libro de IVA {libro} en ese periodo.</p>
        : (
          <div className={actual.isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
            {tipos.length > 0 && (
              <p className="flex flex-wrap gap-x-4 gap-y-0.5 pb-1 text-sm text-muted-foreground">
                {tipos.map((t) => (
                  <span key={t.iva_pct}>
                    Al {cantidad(t.iva_pct, 2)} %: base <span className="text-foreground tabular-nums">{euros(t.base)}</span>, cuota <span className="text-foreground tabular-nums">{euros(t.cuota)}</span>
                    {Math.round(t.recargo * 100) !== 0 && <>, recargo <span className="text-foreground tabular-nums">{euros(t.recargo)}</span></>}
                  </span>
                ))}
              </p>
            )}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="hidden w-14 md:table-cell">N.º</TableHead>
                  <TableHead className="hidden w-24 sm:table-cell">Fecha</TableHead>
                  <TableHead>Factura</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Base</TableHead>
                  <TableHead className="hidden text-right md:table-cell">IVA</TableHead>
                  <TableHead className="hidden text-right lg:table-cell">Recargo</TableHead>
                  <TableHead className="hidden text-right lg:table-cell">Retención</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map((r) => (
                  <TableRow key={r.id} className={r.asiento_id ? "cursor-pointer" : undefined} onClick={() => r.asiento_id && onAbrirAsiento(r.asiento_id)}>
                    <TableCell className="hidden tabular-nums md:table-cell">{r.numero}</TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{fechaCorta(r.fecha)}</TableCell>
                    <TableCell className="w-full max-w-0">
                      <span className="block truncate"><span className="font-medium">{r.factura ?? "Sin número"}</span> <span className="text-muted-foreground">{r.nombre}</span></span>
                      <span className="block truncate text-xs text-muted-foreground">
                        <span className="sm:hidden">{fechaCorta(r.fecha)} · </span>{[r.nif, r.tipo_operacion !== "interior" ? r.tipo_operacion.replace(/_/g, " ") : null].filter(Boolean).join(" · ")}
                        <span className="md:hidden"> · base {euros(r.base)} · IVA {euros(r.cuota)}</span>
                      </span>
                      {libro === "soportado" && !r.deducible && <Etiqueta tono="ambar">No deducible</Etiqueta>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums md:table-cell">{euros(r.base)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums md:table-cell">{euros(r.cuota)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums lg:table-cell">{r.recargo ? euros(r.recargo) : ""}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums lg:table-cell">{r.retencion ? euros(r.retencion) : ""}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{euros(r.total)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="hidden md:table-cell" /><TableCell className="hidden sm:table-cell" />
                  <TableCell className="font-medium">{filas.length === 1 ? "1 factura" : `${filas.length.toLocaleString("es-ES")} facturas`}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums md:table-cell">{euros(suma(filas, "base"))}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums md:table-cell">{euros(suma(filas, "cuota"))}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums lg:table-cell">{euros(suma(filas, "recargo"))}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums lg:table-cell">{euros(suma(filas, "retencion"))}</TableCell>
                  <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">{euros(suma(filas, "total"))}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
    </div>
  );
}
