import { Fragment, useState } from "react";
import { Aviso, Casilla, Estado, Salidas, TablaInforme, cifra, nombreArchivoConta, td, tdD, th, thD, usePeriodo } from "./comunes";
import { useSaldosCuentas } from "@/hooks/useInformesConta";
import { csv } from "@/lib/contabilidad/calculos";
import { balanceSituacion, lineasConImporte, perdidasYGanancias, textoPeriodo, type LineaInforme } from "@/lib/contabilidad/informes";
import type { FilaPdf } from "@/lib/contabilidad/pdfInformes";
import { euros } from "@/lib/ventas/calculos";
import { cn } from "@/lib/utils";

const SANGRIA = ["", "pl-2", "pl-5", "pl-8"];

function Lineas({ lineas, desglosar, onVerMayor }: { lineas: LineaInforme[]; desglosar: boolean; onVerMayor: (c: string) => void }) {
  return (
    <>
      {lineas.map((l) => (
        <Fragment key={l.clave}>
          <tr className={cn("border-b", l.esTotal && "bg-muted/30 font-medium", l.nivel === 0 && "bg-muted/60 font-semibold", l.clave.endsWith("?") && "text-amber-700 dark:text-amber-400")}>
            <td className={cn(td, SANGRIA[l.nivel])}>{l.texto}</td>
            <td className={cn(tdD, l.importe < 0 && "text-destructive")}>{euros(l.importe)}</td>
          </tr>
          {desglosar && l.cuentas.map((c) => (
            <tr key={c.cuenta} className="cursor-pointer text-xs text-muted-foreground hover:bg-muted/40" onClick={() => onVerMayor(c.cuenta)}>
              <td className={cn(td, "py-0.5 pl-12")}><span className="tabular-nums">{c.cuenta}</span> {c.descripcion ?? ""}</td>
              <td className={cn(tdD, "py-0.5")}>{euros(c.importe)}</td>
            </tr>
          ))}
        </Fragment>
      ))}
    </>
  );
}

const filasPdf = (lineas: LineaInforme[], desglosar: boolean): FilaPdf[] => lineas.flatMap((l): FilaPdf[] => [
  { celdas: [l.texto, cifra(l.importe) || "0,00"], negrita: l.esTotal, sangria: l.nivel * 3, raya: l.nivel <= 1 && l.esTotal },
  ...(desglosar ? l.cuentas.map((c) => ({ celdas: [`${c.cuenta}  ${c.descripcion ?? ""}`, cifra(c.importe)], gris: true, sangria: 14 })) : []),
]);
const filasCsv = (lineas: LineaInforme[], desglosar: boolean) => lineas.flatMap((l) => [
  [l.texto, "", "", l.importe],
  ...(desglosar ? l.cuentas.map((c) => ["", c.cuenta, c.descripcion, c.importe]) : []),
]);

/**
 * Pérdidas y ganancias y balance de situación con los modelos de PYMES del Plan General Contable (como los modelos
 * de ContaSOL). La PyG deja fuera la regularización y el cierre; el balance, solo el cierre, así que cuadra tanto si
 * el ejercicio está regularizado (la 129) como si no (el resultado sale de los grupos 6 y 7).
 */
