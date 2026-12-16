import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Selector } from "@/components/proyectos/comunes";
import { usePuntear } from "@/hooks/useContabilidad";
import { cuentaVecina, useExtracto } from "@/hooks/useInformesConta";
import { csv } from "@/lib/contabilidad/calculos";
import { textoPeriodo } from "@/lib/contabilidad/informes";
import type { CuentaConta } from "@/lib/contabilidad/tipos";
import { euros, fechaCorta } from "@/lib/ventas/calculos";
import { cn } from "@/lib/utils";
import { CajaCuenta } from "./comunes";
import { Aviso, Estado, Salidas, TablaInforme, cifra, importe, nombreArchivoConta, saldoDH, td, tdD, th, thD, usePeriodo } from "./informes/comunes";

const redondear = (n: number) => Math.round(n * 100) / 100 || 0;

function Cifra({ etiqueta, valor, fuerte }: { etiqueta: string; valor: string; fuerte?: boolean }) {
  return (
    <div className={cn("rounded-md border px-3 py-2", fuerte && "col-span-2 border-primary/40 bg-primary/5 sm:col-span-1")}>
      <p className="text-xs text-muted-foreground">{etiqueta}</p>
      <p className={cn("whitespace-nowrap tabular-nums", fuerte ? "text-base font-semibold" : "text-sm font-medium")}>{valor}</p>
    </div>
  );
}

/**
 * Mayor de una cuenta, como la consulta de ContaSOL: arriba la cuenta (con flechas para pasar a la anterior o la
 * siguiente que tenga apuntes), el periodo y el resumen (saldo anterior, debe, haber y saldo final); debajo los
 * apuntes con la contrapartida y el saldo que va quedando, con la fila de títulos fija al bajar. Con una cuenta de
 * grupo («430») salen los de todas las que empiezan por ella. Los apuntes se puntean (p. ej. contra el banco) y se
 * pueden ver solo los punteados o solo los que faltan. Sale en PDF y en Excel.
 */
