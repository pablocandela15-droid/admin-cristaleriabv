import { Estado, Salidas, TablaInforme, cifra, nombreArchivoConta, td, tdD, th, thD } from "./comunes";
import { useAsientosDescuadrados } from "@/hooks/useInformesConta";
import { csv } from "@/lib/contabilidad/calculos";
import { euros, fechaCorta } from "@/lib/ventas/calculos";
import { cn } from "@/lib/utils";

/**
 * Asientos descuadrados: los que tienen distinto debe que haber (o ningún apunte). En el panel no se pueden guardar
 * así: solo llegan de ContaSOL, que sí los dejaba. Al pulsar uno se abre para corregirlo.
 */
export function AsientosDescuadrados({ ejercicio, onAbrirAsiento }: { ejercicio: number; onAbrirAsiento: (id: string) => void }) {
  const { data = [], isLoading, error } = useAsientosDescuadrados(ejercicio);
  const diferencia = data.reduce((t, a) => t + a.debe - a.haber, 0);
  const columnas = ["Asiento", "Fecha", "Concepto", "Debe", "Haber", "Diferencia"];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted-foreground">
          {data.length ? `${data.length.toLocaleString("es-ES")} ${data.length === 1 ? "asiento descuadrado" : "asientos descuadrados"} en ${ejercicio} · diferencia total ${euros(diferencia)}` : `Ejercicio ${ejercicio}`}
        </p>
        <Salidas className="ml-auto" disabled={!data.length}
          csv={() => ({ nombre: `asientos-descuadrados-${ejercicio}.csv`, contenido: csv(columnas, data.map((a) => [a.numero, a.fecha, a.concepto, a.debe, a.haber, a.debe - a.haber])) })}
          pdf={() => ({
            archivo: nombreArchivoConta("Asientos descuadrados", String(ejercicio)),
            datos: {
              titulo: "Asientos descuadrados", filtro: `Ejercicio ${ejercicio}`,
              columnas: [{ titulo: "Asiento", ancho: 14 }, { titulo: "Fecha", ancho: 18 }, { titulo: "Concepto", ancho: 80 }, ...["Debe", "Haber", "Diferencia"].map((t) => ({ titulo: t, ancho: 24, derecha: true }))],
              filas: [
                ...data.map((a) => ({ celdas: [String(a.numero), fechaCorta(a.fecha), a.concepto, cifra(a.debe), cifra(a.haber), cifra(a.debe - a.haber)] })),
                { celdas: ["", "", "Diferencia total", "", "", cifra(diferencia)], negrita: true, raya: true },
              ],
            },
          })} />
      </div>
      <Estado error={error} cargando={isLoading} vacio={!data.length} textoVacio={`Todos los asientos de ${ejercicio} cuadran.`}>
        <TablaInforme>
          <thead>
            <tr>
              <th className={cn(th, "w-16")}>Asiento</th>
              <th className={cn(th, "hidden w-24 sm:table-cell")}>Fecha</th>
              <th className={th}>Concepto</th>
              <th className={cn(thD, "hidden md:table-cell")}>Debe</th>
              <th className={cn(thD, "hidden md:table-cell")}>Haber</th>
              <th className={thD}>Diferencia</th>
            </tr>
          </thead>
          <tbody>
            {data.map((a) => (
              <tr key={a.id} className="cursor-pointer border-b hover:bg-muted/40" onClick={() => onAbrirAsiento(a.id)}>
                <td className={cn(td, "tabular-nums")}>{a.numero}</td>
                <td className={cn(td, "hidden whitespace-nowrap sm:table-cell")}>{fechaCorta(a.fecha)}</td>
                <td className={cn(td, "w-full max-w-0")}>
                  <span className="block truncate">{a.concepto || "Sin concepto"}</span>
                  <span className="block text-xs text-muted-foreground">{a.apuntes ? `${a.apuntes} apuntes` : "Sin apuntes"}<span className="sm:hidden"> · {fechaCorta(a.fecha)}</span></span>
                </td>
                <td className={cn(tdD, "hidden md:table-cell")}>{euros(a.debe)}</td>
                <td className={cn(tdD, "hidden md:table-cell")}>{euros(a.haber)}</td>
                <td className={cn(tdD, "font-medium text-destructive")}>{euros(a.debe - a.haber)}</td>
              </tr>
            ))}
          </tbody>
        </TablaInforme>
      </Estado>
    </div>
  );
}
