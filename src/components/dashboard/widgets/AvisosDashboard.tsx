// Dashboard › «Avisos» (10/11/2026). Los avisos que ya hay en el panel (los de la campana y la página
// Avisos), cada uno con el enlace a su origen. Solo los de las secciones que el usuario puede ver (ver
// lib/dashboard/avisosDashboard.ts). Tocar uno lo marca leído y abre su origen, como en la campana;
// «✓» lo da por revisado sin salir; las etiquetas de sección filtran la lista y «Revisar todos» marca
// todos los que se ven; «Ver todos» lleva a /avisos.
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowUpRight, Bell, Check, CheckCheck, Info } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useNotificacionesDashboard, type NotificacionDashboard } from "@/hooks/useNotificacionesDashboard";
import { useSuperAdmin } from "@/hooks/useSuperAdmin";
import { useCanAccessSection } from "@/hooks/useUserRole";
import { etiquetaDia, horaAviso, rutaDeAviso, TIPO_ICON } from "@/lib/avisos";
import {
  avisosParaDashboard,
  ETIQUETA_SECCION_AVISO,
  seccionDeAviso,
  sinLeerPorSeccion,
  type PermisosAvisos,
  type SeccionAviso,
} from "@/lib/dashboard/avisosDashboard";
import { cn } from "@/lib/utils";

const FOCO = "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const MAX_FILAS = 15;

function usePermisosAvisos(): PermisosAvisos & { cargando: boolean } {
  const { isSuperAdmin, loading } = useSuperAdmin();
  const facturas = useCanAccessSection("facturas");
  const subida = useCanAccessSection("facturas_subida");
  return {
    superAdmin: isSuperAdmin,
    facturas: facturas.canAccess || subida.canAccess,
    cargando: loading || facturas.loading || subida.loading,
  };
}

const cuando = (iso: string) => {
  const dia = etiquetaDia(iso);
  return dia === "Hoy" ? horaAviso(iso) : dia === "Ayer" ? `Ayer ${horaAviso(iso)}` : new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
};

export function AvisosDashboard() {
  const { notificaciones, loading, marcarLeida, marcarTodasLeidas } = useNotificacionesDashboard();
  const [filtro, setFiltro] = useState<SeccionAviso | null>(null);
  const permisos = usePermisosAvisos();
  const navigate = useNavigate();
  const { cargando, superAdmin, facturas } = permisos;
  const avisos = useMemo(
    () => (cargando ? [] : avisosParaDashboard(notificaciones, { superAdmin, facturas })),
    [notificaciones, cargando, superAdmin, facturas],
  );
  const porSeccion = useMemo(() => sinLeerPorSeccion(avisos), [avisos]);
  const visibles = useMemo(() => (filtro ? avisos.filter((n) => seccionDeAviso(n) === filtro) : avisos), [avisos, filtro]);
  const haySinLeer = porSeccion.length > 0;

  // Abre su origen y lo da por revisado, como en la campana.
  const abrir = (n: NotificacionDashboard, ruta: string | null) => {
    void marcarLeida(n.id);
    if (ruta) navigate(ruta);
  };

  return (
    <Card className="flex min-h-0 flex-col shadow-sm" data-testid="widget-avisos">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 space-y-0 px-4 py-2.5 sm:px-5">
        <CardTitle className="flex items-center gap-1.5 text-sm font-medium">
          <Bell className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Avisos
        </CardTitle>
        <div className="flex items-center gap-1">
          {haySinLeer && (
            <button
              type="button"
              onClick={() => void marcarTodasLeidas()}
              className={cn("inline-flex min-h-11 items-center sm:min-h-8 gap-1 px-1 text-xs font-medium text-muted-foreground hover:text-foreground", FOCO)}
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" /> Revisar todos
            </button>
          )}
          <Link to="/avisos" className={cn("inline-flex min-h-11 items-center sm:min-h-8 gap-1 px-1 text-xs font-medium text-primary hover:underline", FOCO)}>
            Ver todos <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-col gap-2 overflow-hidden px-4 pb-3 pt-0 sm:px-5">
        {loading || cargando ? (
          <p className="py-1 text-sm text-muted-foreground" role="status">Cargando avisos…</p>
        ) : avisos.length === 0 ? (
          <p className="py-1 text-sm text-muted-foreground">No hay avisos.</p>
        ) : (
          <>
            {porSeccion.length > 0 && (
              <ul aria-label="Sin leer por sección" className="flex shrink-0 flex-wrap gap-1.5">
                {porSeccion.map(({ seccion, n }) => (
                  <li key={seccion}>
                    <button
                      type="button"
                      aria-pressed={filtro === seccion}
                      onClick={() => setFiltro((f) => (f === seccion ? null : seccion))}
                      className={cn(
                        "min-h-9 rounded-full px-2.5 sm:min-h-7 py-0.5 text-xs font-medium transition-colors",
                        filtro === seccion ? "bg-destructive text-destructive-foreground" : "bg-destructive/10 text-destructive hover:bg-destructive/20",
                        FOCO,
                      )}
                    >
                      {ETIQUETA_SECCION_AVISO[seccion]} · {n}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <ul aria-label="Últimos avisos" className="min-h-0 flex-1 divide-y divide-border/60 overflow-y-auto overscroll-contain pr-1">
              {visibles.slice(0, MAX_FILAS).map((n) => {
                const Icono = TIPO_ICON[n.tipo] || Info;
                const ruta = rutaDeAviso(n);
                const seAbre = !!ruta;
                const contenido = (
                  <>
                    <Icono className={cn("mt-0.5 h-4 w-4 shrink-0", n.leida ? "text-muted-foreground" : "text-destructive")} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className={cn("truncate text-sm", !n.leida && "font-medium")}>{n.titulo}</span>
                      </span>
                      {n.mensaje ? <span className="block truncate text-xs text-foreground/80">{n.mensaje}</span> : null}
                      <span className="block truncate text-xs text-muted-foreground">
                        {ETIQUETA_SECCION_AVISO[seccionDeAviso(n)]} · {cuando(n.created_at)}
                        {n.leida ? " · Revisado" : ""}
                      </span>
                    </span>
                  </>
                );
                return (
                  <li key={n.id} className="flex items-start gap-1">
                    {seAbre ? (
                      <button
                        type="button"
                        onClick={() => abrir(n, ruta)}
                        className={cn("flex min-w-0 flex-1 items-start gap-2 py-1.5 text-left hover:bg-muted/50", FOCO)}
                        aria-label={`Abrir: ${n.titulo}${n.mensaje ? `, ${n.mensaje}` : ""}`}
                      >
                        {contenido}
                      </button>
                    ) : (
                      <div className="flex min-w-0 flex-1 items-start gap-2 py-1.5">{contenido}</div>
                    )}
                    {!n.leida && (
                      <button
                        type="button"
                        onClick={() => void marcarLeida(n.id)}
                        className={cn("mt-0.5 flex h-11 w-11 shrink-0 sm:mt-1 sm:h-9 sm:w-9 items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground", FOCO)}
                        aria-label={`Marcar como revisado: ${n.titulo}`}
                        title="Revisado"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
              {visibles.length === 0 && <li className="py-3 text-center text-sm text-muted-foreground">No hay avisos de esta sección.</li>}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