export function MayorConta({ ejercicio, digitos, cuenta, onCuenta, puedeEditar, onAbrirAsiento }: {
  ejercicio: number | null; digitos: number; cuenta: string; onCuenta: (c: string) => void; puedeEditar: boolean; onAbrirAsiento: (id: string) => void;
}) {
  const [nombre, setNombre] = useState<string | null>(null);
  const [punteo, setPunteo] = useState<"" | "si" | "no">("");
  const [moviendo, setMoviendo] = useState(false);
  const { desde, hasta, control } = usePeriodo(ejercicio);
  const { data, isLoading, isFetching, error } = useExtracto({ ejercicio, cuentaDesde: cuenta, cuentaHasta: cuenta, desde, hasta });
  const puntear = usePuntear();
  const deGrupo = cuenta.length > 0 && cuenta.length < digitos;
  const ficha = !deGrupo ? data?.cuentas.find((c) => c.cuenta === cuenta) : undefined;
  const nombreCuenta = ficha?.descripcion ?? nombre;

  // Con una cuenta de grupo, todas sus auxiliares en una sola lista por fecha.
  const anterior = redondear((data?.cuentas ?? []).reduce((t, c) => t + c.anterior, 0));
  const ordenados = [...(data?.apuntes ?? [])].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.numero - b.numero || a.orden - b.orden);
  let saldo = anterior;
  const apuntes = ordenados.map((a) => ({ ...a, saldo: (saldo = redondear(saldo + a.debe - a.haber)) }));
  const debe = redondear(apuntes.reduce((t, a) => t + a.debe, 0));
  const haber = redondear(apuntes.reduce((t, a) => t + a.haber, 0));
  const saldoFinal = redondear(anterior + debe - haber);
  const sinPuntear = apuntes.filter((a) => !a.punteado);
  const pendiente = redondear(sinPuntear.reduce((t, a) => t + a.debe - a.haber, 0));
  const vistos = punteo === "si" ? apuntes.filter((a) => a.punteado) : punteo === "no" ? sinPuntear : apuntes;
  const recortado = !!data && data.total > data.apuntes.length;

  async function ir(sentido: 1 | -1) {
    if (!ejercicio || !cuenta) return;
    setMoviendo(true);
    try {
      const otra = await cuentaVecina(ejercicio, cuenta, sentido, digitos);
      if (otra) { setNombre(null); onCuenta(otra); }
      else toast.info(sentido > 0 ? "No hay más cuentas con apuntes después de esta." : "No hay cuentas con apuntes antes de esta.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setMoviendo(false);
    }
  }

  async function marcar(ids: string[], valor: boolean) {
    try {
      await puntear.mutateAsync({ apuntes: ids, valor });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const titulo = `${cuenta}${nombreCuenta ? `  ${nombreCuenta}` : ""}`;
  const columnasCsv = ["Fecha", "Asiento", ...(deGrupo ? ["Cuenta"] : []), "Concepto", "Documento", "Contrapartida", "Debe", "Haber", "Saldo", "Punteado"];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex w-full items-start gap-1 sm:w-auto">
          <Button size="icon" variant="outline" aria-label="Cuenta anterior con apuntes" disabled={!cuenta || moviendo} onClick={() => ir(-1)}><ChevronLeft /></Button>
          <CajaCuenta className="min-w-0 flex-1 sm:w-64" etiqueta="Cuenta (código o nombre)" valor={cuenta} nombreInicial={nombre} digitos={digitos} soloAuxiliares={false}
            onCambio={(codigo, c: CuentaConta | null) => { setNombre(c?.descripcion ?? null); onCuenta(codigo); }} />
          <Button size="icon" variant="outline" aria-label="Cuenta siguiente con apuntes" disabled={!cuenta || moviendo} onClick={() => ir(1)}><ChevronRight /></Button>
        </div>
        {control}
        <Selector value={punteo} onChange={(v) => setPunteo(v as typeof punteo)} className="w-auto">
          <option value="">Todos los apuntes</option>
          <option value="no">Sin puntear</option>
          <option value="si">Punteados</option>
        </Selector>
        <Salidas className="ml-auto" disabled={!apuntes.length}
          csv={() => ({
            nombre: `mayor-${cuenta}-${ejercicio}.csv`,
            contenido: csv(columnasCsv, [
              ...(anterior ? [["", "", ...(deGrupo ? [""] : []), "Saldo anterior", "", "", "", "", anterior, ""]] : []),
              ...vistos.map((a) => [a.fecha, a.numero, ...(deGrupo ? [a.cuenta] : []), a.concepto, a.documento, a.contrapartida, a.debe, a.haber, a.saldo, a.punteado ? "Sí" : ""]),
            ]),
          })}
          pdf={() => ({
            archivo: nombreArchivoConta("Mayor", `${cuenta} ${ejercicio}`),
            datos: {
              titulo: `Mayor de la cuenta ${titulo}`, filtro: `${textoPeriodo(ejercicio ?? 0, desde, hasta)}${punteo === "si" ? ", solo punteados" : punteo === "no" ? ", solo sin puntear" : ""}`,
              columnas: [{ titulo: "Fecha", ancho: 16 }, { titulo: "Asiento", ancho: 12 }, ...(deGrupo ? [{ titulo: "Cuenta", ancho: 17 }] : []), { titulo: "Concepto", ancho: 52 },
                { titulo: "Documento", ancho: 17 }, { titulo: "Contrap.", ancho: 17 }, { titulo: "Debe", ancho: 20, derecha: true }, { titulo: "Haber", ancho: 20, derecha: true },
                { titulo: "Saldo", ancho: 24, derecha: true }, { titulo: "P", ancho: 4 }],
              filas: [
                ...(anterior ? [{ celdas: ["", "", ...(deGrupo ? [""] : []), "Saldo anterior", "", "", "", "", saldoDH(anterior, false), ""], gris: true }] : []),
                ...vistos.map((a) => ({ celdas: [fechaCorta(a.fecha), String(a.numero), ...(deGrupo ? [a.cuenta] : []), a.concepto, a.documento ?? "", a.contrapartida ?? "", cifra(a.debe), cifra(a.haber), saldoDH(a.saldo, false), a.punteado ? "✓" : ""] })),
                { celdas: ["", "", ...(deGrupo ? [""] : []), "Sumas", "", "", cifra(debe), cifra(haber), saldoDH(saldoFinal, false), ""], negrita: true, raya: true },
              ],
            },
          })} />
      </div>

      {!cuenta ? <Aviso>Escribe una cuenta para ver su mayor. Con una de grupo (por ejemplo 430) salen todas las que empiezan por ella. Con las flechas pasas a la cuenta anterior o siguiente.</Aviso> : (
        <Estado error={error} cargando={isLoading} vacio={!apuntes.length && !anterior} textoVacio={`Esa cuenta no tiene apuntes en ${ejercicio}${desde || hasta ? " en esas fechas" : ""}.`}>
          <div className={cn("space-y-2", isFetching ? "opacity-70 transition-opacity" : "transition-opacity")}>
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h2 className="text-base font-semibold"><span className="tabular-nums">{cuenta}</span> {nombreCuenta ?? ""}</h2>
              {ficha?.nif && <span className="text-sm text-muted-foreground">NIF {ficha.nif}</span>}
              {deGrupo && data && <span className="text-sm text-muted-foreground">{data.cuentas.length.toLocaleString("es-ES")} cuentas</span>}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              <Cifra etiqueta="Saldo anterior" valor={saldoDH(anterior)} />
              <Cifra etiqueta={`Debe (${apuntes.filter((a) => a.debe).length})`} valor={euros(debe)} />
              <Cifra etiqueta={`Haber (${apuntes.filter((a) => a.haber).length})`} valor={euros(haber)} />
              <Cifra etiqueta="Sin puntear" valor={sinPuntear.length ? `${saldoDH(pendiente)} · ${sinPuntear.length}` : "Todo punteado"} />
              <Cifra etiqueta="Saldo final" valor={saldoDH(saldoFinal)} fuerte />
            </div>
            {recortado && <Aviso tono="ambar">Solo se enseñan los 20.000 primeros apuntes: acota las fechas.</Aviso>}
            {!vistos.length ? <Aviso>No hay apuntes {punteo === "si" ? "punteados" : "sin puntear"}.</Aviso> : (
              <TablaInforme>
                <thead>
                  <tr>
                    <th className={cn(th, "w-8")}>
                      {puedeEditar && punteo === "no" && sinPuntear.length > 0 && sinPuntear.length <= 500 ? (
                        <input type="checkbox" aria-label="Puntear todos los que se ven" disabled={puntear.isPending} checked={false} onChange={() => marcar(sinPuntear.map((a) => a.id), true)} />
                      ) : <span className="sr-only">Punteado</span>}
                    </th>
                    <th className={cn(th, "hidden w-24 sm:table-cell")}>Fecha</th>
                    <th className={cn(th, "hidden w-16 sm:table-cell")}>Asiento</th>
                    <th className={th}>Concepto</th>
                    <th className={cn(th, "hidden xl:table-cell")}>Contrapartida</th>
                    <th className={cn(thD, "hidden md:table-cell")}>Debe</th>
                    <th className={cn(thD, "hidden md:table-cell")}>Haber</th>
                    <th className={thD}><span className="md:hidden">Importe y saldo</span><span className="hidden md:inline">Saldo</span></th>
                  </tr>
                </thead>
                <tbody>
                  {anterior !== 0 && !punteo && (
                    <tr className="border-b text-muted-foreground">
                      <td className={td} /><td className={cn(td, "hidden sm:table-cell")} /><td className={cn(td, "hidden sm:table-cell")} />
                      <td className={td}>Saldo anterior</td>
                      <td className={cn(td, "hidden xl:table-cell")} /><td className={cn(td, "hidden md:table-cell")} /><td className={cn(td, "hidden md:table-cell")} />
                      <td className={tdD}>{saldoDH(anterior)}</td>
                    </tr>
                  )}
                  {vistos.map((a) => (
                    <tr key={a.id} className={cn("cursor-pointer border-b hover:bg-muted/40", a.punteado && "bg-emerald-500/5")} onClick={() => onAbrirAsiento(a.asiento_id)}>
                      <td className={td} onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Puntear el apunte del ${fechaCorta(a.fecha)}`} disabled={!puedeEditar || puntear.isPending} checked={a.punteado} onChange={(e) => marcar([a.id], e.target.checked)} />
                      </td>
                      <td className={cn(td, "hidden whitespace-nowrap sm:table-cell")}>{fechaCorta(a.fecha)}</td>
                      <td className={cn(td, "hidden tabular-nums sm:table-cell")}>{a.numero}</td>
                      <td className={cn(td, "w-full max-w-0")}>
                        <span className="block text-xs text-muted-foreground sm:hidden">{fechaCorta(a.fecha)} · asiento {a.numero}</span>
                        <span className="block truncate">{a.concepto || "Sin concepto"}</span>
                        {(a.documento || deGrupo || a.contrapartida) && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {[deGrupo ? a.cuenta : null, a.documento].filter(Boolean).join(" · ")}
                            {a.contrapartida && <span className="xl:hidden">{deGrupo || a.documento ? " · " : ""}contra {a.contrapartida}</span>}
                          </span>
                        )}
                      </td>
                      <td className={cn(td, "hidden tabular-nums xl:table-cell")} onClick={(e) => e.stopPropagation()}>
                        {a.contrapartida && (
                          <button type="button" className="underline-offset-2 hover:underline" title="Ver el mayor de la contrapartida" onClick={() => { setNombre(null); onCuenta(a.contrapartida!); }}>
                            {a.contrapartida}
                          </button>
                        )}
                      </td>
                      <td className={cn(tdD, "hidden md:table-cell")}>{importe(a.debe)}</td>
                      <td className={cn(tdD, "hidden md:table-cell")}>{importe(a.haber)}</td>
                      <td className={tdD}>
                        <span className="block md:hidden">{a.haber ? `−${euros(a.haber)}` : euros(a.debe)}</span>
                        <span className="block text-xs text-muted-foreground md:text-sm md:text-foreground">{saldoDH(a.saldo)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="sticky bottom-0 bg-muted font-medium">
                  <tr>
                    <td className={td} /><td className={cn(td, "hidden sm:table-cell")} /><td className={cn(td, "hidden sm:table-cell")} />
                    <td className={td}>Sumas</td>
                    <td className={cn(td, "hidden xl:table-cell")} />
                    <td className={cn(tdD, "hidden md:table-cell")}>{euros(debe)}</td>
                    <td className={cn(tdD, "hidden md:table-cell")}>{euros(haber)}</td>
                    <td className={tdD}>{saldoDH(saldoFinal)}</td>
                  </tr>
                </tfoot>
              </TablaInforme>
            )}
          </div>
        </Estado>
      )}
    </div>
  );
}
