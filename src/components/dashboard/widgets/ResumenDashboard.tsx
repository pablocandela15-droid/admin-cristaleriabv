// Dashboard › «Hoy en la cristalería» (01/12/2026): una tarjeta por módulo con lo que hay que mirar hoy
// (visitas, solicitudes de la web, proyectos y gasto en facturas). Cada una lleva a su sección y solo sale si
// el usuario ve ese módulo y está activado. Cálculos en lib/dashboard/resumen.ts; datos en useResumenDashboard.
import { RUTA_FACTURAS } from "@/lib/facturas/rutas";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Briefcase, CalendarClock, FileText, Receipt } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useResumenDashboard } from "@/hooks/useResumenDashboard";
import { cuandoVisita, eurosRedondos } from "@/lib/dashboard/resumen";
import { precargarSeccion } from "@/lib/precargaSecciones";
import { moduloPorClave, type IconoModulo } from "@/lib/modulosPanel";
import { cn } from "@/lib/utils";

const FOCO = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** La ruta del módulo según el catálogo (si un módulo cambia de sitio, la tarjeta le sigue). */
const rutaDe = (clave: string) => moduloPorClave(clave)?.rutas[0] ?? `/${clave}`;

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

interface PropsTarjeta {
  id: string;
  ruta: string;
  titulo: string;
  icono: IconoModulo;
  cifra: ReactNode;
  /** Resalta la cifra (algo pendiente que mirar). */
  aviso?: boolean;
  children?: ReactNode;
}

function Tarjeta({ id, ruta, titulo, icono: Icono, cifra, aviso, children }: PropsTarjeta) {
  return (
    <li>
      <Link
        to={ruta}
        data-testid={`resumen-${id}`}
        onMouseEnter={() => precargarSeccion(ruta)}
        onTouchStart={() => precargarSeccion(ruta)}
        onFocus={() => precargarSeccion(ruta)}
        className={cn(
          "flex h-full min-h-11 flex-col gap-0.5 rounded-lg border bg-card px-3 py-2.5 shadow-sm transition-colors hover:bg-muted/50",
          FOCO,
        )}
      >
        <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <Icono className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {titulo}
        </span>
        <span className={cn("text-xl font-semibold leading-tight tabular-nums", aviso && "text-destructive")}>{cifra}</span>
        {children ? <span className="block space-y-0.5 text-sm leading-snug text-muted-foreground">{children}</span> : null}
      </Link>
    </li>
  );
}

const Linea = ({ children }: { children: ReactNode }) => <span className="block break-words">{children}</span>;

/** Mientras carga, la tarjeta con «…»; con error (p. ej. falta la migración en ese entorno), no sale. */
function estado<T>(q: UseQueryResult<T>, visible: boolean): "oculta" | "cargando" | T {
  if (!visible || q.isError) return "oculta";
  if (q.isPending || q.data === undefined) return "cargando";
  return q.data;
}

export function ResumenDashboard() {
  const { hoy, cargando, visibles, visitas, presupuestos, proyectos, facturas } = useResumenDashboard();
  if (cargando) return null;

  const v = estado(visitas, visibles.visitas);
  const p = estado(presupuestos, visibles.presupuestos);
  const pr = estado(proyectos, visibles.proyectos);
  const f = estado(facturas, visibles.facturas);
  if ([v, p, pr, f].every((x) => x === "oculta")) return null;

  return (
    <section aria-labelledby="titulo-resumen" data-testid="widget-resumen">
      <h2 id="titulo-resumen" className="sr-only">Hoy en la cristalería</h2>
      <ul className="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2 xl:grid-cols-4">
        {v !== "oculta" && (
          <Tarjeta id="visitas" ruta={rutaDe("visitas")} titulo="Visitas técnicas" icono={CalendarClock}
            cifra={v === "cargando" ? "…" : v.hoy ? plural(v.hoy, "visita hoy", "visitas hoy") : "Ninguna hoy"}>
            {v !== "cargando" && (
              <>
                <Linea>{`${v.semana} en los próximos 7 días`}</Linea>
                {v.proxima ? (
                  <Linea>
                    Siguiente: {cuandoVisita(v.proxima, hoy)} · {v.proxima.cliente_nombre}
                    {v.proxima.poblacion ? ` (${v.proxima.poblacion})` : ""}
                  </Linea>
                ) : null}
              </>
            )}
          </Tarjeta>
        )}
        {p !== "oculta" && (
          <Tarjeta id="presupuestos" ruta={rutaDe("presupuestos")} titulo="Solicitudes de la web" icono={FileText}
            aviso={p !== "cargando" && p.solicitudes > 0}
            cifra={p === "cargando" ? "…" : p.solicitudes ? `${p.solicitudes} por revisar` : "Al día"}>
            {p !== "cargando" && (
              <Linea>
                {p.enviados ? `${plural(p.enviados, "enviado", "enviados")} sin respuesta` : "Ningún enviado pendiente"}
                {p.caducados ? ` · ${plural(p.caducados, "caducado", "caducados")}` : ""}
              </Linea>
            )}
          </Tarjeta>
        )}
        {pr !== "oculta" && (
          <Tarjeta id="proyectos" ruta={rutaDe("proyectos")} titulo="Proyectos" icono={Briefcase}
            cifra={pr === "cargando" ? "…" : `${pr.enCurso} en curso`}>
            {pr !== "cargando" && (
              <>
                <Linea>{pr.porEmpezar} por empezar</Linea>
                {pr.numPorCobrar ? <Linea>Por cobrar: {eurosRedondos(pr.porCobrar)} ({plural(pr.numPorCobrar, "finalizado", "finalizados")})</Linea> : null}
                {pr.numEnEspera ? <Linea>Esperando respuesta: {eurosRedondos(pr.enEspera)} sin IVA</Linea> : null}
              </>
            )}
          </Tarjeta>
        )}
        {f !== "oculta" && (
          <Tarjeta id="facturas" ruta={RUTA_FACTURAS} titulo="Gasto en facturas" icono={Receipt}
            cifra={f === "cargando" ? "…" : eurosRedondos(f.mes)}>
            {f !== "cargando" && (
              <>
                <Linea>{plural(f.numMes, "factura", "facturas")} de {f.etiquetaMes}</Linea>
                <Linea>{f.etiquetaMesAnterior[0].toUpperCase() + f.etiquetaMesAnterior.slice(1)}: {eurosRedondos(f.mesAnterior)}</Linea>
              </>
            )}
          </Tarjeta>
        )}
      </ul>
    </section>
  );
}
