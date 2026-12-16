import { useState } from "react";
import { Casilla, Estado, RangoCuentas, Salidas, TablaInforme, cifra, codigoRango, importe, nombreArchivoConta, td, tdD, th, thD, useExcluir, usePeriodo } from "./comunes";
import { useSaldosCuentas } from "@/hooks/useInformesConta";
import { conSaldo, nivelDetalle, saldoFila, textoPeriodo, textoRango, totalesSaldos } from "@/lib/contabilidad/informes";
import { csv } from "@/lib/contabilidad/calculos";
import { euros } from "@/lib/ventas/calculos";
import { cn } from "@/lib/utils";

const NIVELES = [
  { valor: 1, etiqueta: "Grupos (1)" }, { valor: 2, etiqueta: "Subgrupos (2)" }, { valor: 3, etiqueta: "Cuentas (3)" },
  { valor: 4, etiqueta: "Subcuentas (4)" }, { valor: 5, etiqueta: "5 dígitos" }, { valor: 0, etiqueta: "Auxiliares" },
];

/**
 * Balance de sumas y saldos como el de ContaSOL: de una cuenta a otra (por sus códigos), en los niveles que se marquen
 * a la vez (grupos, subgrupos, cuentas… y auxiliares), del ejercicio o de un periodo, con el saldo anterior si el
 * periodo no empieza el 1 de enero. Los totales suman solo el nivel de más detalle.
 */
