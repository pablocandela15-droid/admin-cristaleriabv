import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useCanAccessSection } from "@/hooks/useUserRole";
import { useAdminFeatureToggles } from "@/hooks/useAdminFeatureToggles";
import { CargandoContenido } from "@/components/PanelLayout";

/**
 * /facturas: Facturas vive como pestaña de Proyectos. Quien puede ver Proyectos (y el módulo está activado) va a
 * /proyectos?pestana=facturas conservando el resto de la URL (`?tab=cargar`, `&doc=…`), así los enlaces de avisos y
 * de la cola de subida siguen valiendo. Quien solo tiene Facturas sigue viendo la página de siempre.
 */
export function RutaFacturas({ children }: { children: ReactNode }) {
  const { canAccess, loading } = useCanAccessSection("proyectos");
  const { isEnabled, loading: cargandoModulos } = useAdminFeatureToggles();
  const { search } = useLocation();
  if (loading || cargandoModulos) return <CargandoContenido />;
  if (canAccess && isEnabled("proyectos")) {
    const p = new URLSearchParams(search);
    p.set("pestana", "facturas");
    return <Navigate to={`/proyectos?${p.toString()}`} replace />;
  }
  return <>{children}</>;
}
