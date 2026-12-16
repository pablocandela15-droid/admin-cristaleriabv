import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Estado, Salidas, TablaInforme, cifra, importe, nombreArchivoConta, td, tdD, th, thD, usePeriodo } from "./comunes";
import { leerDiarioEntero, useDiarioMovimientos, type FiltroDiario } from "@/hooks/useInformesConta";
import { csv } from "@/lib/contabilidad/calculos";
import { textoPeriodo } from "@/lib/contabilidad/informes";
import { euros, fechaCorta } from "@/lib/ventas/calculos";
import { cn } from "@/lib/utils";

const POR_PAGINA = 100;

/** Diario de movimientos: los asientos por fecha y número, cada uno con sus apuntes, entre fechas y entre números. */
export function DiarioMovimientos({ ejercicio, onAbrirAsiento }: { ejercicio: number; onAbrirAsiento: (id: string) => void }) {
  const { desde, hasta, control } = usePeriodo(ejercicio);
  const [numeroDesde, setNumeroDesde] = useState("");
  const [numeroHasta, setNumeroHasta] = useState("");
  const [pagina, setPagina] = useState(0);
  const filtro: FiltroDiario = { ejercicio, desde, hasta, numeroDesde, numeroHasta };
  useEffect(() => setPagina(0), [ejercicio, desde, hasta, numeroDesde, numeroHasta]);
  const { data, isLoading, isFetching, error } = useDiarioMovimientos(filtro, pagina, POR_PAGINA);
  const asientos = data?.asientos ?? [];
  const total = data?.total ?? 0;
  const texto = `${textoPeriodo(ejercicio, desde, hasta)}${numeroDesde || numeroHasta ? `, asientos ${numeroDesde || "1"} a ${numeroHasta || "último"}` : ""}`;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {control}
        <div className="flex items-center gap-1.5">
          <Input aria-label="Desde el asiento" placeholder="Asiento desde" inputMode="numeric" className="w-32" value={numeroDesde} onChange={(e) => setNumeroDesde(e.target.value.replace(/\D/g, ""))} />
          <span className="text-sm text-muted-foreground">a</span>
          <Input aria-label="Hasta el asiento" placeholder="hasta" inputMode="numeric" className="w-24" value={numeroHasta} onChange={(e) => setNumeroHasta(e.target.value.replace(/\D/g, ""))} />
        </div>
        <Salidas className="ml-auto" disabled={!total}
          csv={async () => {
            const d = await leerDiarioEntero(filtro);
            return {
              nombre: `diario-${ejercicio}.csv`,
              contenido: csv(["Asiento", "Fecha", "Cuenta", "Descripción", "Concepto", "Documento", "Debe", "Haber"],
                d.asientos.flatMap((a) => a.apuntes.map((x) => [a.numero, a.fecha, x.cuenta, x.descripcion, x.concepto, x.documento, x.debe, x.haber]))),
            };
          }}
          pdf={async () => {
            const d = await leerDiarioEntero(filtro);
            return {
              archivo: nombreArchivoConta("Diario", String(ejercicio)),
              datos: {
                titulo: "Diario de movimientos", filtro: texto,
                columnas: [{ titulo: "Asiento", ancho: 13 }, { titulo: "Fecha", ancho: 16 }, { titulo: "Cuenta", ancho: 18 }, { titulo: "Descripción", ancho: 38 },
                  { titulo: "Concepto", ancho: 50 }, { titulo: "Debe", ancho: 22, derecha: true }, { titulo: "Haber", ancho: 22, derecha: true }],
                filas: [
                  ...d.asientos.flatMap((a) => a.apuntes.map((x, i) => ({
                    celdas: [i === 0 ? String(a.numero) : "", i === 0 ? fechaCorta(a.fecha) : "", x.cuenta, x.descripcion ?? "", [x.concepto, x.documento].filter(Boolean).join(" · "), cifra(x.debe), cifra(x.haber)],
                    raya: i === 0,
                  }))),
                  { celdas: ["", "", "", "", `Sumas (${d.total.toLocaleString("es-ES")} asientos)`, cifra(d.debe), cifra(d.haber)], negrita: true, raya: true },
                ],
              },
            };
          }} />
      </div>
      <Estado error={error} cargando={isLoading} vacio={!asientos.length} textoVacio={`No hay asientos en ${ejercicio} con estos filtros.`}>
        <div className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
          <TablaInforme>
            <thead>
              <tr>
                <th className={cn(th, "hidden w-24 sm:table-cell")}>Fecha</th>
                <th className={cn(th, "hidden w-16 sm:table-cell")}>Asiento</th>
                <th className={th}>Cuenta y concepto</th>
                <th className={thD}>Debe</th>
                <th className={thD}>Haber</th>
              </tr>
            </thead>
            {asientos.map((a) => (
              <tbody key={a.id} className="cursor-pointer border-b-2 hover:bg-muted/30" onClick={() => onAbrirAsiento(a.id)}>
                {a.apuntes.map((x, i) => (
                  <tr key={i}>
                    <td className={cn(td, "hidden whitespace-nowrap sm:table-cell")}>{i === 0 ? fechaCorta(a.fecha) : ""}</td>
                    <td className={cn(td, "hidden tabular-nums sm:table-cell")}>{i === 0 ? a.numero : ""}</td>
                    <td className={cn(td, "w-full max-w-0")}>
                      {i === 0 && <span className="block text-xs text-muted-foreground sm:hidden">{fechaCorta(a.fecha)} · asiento {a.numero}</span>}
                      <span className="block truncate"><span className="tabular-nums">{x.cuenta}</span> <span className="text-muted-foreground">{x.descripcion ?? ""}</span></span>
                      <span className="block truncate text-xs text-muted-foreground">{[x.concepto, x.documento].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className={tdD}>{importe(x.debe)}</td>
                    <td className={tdD}>{importe(x.haber)}</td>
                  </tr>
                ))}
              </tbody>
            ))}
            <tfoot className="sticky bottom-0 bg-muted font-medium">
              <tr>
                <td className={cn(td, "hidden sm:table-cell")} /><td className={cn(td, "hidden sm:table-cell")} />
                <td className={td}>Sumas de los {total.toLocaleString("es-ES")} asientos</td>
                <td className={tdD}>{euros(data?.debe ?? 0)}</td>
                <td className={tdD}>{euros(data?.haber ?? 0)}</td>
              </tr>
            </tfoot>
          </TablaInforme>
          {total > POR_PAGINA && (
            <div className="flex items-center justify-end gap-2 pt-2 text-sm">
              <span className="text-muted-foreground">
                Asientos {(pagina * POR_PAGINA + 1).toLocaleString("es-ES")}–{Math.min((pagina + 1) * POR_PAGINA, total).toLocaleString("es-ES")} de {total.toLocaleString("es-ES")}
              </span>
              <Button size="icon" variant="outline" aria-label="Página anterior" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}><ChevronLeft /></Button>
              <Button size="icon" variant="outline" aria-label="Página siguiente" disabled={(pagina + 1) * POR_PAGINA >= total} onClick={() => setPagina(pagina + 1)}><ChevronRight /></Button>
            </div>
          )}
        </div>
      </Estado>
    </div>
  );
}
