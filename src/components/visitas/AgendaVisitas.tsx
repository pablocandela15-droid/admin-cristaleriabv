import { useEffect, useMemo, useState } from "react";
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, List, Map as IconoMapa, MapPin, Plus, Route } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  fechaCorta, hm, hoyIso, lunesDe, sumarDias, textoKm, textoMinutos, useConfigVisitas, useRutasVisitas, useVisita, useVisitasEntre,
  type Visita,
} from "@/hooks/useVisitas";
import { DialogoVisita } from "./DialogoVisita";
import { DialogoNuevaVisita } from "./DialogoNuevaVisita";
import { DialogoOptimizar } from "./DialogoOptimizar";
import { EtiquetaEstado, EtiquetaGoogle } from "./etiquetas";
import { CalendarioSemana } from "./CalendarioSemana";
import { CalendarioMes } from "./CalendarioMes";
import { MapaVisitas, Tramo } from "./MapaVisitas";
import { diaIso, inicioMes, nombreMes, semanasDelMes, sumarMeses, tramoDeLlegada } from "./calendario";

type Vista = "semana" | "mes" | "lista" | "mapa";
const VISTAS: Array<{ clave: Vista; texto: string; icono: typeof List }> = [
  { clave: "semana", texto: "Semana", icono: CalendarRange },
  { clave: "mes", texto: "Mes", icono: CalendarDays },
  { clave: "lista", texto: "Lista", icono: List },
  { clave: "mapa", texto: "Mapa", icono: IconoMapa },
];
const CLAVE_VISTA = "visitas.vista";
function vistaGuardada(): Vista {
  try {
    const v = localStorage.getItem(CLAVE_VISTA);
    return v === "mes" || v === "lista" || v === "mapa" ? v : "semana";
  } catch {
    return "semana";
  }
}

const NOMBRE_CORTO = ["L", "M", "X", "J", "V", "S", "D"];

/**
 * Agenda de visitas: calendario de la semana (en el móvil, un día cada vez con una tira para cambiar de día), del
 * mes, lista por días con los km entre visitas, o mapa con la ruta de cada día. «Editar»: apuntar, abrir y optimizar.
 */