export function SumasYSaldos({ ejercicio, digitos, onVerMayor }: { ejercicio: number; digitos: number; onVerMayor: (cuenta: string) => void }) {
  const [cuentaDesde, setCuentaDesde] = useState("");
  const [cuentaHasta, setCuentaHasta] = useState("");
  const [niveles, setNiveles] = useState<number[]>([3, 0]);
  const [soloConSaldo, setSoloConSaldo] = useState(false);
  const { desde, hasta, control } = usePeriodo(ejercicio);
  const { excluir, casillas } = useExcluir(["regularizacion", "cierre"]);
  const desdeC = codigoRango(cuentaDesde, digitos);
  const hastaC = codigoRango(cuentaHasta, digitos);
  const { data = [], isLoading, isFetching, error } = useSaldosCuentas({ ejercicio, desde, hasta, cuentaDesde: desdeC, cuentaHasta: hastaC, niveles, excluir });
  const filas = conSaldo(data, soloConSaldo);
  const t = totalesSaldos(filas, niveles);
  const detalle = nivelDetalle(niveles);
  const conAnterior = !!desde;
  const filtro = `${textoRango(desdeC, hastaC)}, ${textoPeriodo(ejercicio, desde, hasta)}${excluir.length ? `, sin ${excluir.join(" ni ").replace("regularizacion", "regularización")}` : ""}`;
  const marcaNivel = (n: number, v: boolean) => setNiveles((x) => (v ? [...x, n].sort() : x.filter((y) => y !== n)));
  const cabecera = ["Cuenta", "Descripción", ...(conAnterior ? ["Saldo anterior"] : []), "Debe", "Haber", "Saldo deudor", "Saldo acreedor"];
  const celdas = (f: { anterior: number; debe: number; haber: number }, s: number) =>
    [...(conAnterior ? [cifra(f.anterior)] : []), cifra(f.debe), cifra(f.haber), s > 0 ? cifra(s) : "", s < 0 ? cifra(-s) : ""];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <RangoCuentas desde={cuentaDesde} hasta={cuentaHasta} onDesde={setCuentaDesde} onHasta={setCuentaHasta} />
        {control}
        <Salidas className="ml-auto" disabled={!filas.length}
          csv={() => ({ nombre: `sumas-y-saldos-${ejercicio}.csv`, contenido: csv(cabecera, filas.map((f) => [f.cuenta, f.descripcion, ...celdas(f, saldoFila(f))])) })}
          pdf={() => ({
            archivo: nombreArchivoConta("Sumas y saldos", String(ejercicio)),
            datos: {
              titulo: "Balance de sumas y saldos", filtro,
              columnas: [{ titulo: "Cuenta", ancho: 20 }, { titulo: "Descripción", ancho: 58 }, ...(conAnterior ? [{ titulo: "S. anterior", ancho: 22, derecha: true }] : []),
                ...["Debe", "Haber", "Saldo deudor", "Saldo acreedor"].map((x) => ({ titulo: x, ancho: 22, derecha: true }))],
              filas: [
                ...filas.map((f) => ({ celdas: [f.cuenta, f.descripcion ?? "", ...celdas(f, saldoFila(f))], negrita: f.nivel !== detalle })),
                { celdas: ["", "Totales", ...(conAnterior ? [cifra(t.anterior)] : []), cifra(t.debe), cifra(t.haber), cifra(t.deudor), cifra(t.acreedor)], negrita: true, raya: true },
              ],
            },
          })} />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-sm text-muted-foreground">Niveles:</span>
        {NIVELES.map((n) => (
          <Casilla key={n.valor} marcada={niveles.includes(n.valor)} onCambio={(v) => marcaNivel(n.valor, v)}>{n.valor === 0 ? `Auxiliares (${digitos})` : n.etiqueta}</Casilla>
        ))}
        <span className="hidden h-4 border-l sm:block" aria-hidden="true" />
        {casillas(["regularizacion", "cierre"])}
        <Casilla marcada={soloConSaldo} onCambio={setSoloConSaldo}>Solo con saldo</Casilla>
      </div>
      <Estado error={error} cargando={isLoading} vacio={!niveles.length || !filas.length}
        textoVacio={!niveles.length ? "Marca al menos un nivel." : `No hay apuntes en ${ejercicio} con estos filtros.`}>
        <div className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
          <TablaInforme>
            <thead>
              <tr>
                <th className={th}>Cuenta</th>
                {conAnterior && <th className={cn(thD, "hidden lg:table-cell")}>Saldo anterior</th>}
                <th className={cn(thD, "hidden md:table-cell")}>Debe</th>
                <th className={cn(thD, "hidden md:table-cell")}>Haber</th>
                <th className={cn(thD, "hidden sm:table-cell")}>Saldo deudor</th>
                <th className={cn(thD, "hidden sm:table-cell")}>Saldo acreedor</th>
                <th className={cn(thD, "sm:hidden")}>Saldo</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => {
                const s = saldoFila(f);
                const grupo = f.nivel !== detalle;
                return (
                  <tr key={`${f.nivel}-${f.cuenta}`} className={cn("cursor-pointer border-b hover:bg-muted/40", grupo && "bg-muted/20 font-medium")} onClick={() => onVerMayor(f.cuenta)}>
                    <td className={cn(td, "w-full max-w-0")}>
                      <span className="block truncate" style={{ paddingLeft: grupo ? 0 : niveles.length > 1 ? "0.75rem" : 0 }}>
                        <span className="tabular-nums">{f.cuenta}</span> <span className={grupo ? "" : "text-muted-foreground"}>{f.descripcion ?? ""}</span>
                      </span>
                    </td>
                    {conAnterior && <td className={cn(tdD, "hidden lg:table-cell")}>{importe(f.anterior)}</td>}
                    <td className={cn(tdD, "hidden md:table-cell")}>{importe(f.debe)}</td>
                    <td className={cn(tdD, "hidden md:table-cell")}>{importe(f.haber)}</td>
                    <td className={cn(tdD, "hidden sm:table-cell")}>{s > 0 ? euros(s) : ""}</td>
                    <td className={cn(tdD, "hidden sm:table-cell")}>{s < 0 ? euros(-s) : ""}</td>
                    <td className={cn(tdD, "sm:hidden")}>{s === 0 ? "" : `${euros(Math.abs(s))} ${s > 0 ? "D" : "H"}`}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="sticky bottom-0 bg-muted font-medium">
              <tr>
                <td className={td}>Totales</td>
                {conAnterior && <td className={cn(tdD, "hidden lg:table-cell")}>{euros(t.anterior)}</td>}
                <td className={cn(tdD, "hidden md:table-cell")}>{euros(t.debe)}</td>
                <td className={cn(tdD, "hidden md:table-cell")}>{euros(t.haber)}</td>
                <td className={cn(tdD, "hidden sm:table-cell")}>{euros(t.deudor)}</td>
                <td className={cn(tdD, "hidden sm:table-cell")}>{euros(t.acreedor)}</td>
                <td className={cn(tdD, "sm:hidden")}>{t.deudor === t.acreedor ? "Cuadra" : euros(t.deudor - t.acreedor)}</td>
              </tr>
            </tfoot>
          </TablaInforme>
        </div>
      </Estado>
    </div>
  );
}
