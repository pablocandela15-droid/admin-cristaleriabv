import { useEffect, useMemo, useState } from "react";
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, List, MapPin, Plus, Route } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  fechaCorta, hm, hoyIso, lunesDe, sumarDias, useConfigVisitas, useVisita, useVisitasEntre, type Visita,
} from "@/hooks/useVisitas";
import { DialogoVisita } from "./DialogoVisita";
import { DialogoNuevaVisita } from "./DialogoNuevaVisita";
import { DialogoOptimizar } from "./DialogoOptimizar";
import { EtiquetaEstado, EtiquetaGoogle } from "./etiquetas";
import { CalendarioSemana } from "./CalendarioSemana";
import { CalendarioMes } from "./CalendarioMes";
import { inicioMes, nombreMes, semanasDelMes, sumarMeses } from "./calendario";

type Vista = "semana" | "mes" | "lista";
const VISTAS: Array<{ clave: Vista; texto: string; icono: typeof List }> = [
  { clave: "semana", texto: "Semana", icono: CalendarRange },
  { clave: "mes", texto: "Mes", icono: CalendarDays },
  { clave: "lista", texto: "Lista", icono: List },
];
const CLAVE_VISTA = "visitas.vista";
function vistaGuardada(): Vista {
  try {
    const v = localStorage.getItem(CLAVE_VISTA);
    return v === "mes" || v === "lista" ? v : "semana";
  } catch {
    return "semana";
  }
}

/**
 * Agenda de visitas en calendario (semana con horas o mes) o en lista por días. «Editar»: apuntar, abrir y optimizar.
 */