export function AgendaVisitas({ puedeEditar, visitaInicial }: { puedeEditar: boolean; visitaInicial: string | null }) {
  const [lunes, setLunes] = useState(() => lunesDe(hoyIso()));
  const [vista, setVistaEstado] = useState<Vista>(vistaGuardada);
  const [mes, setMes] = useState(() => inicioMes(hoyIso()));
  const [diaMovil, setDiaMovil] = useState(() => hoyIso());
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

  // Km entre visitas: en la lista y en el mapa (este, con el trazado por carretera).
  const firmaVisitas = (visitas ?? []).map((v) => `${v.id}:${v.hora_inicio}:${v.estado}:${v.lat}`).join("|");
  const rutas = useRutasVisitas(lunes, domingo, {
    trazado: vista === "mapa",
    activo: (vista === "lista" || vista === "mapa") && (visitas ?? []).some((v) => v.estado !== "cancelada"),
    firma: firmaVisitas,
  });

  // Si se abre desde un aviso (?id=…), salta a la semana de esa visita.
  const { data: inicial } = useVisita(visitaInicial);
  useEffect(() => {
    if (inicial) {
      setLunes(lunesDe(inicial.fecha));
      setMes(inicioMes(inicial.fecha));
      setDiaMovil(inicial.fecha);
    }
  }, [inicial]);

  const dias = useMemo(() => Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i)), [lunes]);
  // El día del móvil siempre dentro de la semana que se ve (al cambiar de semana, el mismo día de la semana).
  const diaSel = dias.includes(diaMovil) ? diaMovil : dias[diaIso(diaMovil) - 1];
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
  const irHoy = () => { setLunes(lunesDe(hoy)); setMes(inicioMes(hoy)); setDiaMovil(hoy); };
  const mover = (n: number) => (vista === "mes" ? setMes(sumarMeses(mes, n)) : setLunes(sumarDias(lunes, 7 * n)));
  const periodo = vista === "mes" ? nombreMes(mes) : `${fechaCorta(lunes)} – ${fechaCorta(domingo)}`;
  // En el móvil, sin el día de la semana: «30 nov – 6 dic».
  const corto = (f: string) => new Date(`${f}T12:00:00Z`).toLocaleDateString("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
  const periodoCorto = vista === "mes" ? periodo.replace(" de ", " ") : `${corto(lunes)} – ${corto(domingo)}`;

  return (
    <div className="space-y-3">
      {/* Barra: navegación y periodo; debajo (en el móvil) la vista y las acciones. */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-1.5">
          <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 sm:h-10 sm:w-10" aria-label={vista === "mes" ? "Mes anterior" : "Semana anterior"} onClick={() => mover(-1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" className="h-11 shrink-0 sm:h-10" onClick={irHoy}>Hoy</Button>
          <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 sm:h-10 sm:w-10" aria-label={vista === "mes" ? "Mes siguiente" : "Semana siguiente"} onClick={() => mover(1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <h2 className="ml-1.5 min-w-0 flex-1 truncate font-titulo text-base font-semibold first-letter:uppercase sm:text-lg" aria-live="polite"><span className="sm:hidden">{periodoCorto}</span><span className="hidden sm:inline">{periodo}</span></h2>
          {puedeEditar && (
            <Button className="h-11 shrink-0 px-3 sm:h-10 lg:hidden" onClick={() => setNueva(true)} aria-label="Apuntar visita">
              <Plus className="h-4 w-4 sm:mr-1" /> <span className="hidden sm:inline">Apuntar visita</span>
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div role="tablist" aria-label="Vista" className="grid w-full grid-cols-4 rounded-lg border bg-muted/40 p-1 sm:w-auto">
            {VISTAS.map(({ clave, texto, icono: Icono }) => (
              <button
                key={clave}
                type="button"
                role="tab"
                aria-selected={vista === clave}
                onClick={() => setVista(clave)}
                className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${vista === clave ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-background hover:text-foreground"}`}
              >
                <Icono className="hidden h-4 w-4 shrink-0 min-[400px]:block" aria-hidden /> <span>{texto}</span>
              </button>
            ))}
          </div>
          <label className="flex min-h-10 items-center gap-2 text-sm text-muted-foreground">
            <Switch checked={verCanceladas} onCheckedChange={setVerCanceladas} aria-label="Ver canceladas" /> Canceladas
          </label>
          {puedeEditar && (
            <Button className="hidden h-10 lg:inline-flex" onClick={() => setNueva(true)}>
              <Plus className="mr-1 h-4 w-4" /> Apuntar visita
            </Button>
          )}
        </div>
      </div>

      {config && !config.activo && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          Las reservas desde la web están apagadas: los clientes siguen pidiendo la visita por WhatsApp. Se encienden en Ajustes.
        </p>
      )}
      {isError && <p className="text-sm text-destructive">No se pudieron cargar las visitas: {(error as Error).message}</p>}

      {vista === "semana" && (isLoading ? <Skeleton className="h-96 w-full" /> : (
        <>
          {/* Móvil: un día cada vez. */}
          <div className="space-y-2 md:hidden">
            <div role="tablist" aria-label="Día" className="grid grid-cols-7 gap-1">
              {dias.map((f, i) => {
                const n = (porDia.get(f) ?? []).filter((v) => v.estado !== "cancelada").length;
                const franja = (config?.franjas ?? []).some((x) => x.dia === i + 1);
                const activo = f === diaSel;
                return (
                  <button
                    key={f}
                    type="button"
                    role="tab"
                    aria-selected={activo}
                    aria-label={`${fechaCorta(f)}${n ? `, ${n} visita${n > 1 ? "s" : ""}` : ""}`}
                    onClick={() => setDiaMovil(f)}
                    className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-lg border text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${activo ? "border-primary bg-primary text-primary-foreground" : f === hoy ? "border-primary/60 bg-background" : franja ? "bg-background" : "bg-muted/40 text-muted-foreground"}`}
                  >
                    <span className="font-medium">{NOMBRE_CORTO[i]}</span>
                    <span className="text-base font-semibold tabular-nums leading-none">{Number(f.slice(8))}</span>
                    <span className={`h-1.5 w-1.5 rounded-full ${n ? (activo ? "bg-primary-foreground" : "bg-sky-500") : "bg-transparent"}`} aria-hidden />
                  </button>
                );
              })}
            </div>
            <CalendarioSemana dias={[diaSel]} todos porDia={porDia} config={config} hoy={hoy} puedeEditar={puedeEditar} onAbrir={setAbierta} onOptimizar={setOptimizar} />
          </div>
          <div className="hidden md:block">
            <CalendarioSemana dias={dias} porDia={porDia} config={config} hoy={hoy} puedeEditar={puedeEditar} onAbrir={setAbierta} onOptimizar={setOptimizar} />
          </div>
        </>
      ))}
      {vista === "mes" && (isLoading ? <Skeleton className="h-96 w-full" /> : (
        <CalendarioMes mes={mes} porDia={porDia} config={config} hoy={hoy} onAbrir={setAbierta} onDia={(f) => { setLunes(lunesDe(f)); setDiaMovil(f); setVista("semana"); }} />
      ))}
      {(vista === "semana" || vista === "mes") && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm border border-primary/25 bg-primary/10" /> Franja de reservas</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm border-l-4 border-sky-500 bg-sky-100" /> Reservada</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm border-l-4 border-emerald-500 bg-emerald-100" /> Hecha</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm border-l-4 border-amber-500 bg-amber-100" /> No estaba</span>
        </p>
      )}

      {vista === "mapa" && (isLoading ? <Skeleton className="h-96 w-full" /> : (
        <MapaVisitas
          dias={dias}
          porDia={porDia}
          rutas={rutas.data}
          cargando={rutas.isLoading || rutas.isFetching}
          errorRutas={rutas.isError ? (rutas.error as Error).message : null}
          onAbrir={setAbierta}
        />
      ))}

      {vista === "lista" && <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {dias.map((fecha) => {
          const dia = diaIso(fecha);
          const franjas = (config?.franjas ?? []).filter((f) => f.dia === dia);
          const lista = porDia.get(fecha) ?? [];
          const activas = lista.filter((v) => v.estado === "reservada");
          if (!franjas.length && !lista.length) return null;
          const bloqueado = config?.fechas_bloqueadas?.includes(fecha);
          const ruta = rutas.data?.dias.find((d) => d.fecha === fecha);
          const llegada = tramoDeLlegada(ruta);
          return (
            <section key={fecha} className={`rounded-xl border bg-card p-3 ${fecha === hoy ? "border-primary ring-1 ring-primary/30" : ""}`} aria-label={fechaCorta(fecha)}>
              <header className="mb-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold capitalize">{fechaCorta(fecha)}</h3>
                  <p className="text-xs text-muted-foreground">
                    {franjas.length ? franjas.map((f) => `${f.inicio}–${f.fin}`).join(" · ") : "Sin franja"}
                    {bloqueado ? " · día bloqueado" : ""}
                    {ruta ? <> · <span className="tabular-nums text-foreground">{textoKm(ruta.km)}</span> · {textoMinutos(ruta.minutos)} de coche</> : null}
                  </p>
                </div>
                {puedeEditar && activas.length >= 2 && fecha > hoy && (
                  <Button size="sm" variant="outline" className="h-10 shrink-0" onClick={() => setOptimizar(fecha)}>
                    <Route className="mr-1 h-4 w-4" /> Optimizar
                  </Button>
                )}
              </header>
              {isLoading ? (
                <Skeleton className="h-12 w-full" />
              ) : lista.length === 0 ? (
                <p className="text-xs text-muted-foreground">Sin visitas.</p>
              ) : (
                <ul>
                  {lista.map((v) => {
                    const t = v.estado !== "cancelada" ? llegada.get(v.id) : undefined;
                    return (
                      <li key={v.id}>
                        {t && <Tramo km={t.km} minutos={t.minutos} />}
                        <button
                          type="button"
                          onClick={() => setAbierta(v.id)}
                          className={`w-full rounded-lg border bg-background px-3 py-2 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${v.estado === "cancelada" ? "opacity-60 line-through" : ""}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold tabular-nums">{hm(v.hora_inicio)}–{hm(v.hora_fin)}</span>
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
                    );
                  })}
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
