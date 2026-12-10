import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMayor, usePuntear } from "@/hooks/useContabilidad";
import { csv, saldosAcumulados } from "@/lib/contabilidad/calculos";
import type { CuentaConta } from "@/lib/contabilidad/tipos";
import { euros, fechaCorta } from "@/lib/ventas/calculos";
import { CajaCuenta, exportarCsvConta } from "./comunes";

const importe = (n: number) => (n ? euros(n) : "");

/**
 * Mayor (extracto) de una cuenta: sus apuntes con el saldo que va quedando. Con una cuenta de grupo («430») salen los
 * de todas las que empiezan por ella. Los apuntes se pueden puntear (marcar como comprobados, p. ej. contra el banco).
 */
export function MayorConta({ ejercicio, digitos, cuenta, onCuenta, puedeEditar, onAbrirAsiento }: {
  ejercicio: number | null; digitos: number; cuenta: string; onCuenta: (c: string) => void; puedeEditar: boolean; onAbrirAsiento: (id: string) => void;
}) {
  const [nombre, setNombre] = useState<string | null>(null);
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const { data, isLoading, isFetching, error } = useMayor({ cuenta, ejercicio, desde, hasta });
  const puntear = usePuntear();
  const apuntes = data?.apuntes ?? [];
  const saldos = saldosAcumulados(data?.saldo_anterior ?? 0, apuntes);
  const debe = apuntes.reduce((t, a) => t + a.debe, 0);
  const haber = apuntes.reduce((t, a) => t + a.haber, 0);
  const saldoFinal = saldos.length ? saldos[saldos.length - 1] : data?.saldo_anterior ?? 0;
  const deGrupo = cuenta.length > 0 && cuenta.length < digitos;

  const exportar = () => exportarCsvConta(`mayor-${cuenta}-${ejercicio}.csv`, csv(
    ["Fecha", "Asiento", ...(deGrupo ? ["Cuenta"] : []), "Concepto", "Documento", "Debe", "Haber", "Saldo"],
    apuntes.map((a, i) => [a.fecha, a.numero, ...(deGrupo ? [a.cuenta] : []), a.concepto, a.documento, a.debe, a.haber, saldos[i]]),
  ));

  async function marcar(id: string, valor: boolean) {
    try {
      await puntear.mutateAsync({ apuntes: [id], valor });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start gap-2">
        <CajaCuenta className="w-full sm:w-64" etiqueta="Cuenta (código o nombre)" valor={cuenta} nombreInicial={nombre} digitos={digitos} soloAuxiliares={false}
          onCambio={(codigo, c: CuentaConta | null) => { setNombre(c?.descripcion ?? null); onCuenta(codigo); }} />
        <Input type="date" aria-label="Desde la fecha" className="w-auto" value={desde} onChange={(e) => setDesde(e.target.value)} />
        <Input type="date" aria-label="Hasta la fecha" className="w-auto" value={hasta} onChange={(e) => setHasta(e.target.value)} />
        {apuntes.length > 0 && <Button variant="outline" className="ml-auto" onClick={exportar}><Download />Exportar</Button>}
      </div>

      {!cuenta ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Escribe una cuenta para ver su mayor. Con una de grupo (por ejemplo 430) salen todas las que empiezan por ella.</p>
        : error ? <p className="text-sm text-destructive">{(error as Error).message}</p>
        : isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
        : apuntes.length === 0 && !data?.saldo_anterior ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Esa cuenta no tiene apuntes en {ejercicio}{desde || hasta ? " en esas fechas" : ""}.</p>
        : (
          <div className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
            <p className="pb-1 text-sm text-muted-foreground">
              {apuntes.length === 1 ? "1 apunte" : `${apuntes.length.toLocaleString("es-ES")} apuntes`} · Saldo{" "}
              <span className="font-medium text-foreground tabular-nums">{euros(Math.abs(saldoFinal))}</span> {saldoFinal > 0 ? "deudor" : saldoFinal < 0 ? "acreedor" : ""}
              {apuntes.length >= 5000 && " · Solo se enseñan los 5.000 primeros: acota las fechas."}
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8"><span className="sr-only">Punteado</span></TableHead>
                  <TableHead className="hidden w-24 sm:table-cell">Fecha</TableHead>
                  <TableHead className="hidden w-16 sm:table-cell">Asiento</TableHead>
                  <TableHead>Concepto</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Debe</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Haber</TableHead>
                  {/* En el móvil, importe y saldo van en la misma celda (uno encima del otro) para dejarle sitio al concepto. */}
                  <TableHead className="text-right md:hidden">Importe<span className="sm:hidden"> y saldo</span></TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Saldo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(data?.saldo_anterior ?? 0) !== 0 && (
                  <TableRow>
                    <TableCell /><TableCell className="hidden sm:table-cell" /><TableCell className="hidden sm:table-cell" />
                    <TableCell className="text-muted-foreground">Saldo anterior</TableCell>
                    <TableCell className="hidden md:table-cell" /><TableCell className="hidden md:table-cell" />
                    <TableCell className="whitespace-nowrap text-right tabular-nums md:hidden"><span className="sm:hidden">{euros(data!.saldo_anterior)}</span></TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{euros(data!.saldo_anterior)}</TableCell>
                  </TableRow>
                )}
                {apuntes.map((a, i) => (
                  <TableRow key={a.id} className="cursor-pointer" onClick={() => onAbrirAsiento(a.asiento_id)}>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Puntear el apunte del ${fechaCorta(a.fecha)}`} disabled={!puedeEditar || puntear.isPending} checked={a.punteado} onChange={(e) => marcar(a.id, e.target.checked)} />
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{fechaCorta(a.fecha)}</TableCell>
                    <TableCell className="hidden tabular-nums sm:table-cell">{a.numero}</TableCell>
                    <TableCell className="w-full max-w-0">
                      <span className="block text-xs text-muted-foreground sm:hidden">{fechaCorta(a.fecha)} · asiento {a.numero}</span>
                      <span className="block truncate">{a.concepto || "Sin concepto"}</span>
                      {(a.documento || deGrupo) && <span className="block truncate text-xs text-muted-foreground">{[deGrupo ? a.cuenta : null, a.documento].filter(Boolean).join(" · ")}</span>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums md:table-cell">{importe(a.debe)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums md:table-cell">{importe(a.haber)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums md:hidden">
                      {a.haber ? `−${euros(a.haber)}` : euros(a.debe)}
                      <span className="block text-xs text-muted-foreground sm:hidden">{euros(saldos[i])}</span>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{euros(saldos[i])}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell /><TableCell className="hidden sm:table-cell" /><TableCell className="hidden sm:table-cell" />
                  <TableCell className="font-medium">Sumas</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums md:table-cell">{euros(debe)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums md:table-cell">{euros(haber)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right font-medium tabular-nums md:hidden"><span className="sm:hidden">{euros(saldoFinal)}</span></TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums sm:table-cell">{euros(saldoFinal)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
    </div>
  );
}
