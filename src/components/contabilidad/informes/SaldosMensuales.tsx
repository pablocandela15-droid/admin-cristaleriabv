import { useState } from "react";
import { Selector } from "@/components/proyectos/comunes";
import { Aviso, Estado, RangoCuentas, Salidas, TablaInforme, cifra, codigoRango, importe, nombreArchivoConta, saldoDH, td, tdD, th, thD, useExcluir } from "./comunes";
import { useSaldosMensuales } from "@/hooks/useInformesConta";
import { csv } from "@/lib/contabilidad/calculos";
import { saldosMensuales, textoRango } from "@/lib/contabilidad/informes";
import { euros } from "@/lib/ventas/calculos";
import { cn } from "@/lib/utils";
import type { FilaPdf } from "@/lib/contabilidad/pdfInformes";

/**
 * Saldos mensuales: por cada cuenta del rango (o agrupadas por sus primeros dígitos), el debe y el haber de la
 * apertura y de cada mes, el saldo del mes y el acumulado.
 */
export function SaldosMensuales({ ejercicio, digitos, onVerMayor }: { ejercicio: number; digitos: number; onVerMayor: (cuenta: string) => void }) {
  const [cuentaDesde, setCuentaDesde] = useState("");
  const [cuentaHasta, setCuentaHasta] = useState("");
  const [nivel, setNivel] = useState("");
  const { excluir, casillas } = useExcluir(["regularizacion", "cierre"]);
  const desdeC = codigoRango(cuentaDesde, digitos);
  const hastaC = codigoRango(cuentaHasta, digitos);
  const { data = [], isLoading, isFetching, error } = useSaldosMensuales({ ejercicio, cuentaDesde: desdeC, cuentaHasta: hastaC, nivel: nivel ? Number(nivel) : null, excluir });
  const cuentas = saldosMensuales(data);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <RangoCuentas desde={cuentaDesde} hasta={cuentaHasta} onDesde={setCuentaDesde} onHasta={setCuentaHasta} />
        <Selector value={nivel} onChange={setNivel} className="w-auto">
          <option value="">Cuenta por cuenta</option>
          <option value="1">Agrupadas por grupos (1 dígito)</option>
          <option value="2">Agrupadas por subgrupos (2)</option>
          <option value="3">Agrupadas por cuentas (3)</option>
          <option value="4">Agrupadas por subcuentas (4)</option>
        </Selector>
        {casillas(["regularizacion", "cierre"])}
        <Salidas className="ml-auto" disabled={!cuentas.length}
          csv={() => ({
            nombre: `saldos-mensuales-${ejercicio}.csv`,
            contenido: csv(["Cuenta", "Descripción", "Mes", "Debe", "Haber", "Saldo del mes", "Saldo acumulado"],
              cuentas.flatMap((c) => c.meses.map((m) => [c.cuenta, c.descripcion, m.etiqueta, m.debe, m.haber, m.saldoMes, m.acumulado]))),
          })}
          pdf={() => ({
            archivo: nombreArchivoConta("Saldos mensuales", String(ejercicio)),
            datos: {
              titulo: "Saldos mensuales", filtro: `${textoRango(desdeC, hastaC)}, ejercicio ${ejercicio}`,
              columnas: [{ titulo: "Mes", ancho: 30 }, ...["Debe", "Haber", "Saldo del mes", "Saldo acumulado"].map((t) => ({ titulo: t, ancho: 30, derecha: true }))],
              filas: cuentas.flatMap((c): FilaPdf[] => [
                { titulo: `${c.cuenta}  ${c.descripcion ?? ""}`, raya: true },
                ...c.meses.map((m) => ({ celdas: [m.etiqueta, cifra(m.debe), cifra(m.haber), cifra(m.saldoMes), saldoDH(m.acumulado, false)] })),
                { celdas: ["Total", cifra(c.debe), cifra(c.haber), "", saldoDH(c.saldo, false)], negrita: true, hueco: 2 },
              ]),
            },
          })} />
      </div>
      {!desdeC && !hastaC ? <Aviso>Escribe de qué cuenta a qué cuenta. Por ejemplo, de 572 a 572 para los bancos o de 7 a 7 para todas las ventas e ingresos.</Aviso> : (
        <Estado error={error} cargando={isLoading} vacio={!cuentas.length} textoVacio={`Esas cuentas no tienen apuntes en ${ejercicio}.`}>
          <div className={cn("space-y-3", isFetching ? "opacity-70 transition-opacity" : "transition-opacity")}>
            {cuentas.length > 1 && <p className="text-sm text-muted-foreground">{cuentas.length.toLocaleString("es-ES")} cuentas</p>}
            <TablaInforme>
              <thead>
                <tr>
                  <th className={th}>Mes</th>
                  <th className={cn(thD, "hidden sm:table-cell")}>Debe</th>
                  <th className={cn(thD, "hidden sm:table-cell")}>Haber</th>
                  <th className={thD}>Saldo del mes</th>
                  <th className={thD}>Acumulado</th>
                </tr>
              </thead>
              {cuentas.map((c) => (
                <tbody key={c.cuenta} className="border-b-2">
                  <tr className="bg-muted/30">
                    <td colSpan={5} className={cn(td, "font-medium")}>
                      <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => onVerMayor(c.cuenta)}>
                        <span className="tabular-nums">{c.cuenta}</span> {c.descripcion ?? ""}
                      </button>
                    </td>
                  </tr>
                  {c.meses.map((m) => (
                    <tr key={m.mes} className={cn("border-t", !m.debe && !m.haber && "text-muted-foreground")}>
                      <td className={td}>{m.etiqueta}</td>
                      <td className={cn(tdD, "hidden sm:table-cell")}>{importe(m.debe)}</td>
                      <td className={cn(tdD, "hidden sm:table-cell")}>{importe(m.haber)}</td>
                      <td className={tdD}>{importe(m.saldoMes)}</td>
                      <td className={tdD}>{saldoDH(m.acumulado)}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-medium">
                    <td className={td}>Total</td>
                    <td className={cn(tdD, "hidden sm:table-cell")}>{euros(c.debe)}</td>
                    <td className={cn(tdD, "hidden sm:table-cell")}>{euros(c.haber)}</td>
                    <td className={tdD} />
                    <td className={tdD}>{saldoDH(c.saldo)}</td>
                  </tr>
                </tbody>
              ))}
            </TablaInforme>
          </div>
        </Estado>
      )}
    </div>
  );
}
