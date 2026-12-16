import { useState } from "react";
import { Aviso, Estado, RangoCuentas, Salidas, TablaInforme, cifra, codigoRango, importe, nombreArchivoConta, saldoDH, td, tdD, th, thD, usePeriodo } from "./comunes";
import { useExtracto } from "@/hooks/useInformesConta";
import { csv } from "@/lib/contabilidad/calculos";
import { bloquesExtracto, textoPeriodo, textoRango } from "@/lib/contabilidad/informes";
import { euros, fechaCorta } from "@/lib/ventas/calculos";
import { cn } from "@/lib/utils";
import type { FilaPdf } from "@/lib/contabilidad/pdfInformes";

/**
 * Extracto de movimientos: el mayor de varias cuentas seguidas (de una cuenta a otra), cada una con su saldo anterior,
 * sus apuntes con la contrapartida y el saldo que va quedando, y sus sumas.
 */
export function ExtractoMovimientos({ ejercicio, digitos, onAbrirAsiento, onVerMayor }: {
  ejercicio: number; digitos: number; onAbrirAsiento: (id: string) => void; onVerMayor: (cuenta: string) => void;
}) {
  const [cuentaDesde, setCuentaDesde] = useState("");
  const [cuentaHasta, setCuentaHasta] = useState("");
  const { desde, hasta, control } = usePeriodo(ejercicio);
  const desdeC = codigoRango(cuentaDesde, digitos);
  const hastaC = codigoRango(cuentaHasta, digitos);
  const { data, isLoading, isFetching, error } = useExtracto({ ejercicio, cuentaDesde: desdeC, cuentaHasta: hastaC, desde, hasta });
  const bloques = data ? bloquesExtracto(data.cuentas, data.apuntes) : [];
  const recortado = !!data && data.total > data.apuntes.length;
  const filtro = `${textoRango(desdeC, hastaC)}, ${textoPeriodo(ejercicio, desde, hasta)}`;

  const filasPdf = (): FilaPdf[] => bloques.flatMap((b): FilaPdf[] => [
    { titulo: `${b.cuenta}  ${b.descripcion ?? ""}${b.nif ? `  ·  NIF ${b.nif}` : ""}`, raya: true },
    ...(b.anterior ? [{ celdas: ["", "", "Saldo anterior", "", "", "", "", saldoDH(b.anterior, false)], gris: true }] : []),
    ...b.apuntes.map((a) => ({ celdas: [fechaCorta(a.fecha), String(a.numero), a.concepto, a.documento ?? "", a.contrapartida ?? "", cifra(a.debe), cifra(a.haber), saldoDH(a.saldo, false)] })),
    { celdas: ["", "", "Sumas de la cuenta", "", "", cifra(b.debe), cifra(b.haber), saldoDH(b.saldo, false)], negrita: true, hueco: 2 },
  ]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <RangoCuentas desde={cuentaDesde} hasta={cuentaHasta} onDesde={setCuentaDesde} onHasta={setCuentaHasta} />
        {control}
        <Salidas className="ml-auto" disabled={!bloques.length}
          csv={() => ({
            nombre: `extracto-${desdeC || "inicio"}-${hastaC || "fin"}-${ejercicio}.csv`,
            contenido: csv(["Cuenta", "Descripción", "Fecha", "Asiento", "Concepto", "Documento", "Contrapartida", "Debe", "Haber", "Saldo"],
              bloques.flatMap((b) => [
                ...(b.anterior ? [[b.cuenta, b.descripcion, "", "", "Saldo anterior", "", "", "", "", b.anterior]] : []),
                ...b.apuntes.map((a) => [b.cuenta, b.descripcion, a.fecha, a.numero, a.concepto, a.documento, a.contrapartida, a.debe, a.haber, a.saldo]),
              ])),
          })}
          pdf={() => ({
            archivo: nombreArchivoConta("Extracto", `${desdeC}-${hastaC} ${ejercicio}`),
            datos: {
              titulo: "Extracto de movimientos", filtro, columnas: [
                { titulo: "Fecha", ancho: 16 }, { titulo: "Asiento", ancho: 12 }, { titulo: "Concepto", ancho: 52 }, { titulo: "Documento", ancho: 18 },
                { titulo: "Contrapartida", ancho: 18 }, { titulo: "Debe", ancho: 20, derecha: true }, { titulo: "Haber", ancho: 20, derecha: true }, { titulo: "Saldo", ancho: 24, derecha: true },
              ], filas: filasPdf(),
            },
          })} />
      </div>
      {recortado && <Aviso tono="ambar">Hay {data!.total.toLocaleString("es-ES")} apuntes: solo se enseñan los 20.000 primeros. Acota las cuentas o las fechas.</Aviso>}
      {!desdeC && !hastaC ? <Aviso>Escribe de qué cuenta a qué cuenta. Por ejemplo, de 430 a 430 son todos los clientes; de 572 a 572, los bancos.</Aviso> : (
        <Estado error={error} cargando={isLoading} vacio={!bloques.length} textoVacio={`Esas cuentas no tienen apuntes en ${ejercicio}${desde || hasta ? " en esas fechas" : ""}.`}>
          <div className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
            <p className="pb-1 text-sm text-muted-foreground">{bloques.length === 1 ? "1 cuenta" : `${bloques.length.toLocaleString("es-ES")} cuentas`}</p>
            <TablaInforme>
              <thead>
                <tr>
                  <th className={cn(th, "hidden w-24 sm:table-cell")}>Fecha</th>
                  <th className={cn(th, "hidden w-16 sm:table-cell")}>Asiento</th>
                  <th className={th}>Concepto</th>
                  <th className={cn(th, "hidden lg:table-cell")}>Contrapartida</th>
                  <th className={cn(thD, "hidden md:table-cell")}>Debe</th>
                  <th className={cn(thD, "hidden md:table-cell")}>Haber</th>
                  <th className={thD}>Saldo</th>
                </tr>
              </thead>
              {bloques.map((b) => (
                <tbody key={b.cuenta} className="border-b-2">
                  <tr className="bg-muted/30">
                    <td colSpan={7} className={cn(td, "font-medium")}>
                      <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => onVerMayor(b.cuenta)}>
                        <span className="tabular-nums">{b.cuenta}</span> {b.descripcion ?? ""}
                      </button>
                      {b.nif && <span className="ml-2 text-xs font-normal text-muted-foreground">NIF {b.nif}</span>}
                    </td>
                  </tr>
                  {b.anterior !== 0 && (
                    <tr className="text-muted-foreground">
                      <td className={cn(td, "hidden sm:table-cell")} /><td className={cn(td, "hidden sm:table-cell")} />
                      <td className={td}>Saldo anterior</td>
                      <td className={cn(td, "hidden lg:table-cell")} /><td className={cn(td, "hidden md:table-cell")} /><td className={cn(td, "hidden md:table-cell")} />
                      <td className={tdD}>{saldoDH(b.anterior)}</td>
                    </tr>
                  )}
                  {b.apuntes.map((a) => (
                    <tr key={a.id} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => onAbrirAsiento(a.asiento_id)}>
                      <td className={cn(td, "hidden whitespace-nowrap sm:table-cell")}>{fechaCorta(a.fecha)}</td>
                      <td className={cn(td, "hidden tabular-nums sm:table-cell")}>{a.numero}</td>
                      <td className={cn(td, "w-full max-w-0")}>
                        <span className="block text-xs text-muted-foreground sm:hidden">{fechaCorta(a.fecha)} · asiento {a.numero}</span>
                        <span className="block truncate">{a.concepto || "Sin concepto"}</span>
                        {(a.documento || a.contrapartida) && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {[a.documento, a.contrapartida ? <span key="c" className="lg:hidden">contra {a.contrapartida}</span> : null].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && " · "}{x}</span>)}
                          </span>
                        )}
                      </td>
                      <td className={cn(td, "hidden tabular-nums lg:table-cell")}>{a.contrapartida ?? ""}</td>
                      <td className={cn(tdD, "hidden md:table-cell")}>{importe(a.debe)}</td>
                      <td className={cn(tdD, "hidden md:table-cell")}>{importe(a.haber)}</td>
                      <td className={tdD}>
                        <span className="block md:hidden">{a.haber ? `−${euros(a.haber)}` : euros(a.debe)}</span>
                        <span className="block text-xs text-muted-foreground md:text-sm md:text-foreground">{saldoDH(a.saldo)}</span>
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t font-medium">
                    <td className={cn(td, "hidden sm:table-cell")} /><td className={cn(td, "hidden sm:table-cell")} />
                    <td className={td}>Sumas</td>
                    <td className={cn(td, "hidden lg:table-cell")} />
                    <td className={cn(tdD, "hidden md:table-cell")}>{euros(b.debe)}</td>
                    <td className={cn(tdD, "hidden md:table-cell")}>{euros(b.haber)}</td>
                    <td className={tdD}>{saldoDH(b.saldo)}</td>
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