export function CuentasAnuales({ modo, ejercicio, onVerMayor }: { modo: "pyg" | "balance"; ejercicio: number; onVerMayor: (cuenta: string) => void }) {
  const pyg = modo === "pyg";
  const { desde: desdePeriodo, hasta, control } = usePeriodo(ejercicio);
  // El balance es una foto a una fecha: siempre desde el principio del ejercicio.
  const desde = pyg ? desdePeriodo : "";
  const [desglosar, setDesglosar] = useState(false);
  const [todas, setTodas] = useState(false);
  const { data = [], isLoading, isFetching, error } = useSaldosCuentas({
    ejercicio, desde, hasta, cuentaDesde: pyg ? "6" : "", cuentaHasta: pyg ? "7" : "", niveles: [0], excluir: pyg ? ["regularizacion", "cierre"] : ["cierre"],
  });
  // La PyG de un periodo son solo sus movimientos: sin lo anterior a la fecha de inicio.
  const filas = pyg ? data.map((f) => ({ ...f, anterior: 0 })) : data;
  const titulo = pyg ? "Pérdidas y ganancias (PYMES)" : "Balance de situación (PYMES)";
  const filtro = pyg ? textoPeriodo(ejercicio, desde, hasta) : `A ${hasta ? hasta.split("-").reverse().join("/") : `31/12/${ejercicio}`} (sin el asiento de cierre)`;
  const resultadoPyg = pyg ? perdidasYGanancias(filas) : [];
  const balance = pyg ? null : balanceSituacion(filas);
  const columnas = [{ titulo: "Partida", ancho: 140 }, { titulo: ejercicio.toString(), ancho: 30, derecha: true }];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {control}
        <Casilla marcada={desglosar} onCambio={setDesglosar}>Desglosar cuentas</Casilla>
        <Casilla marcada={todas} onCambio={setTodas}>Partidas sin saldo</Casilla>
        <Salidas className="ml-auto" disabled={!filas.length}
          csv={() => ({
            nombre: `${pyg ? "perdidas-y-ganancias" : "balance-de-situacion"}-${ejercicio}.csv`,
            contenido: csv(["Partida", "Cuenta", "Descripción", "Importe"], pyg
              ? filasCsv(lineasConImporte(resultadoPyg, todas), desglosar)
              : [["ACTIVO", "", "", ""], ...filasCsv(lineasConImporte(balance!.activo, todas), desglosar), ["PATRIMONIO NETO Y PASIVO", "", "", ""], ...filasCsv(lineasConImporte(balance!.pasivo, todas), desglosar)]),
          })}
          pdf={() => ({
            archivo: nombreArchivoConta(pyg ? "Perdidas y ganancias" : "Balance de situacion", String(ejercicio)),
            datos: {
              titulo, filtro, columnas, filas: pyg ? filasPdf(lineasConImporte(resultadoPyg, todas), desglosar) : [
                { titulo: "ACTIVO" }, ...filasPdf(lineasConImporte(balance!.activo, todas), desglosar),
                { titulo: "PATRIMONIO NETO Y PASIVO", raya: true }, ...filasPdf(lineasConImporte(balance!.pasivo, todas), desglosar),
              ],
            },
          })} />
      </div>
      <Estado error={error} cargando={isLoading} vacio={!filas.length} textoVacio={`No hay apuntes en ${ejercicio}${hasta ? " hasta esa fecha" : ""}.`}>
        <div className={cn("space-y-3", isFetching ? "opacity-70 transition-opacity" : "transition-opacity")}>
          {balance && balance.diferencia !== 0 && (
            <Aviso tono="ambar">El activo y el pasivo no cuadran por {euros(balance.diferencia)}. Mira «Asientos descuadrados»: suele venir de asientos importados de ContaSOL que no cuadraban.</Aviso>
          )}
          {pyg ? (
            <TablaInforme>
              <thead><tr><th className={th}>Partida</th><th className={thD}>{ejercicio}</th></tr></thead>
              <tbody><Lineas lineas={lineasConImporte(resultadoPyg, todas)} desglosar={desglosar} onVerMayor={onVerMayor} /></tbody>
            </TablaInforme>
          ) : (
            <div className="grid gap-3 xl:grid-cols-2">
              <TablaInforme>
                <thead><tr><th className={th}>Activo</th><th className={thD}>{ejercicio}</th></tr></thead>
                <tbody><Lineas lineas={lineasConImporte(balance!.activo, todas)} desglosar={desglosar} onVerMayor={onVerMayor} /></tbody>
              </TablaInforme>
              <TablaInforme>
                <thead><tr><th className={th}>Patrimonio neto y pasivo</th><th className={thD}>{ejercicio}</th></tr></thead>
                <tbody><Lineas lineas={lineasConImporte(balance!.pasivo, todas)} desglosar={desglosar} onVerMayor={onVerMayor} /></tbody>
              </TablaInforme>
            </div>
          )}
        </div>
      </Estado>
    </div>
  );
}
