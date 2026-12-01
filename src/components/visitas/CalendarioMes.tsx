import { hm, type ConfigVisitas, type Visita } from "@/hooks/useVisitas";
import { COLOR_ESTADO, diaIso, inicioMes, semanasDelMes } from "./calendario";

const CABECERA = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const MAX_EN_DIA = 3;

/**
 * Vista de calendario de un mes: cada día con sus visitas (hora y población). Los días con franja de reserva van
 * marcados. Pulsar el número del día abre esa semana; pulsar una visita, su ficha.
 */
export function CalendarioMes({
  mes, porDia, config, hoy, onAbrir, onDia,
}: {
  mes: string;
  porDia: Map<string, Visita[]>;
  config: ConfigVisitas | null | undefined;
  hoy: string;
  onAbrir: (id: string) => void;
  onDia: (fecha: string) => void;
}) {
  const semanas = semanasDelMes(mes);
  const delMes = inicioMes(mes).slice(0, 7);
  const diasConFranja = new Set((config?.franjas ?? []).map((f) => f.dia));

  return (
    <div className="overflow-x-auto rounded-lg border">
      <div className="grid min-w-[640px] grid-cols-7">
        {CABECERA.map((d) => (
          <div key={d} className="border-b px-2 py-1.5 text-xs font-semibold text-muted-foreground">{d}</div>
        ))}
        {semanas.flat().map((f, i) => {
          const fuera = f.slice(0, 7) !== delMes;
          const lista = porDia.get(f) ?? [];
          const franja = diasConFranja.has(diaIso(f)) && !config?.fechas_bloqueadas?.includes(f);
          const bloqueado = config?.fechas_bloqueadas?.includes(f);
          return (
            <div
              key={f}
              className={`min-h-[6.5rem] border-b p-1 ${i % 7 ? "border-l" : ""} ${fuera ? "bg-muted/30" : ""} ${franja && !fuera ? "bg-primary/[0.05]" : ""}`}
            >
              <div className="mb-1 flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => onDia(f)}
                  aria-label={`Ver la semana del ${new Date(`${f}T12:00:00Z`).toLocaleDateString("es-ES", { day: "numeric", month: "long", timeZone: "UTC" })}`}
                  className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs tabular-nums hover:bg-muted ${f === hoy ? "bg-primary font-semibold text-primary-foreground hover:bg-primary/90" : fuera ? "text-muted-foreground" : "font-medium"}`}
                >
                  {Number(f.slice(8))}
                </button>
                {bloqueado ? (
                  <span className="text-[10px] text-muted-foreground">Bloqueado</span>
                ) : franja && !fuera ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-primary/60" title="Día con franja de visitas" aria-hidden />
                ) : null}
              </div>
              <ul className="space-y-0.5">
                {lista.slice(0, MAX_EN_DIA).map((v) => (
                  <li key={v.id}>
                    <button
                      type="button"
                      onClick={() => onAbrir(v.id)}
                      title={`${hm(v.hora_inicio)}–${hm(v.hora_fin)} · ${v.cliente_nombre} · ${v.poblacion}`}
                      className={`block w-full truncate rounded border-l-2 px-1 py-0.5 text-left text-[11px] leading-tight ${COLOR_ESTADO[v.estado]}`}
                    >
                      <span className="tabular-nums font-semibold">{hm(v.hora_inicio)}</span> {v.poblacion}
                    </button>
                  </li>
                ))}
                {lista.length > MAX_EN_DIA && (
                  <li>
                    <button type="button" onClick={() => onDia(f)} className="px-1 text-[11px] font-medium text-primary hover:underline">
                      +{lista.length - MAX_EN_DIA} más
                    </button>
                  </li>
                )}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