export function AgendaVisitas({ puedeEditar, visitaInicial }: { puedeEditar: boolean; visitaInicial: string | null }) {
  const [lunes, setLunes] = useState(() => lunesDe(hoyIso()));
  const [vista, setVistaEstado] = useState<Vista>(vistaGuardada);
  const [mes, setMes] = useState(() => inicioMes(hoyIso()));
  const setVista = (v: Vista) => {
    setVistaEstado(v);
    if (v === "mes") setMes(inicioMes(lunes));
    try {
      localStorage.setItem(CLAVE_VISTA, v);
    } catch {
      /* sin almacenamiento: solo esta vez */
    }
  };
  const domingo = sumarDias(lunes, 6);
  const semanasMes = useMemo(() => semanasDelMes(mes), [mes]);
  const [desde, hasta] = vista === "mes" ? [semanasMes[0][0], semanasMes[semanasMes.length - 1][6]] : [lunes, domingo];
  const { data: config } = useConfigVisitas();
  const { data: visitas, isLoading, isError, error } = useVisitasEntre(desde, hasta);
  const [abierta, setAbierta] = useState<string | null>(visitaInicial);
  const [nueva, setNueva] = useState(false);
  const [optimizar, setOptimizar] = useState<string | null>(null);
  const [verCanceladas, setVerCanceladas] = useState(false);

  // Si se abre desde un aviso (?id=…), salta a la semana de esa visita.
  const { data: inicial } = useVisita(visitaInicial);
  useEffect(() => {
    if (inicial) {
      setLunes(lunesDe(inicial.fecha));
      setMes(inicioMes(inicial.fecha));
    }
  }, [inicial]);

  const dias = useMemo(() => Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i)), [lunes]);
  const porDia = useMemo(() => {
    const m = new Map<string, Visita[]>();
    for (const v of visitas ?? []) {
      if (!verCanceladas && v.estado === "cancelada") continue;
      m.set(v.fecha, [...(m.get(v.fecha) ?? []), v]);
    }
    return m;
  }, [visitas, verCanceladas]);
  const visitaAbierta = (visitas ?? []).find((v) => v.id === abierta) ?? (inicial?.id === abierta ? inicial : null);
  const hoy = hoyIso();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label={vista === "mes" ? "Mes anterior" : "Semana anterior"} onClick={() => (vista === "mes" ? setMes(sumarMeses(mes, -1)) : setLunes(sumarDias(lunes, -7)))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" onClick={() => { setLunes(lunesDe(hoyIso())); setMes(inicioMes(hoyIso())); }}>Hoy</Button>
          <Button variant="outline" size="icon" aria-label={vista === "mes" ? "Mes siguiente" : "Semana siguiente"} onClick={() => (vista === "mes" ? setMes(sumarMeses(mes, 1)) : setLunes(sumarDias(lunes, 7)))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <span className="ml-2 text-sm font-medium capitalize">{vista === "mes" ? nombreMes(mes) : `${fechaCorta(lunes)} – ${fechaCorta(domingo)}`}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Vista" className="inline-flex rounded-md border p-0.5">
            {VISTAS.map(({ clave, texto, icono: Icono }) => (
              <button
                key={clave}
                type="button"
                role="tab"
                aria-selected={vista === clave}
                onClick={() => setVista(clave)}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-sm transition ${vista === clave ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              >
                <Icono className="h-4 w-4" /> {texto}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            <input type="checkbox" checked={verCanceladas} onChange={(e) => setVerCanceladas(e.target.checked)} /> Ver canceladas
          </label>
          {puedeEditar && (
            <Button onClick={() => setNueva(true)}>
              <Plus className="mr-1 h-4 w-4" /> Apuntar visita
            </Button>
          )}
        </div>
      </div>

      {config && !config.activo && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          Las reservas desde la web están apagadas: los clientes siguen pidiendo la visita por WhatsApp. Se encienden en Ajustes.
        </p>
      )}
      {isError && <p className="text-sm text-destructive">No se pudieron cargar las visitas: {(error as Error).message}</p>}

      {vista === "semana" && (isLoading ? <Skeleton className="h-96 w-full" /> : (
        <CalendarioSemana dias={dias} porDia={porDia} config={config} hoy={hoy} puedeEditar={puedeEditar} onAbrir={setAbierta} onOptimizar={setOptimizar} />
      ))}
      {vista === "mes" && (isLoading ? <Skeleton className="h-96 w-full" /> : (
        <CalendarioMes mes={mes} porDia={porDia} config={config} hoy={hoy} onAbrir={setAbierta} onDia={(f) => { setLunes(lunesDe(f)); setVista("semana"); }} />
      ))}
      {vista !== "lista" && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded-sm border border-primary/20 bg-primary/10" /> Franja de reservas</span>
          <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded-sm border-l-4 border-sky-500 bg-sky-100" /> Reservada</span>
          <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded-sm border-l-4 border-emerald-500 bg-emerald-100" /> Hecha</span>
          <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded-sm border-l-4 border-amber-500 bg-amber-100" /> No estaba</span>
        </p>
      )}

      {vista === "lista" && <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {dias.map((fecha) => {
          const dia = new Date(`${fecha}T12:00:00Z`).getUTCDay() || 7;
          const franjas = (config?.franjas ?? []).filter((f) => f.dia === dia);
          const lista = porDia.get(fecha) ?? [];
          const activas = lista.filter((v) => v.estado === "reservada");
          if (!franjas.length && !lista.length) return null;
          const bloqueado = config?.fechas_bloqueadas?.includes(fecha);
          return (
            <section key={fecha} className={`rounded-lg border p-3 ${fecha === hoy ? "border-primary" : ""}`} aria-label={fechaCorta(fecha)}>
              <header className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold capitalize">{fechaCorta(fecha)}</h2>
                  <p className="text-xs text-muted-foreground">
                    {franjas.length ? franjas.map((f) => `${f.inicio}–${f.fin}`).join(" · ") : "Sin franja"}
                    {bloqueado ? " · día bloqueado" : ""}
                  </p>
                </div>
                {puedeEditar && activas.length >= 2 && fecha > hoy && (
                  <Button size="sm" variant="outline" onClick={() => setOptimizar(fecha)}>
                    <Route className="mr-1 h-4 w-4" /> Optimizar ruta
                  </Button>
                )}
              </header>
              {isLoading ? (
                <Skeleton className="h-12 w-full" />
              ) : lista.length === 0 ? (
                <p className="text-xs text-muted-foreground">Sin visitas.</p>
              ) : (
                <ul className="space-y-1.5">
                  {lista.map((v) => (
                    <li key={v.id}>
                      <button
                        type="button"
                        onClick={() => setAbierta(v.id)}
                        className={`w-full rounded-md border px-2 py-1.5 text-left transition hover:bg-muted ${v.estado === "cancelada" ? "opacity-60 line-through" : ""}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-sm font-semibold">{hm(v.hora_inicio)}–{hm(v.hora_fin)}</span>
                          <span className="flex gap-1">
                            {v.estado !== "reservada" && <EtiquetaEstado estado={v.estado} />}
                            <EtiquetaGoogle estado={v.google_estado} compacta />
                          </span>
                        </div>
                        <p className="truncate text-sm">{v.cliente_nombre}</p>
                        <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                          <MapPin className="h-3 w-3 shrink-0" /> {v.poblacion} · {v.tipo_nombre}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>}
      {!isLoading && (visitas ?? []).length === 0 && (config?.franjas ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">No hay franjas configuradas. Añádelas en Ajustes.</p>
      )}

      {visitaAbierta && (
        <DialogoVisita visita={visitaAbierta} puedeEditar={puedeEditar} onCerrar={() => setAbierta(null)} />
      )}
      {nueva && <DialogoNuevaVisita onCerrar={() => setNueva(false)} />}
      {optimizar && <DialogoOptimizar fecha={optimizar} onCerrar={() => setOptimizar(null)} />}
    </div>
  );
}
