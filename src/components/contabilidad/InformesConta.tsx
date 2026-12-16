import { Selector } from "@/components/proyectos/comunes";
import { cn } from "@/lib/utils";
import { DiarioMovimientos } from "./informes/DiarioMovimientos";
import { ExtractoMovimientos } from "./informes/ExtractoMovimientos";
import { SumasYSaldos } from "./informes/SumasYSaldos";
import { SaldosMensuales } from "./informes/SaldosMensuales";
import { AsientosDescuadrados } from "./informes/AsientosDescuadrados";
import { CuentasAnuales } from "./informes/CuentasAnuales";

/** Los informes de ContaSOL («Asientos / IVA › Informes»), en el mismo orden. */
export const INFORMES_CONTA = [
  { valor: "diario", etiqueta: "Diario de movimientos" },
  { valor: "extracto", etiqueta: "Extracto de movimientos" },
  { valor: "sumas", etiqueta: "Balance de sumas y saldos" },
  { valor: "mensuales", etiqueta: "Saldos mensuales" },
  { valor: "descuadrados", etiqueta: "Asientos descuadrados" },
  { valor: "pyg", etiqueta: "Pérdidas y ganancias" },
  { valor: "situacion", etiqueta: "Balance de situación" },
] as const;
export type InformeConta = (typeof INFORMES_CONTA)[number]["valor"];

/**
 * Pestaña «Informes» de ContaGlass. En el ordenador, la lista de informes a la izquierda (como el menú de ContaSOL);
 * en el móvil, un desplegable. Cada informe sale en pantalla y se puede sacar en PDF (para ver o imprimir) y en Excel.
 */
export function InformesConta({ informe, onInforme, ejercicio, digitos, onVerMayor, onAbrirAsiento }: {
  informe: InformeConta; onInforme: (i: InformeConta) => void; ejercicio: number; digitos: number; onVerMayor: (cuenta: string) => void; onAbrirAsiento: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
      <nav aria-label="Informes" className="hidden w-52 shrink-0 lg:block">
        <ul className="space-y-0.5 border-r pr-2">
          {INFORMES_CONTA.map((i) => (
            <li key={i.valor}>
              <button type="button" onClick={() => onInforme(i.valor)} aria-current={informe === i.valor ? "page" : undefined}
                className={cn("w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted", informe === i.valor && "bg-primary/10 font-medium text-primary")}>
                {i.etiqueta}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <Selector value={informe} onChange={(v) => onInforme(v as InformeConta)} className="lg:hidden">
        {INFORMES_CONTA.map((i) => <option key={i.valor} value={i.valor}>{i.etiqueta}</option>)}
      </Selector>
      <div className="min-w-0 flex-1">
        {informe === "diario" && <DiarioMovimientos ejercicio={ejercicio} onAbrirAsiento={onAbrirAsiento} />}
        {informe === "extracto" && <ExtractoMovimientos ejercicio={ejercicio} digitos={digitos} onAbrirAsiento={onAbrirAsiento} onVerMayor={onVerMayor} />}
        {informe === "sumas" && <SumasYSaldos ejercicio={ejercicio} digitos={digitos} onVerMayor={onVerMayor} />}
        {informe === "mensuales" && <SaldosMensuales ejercicio={ejercicio} digitos={digitos} onVerMayor={onVerMayor} />}
        {informe === "descuadrados" && <AsientosDescuadrados ejercicio={ejercicio} onAbrirAsiento={onAbrirAsiento} />}
        {informe === "pyg" && <CuentasAnuales key="pyg" modo="pyg" ejercicio={ejercicio} onVerMayor={onVerMayor} />}
        {informe === "situacion" && <CuentasAnuales key="situacion" modo="balance" ejercicio={ejercicio} onVerMayor={onVerMayor} />}
      </div>
    </div>
  );
}
