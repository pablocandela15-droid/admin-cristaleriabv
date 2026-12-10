import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Selector } from "@/components/proyectos/comunes";
import { useBalance } from "@/hooks/useContabilidad";
import { exportarCsvConta } from "./comunes";
import { csv, totalesBalance } from "@/lib/contabilidad/calculos";
import { euros } from "@/lib/ventas/calculos";

const importe = (n: number) => (n ? euros(n) : "");

/** Balance de sumas y saldos del ejercicio o de un periodo, por cuentas auxiliares o agrupado por los primeros dígitos. */
export function BalanceConta({ ejercicio, digitos, onVerMayor }: { ejercicio: number | null; digitos: number; onVerMayor: (cuenta: string) => void }) {
  const [nivel, setNivel] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const { data: filas = [], isLoading, isFetching, error } = useBalance({ ejercicio, desde, hasta, digitos: nivel ? Number(nivel) : null });
  const t = totalesBalance(filas);

  const exportar = () => exportarCsvConta(`sumas-y-saldos-${ejercicio}.csv`, csv(
    ["Cuenta", "Descripción", "Debe", "Haber", "Saldo deudor", "Saldo acreedor"],
    filas.map((f) => [f.cuenta, f.descripcion, f.debe, f.haber, f.saldo > 0 ? f.saldo : 0, f.saldo < 0 ? -f.saldo : 0]),
  ));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Selector value={nivel} onChange={setNivel} className="w-auto">
          <option value="">Por cuentas auxiliares ({digitos} dígitos)</option>
          <option value="1">Por grupos (1 dígito)</option>
          <option value="2">Por subgrupos (2 dígitos)</option>
          <option value="3">Por cuentas (3 dígitos)</option>
          <option value="4">Por subcuentas (4 dígitos)</option>
        </Selector>
        <Input type="date" aria-label="Desde la fecha" className="w-auto" value={desde} onChange={(e) => setDesde(e.target.value)} />
        <Input type="date" aria-label="Hasta la fecha" className="w-auto" value={hasta} onChange={(e) => setHasta(e.target.value)} />
        {filas.length > 0 && <Button variant="outline" className="ml-auto" onClick={exportar}><Download />Exportar</Button>}
      </div>
      {error ? <p className="text-sm text-destructive">{(error as Error).message}</p>
        : isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
        : filas.length === 0 ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No hay apuntes en {ejercicio}{desde || hasta ? " en esas fechas" : ""}.</p>
        : (
          <div className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cuenta</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Debe</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Haber</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Saldo deudor</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Saldo acreedor</TableHead>
                  <TableHead className="text-right sm:hidden">Saldo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map((f) => (
                  <TableRow key={f.cuenta} className="cursor-pointer" onClick={() => onVerMayor(f.cuenta)}>
                    <TableCell className="w-full max-w-0">
                      <button type="button" className="block max-w-full truncate text-left underline-offset-2 hover:underline" onClick={(e) => { e.stopPropagation(); onVerMayor(f.cuenta); }}>
                        <span className="tabular-nums">{f.cuenta}</span> <span className="text-muted-foreground">{f.descripcion ?? ""}</span>
                      </button>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums md:table-cell">{importe(f.debe)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums md:table-cell">{importe(f.haber)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{f.saldo > 0 ? euros(f.saldo) : ""}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{f.saldo < 0 ? euros(-f.saldo) : ""}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums sm:hidden">{f.saldo === 0 ? "" : `${euros(Math.abs(f.saldo))} ${f.saldo > 0 ? "D" : "H"}`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-medium">Totales</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums md:table-cell">{euros(t.debe)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums md:table-cell">{euros(t.haber)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums sm:table-cell">{euros(t.deudor)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right font-medium tabular-nums sm:table-cell">{euros(t.acreedor)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right font-medium tabular-nums sm:hidden">{t.deudor === t.acreedor ? "Cuadra" : euros(t.deudor - t.acreedor)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
    </div>
  );
}
