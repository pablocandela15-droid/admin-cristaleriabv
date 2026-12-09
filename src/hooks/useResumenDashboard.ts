import { useQuery } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useUserRole } from "@/hooks/useUserRole";
import { useSuperAdmin } from "@/hooks/useSuperAdmin";
import { useAdminFeatureToggles } from "@/hooks/useAdminFeatureToggles";
import { moduloActivo, moduloPorClave } from "@/lib/modulosPanel";
import { hoyIso, sumarDias } from "@/lib/presupuestos/estados";
import {
  ESTADOS_CON_IMPORTE, rangoGasto, resumenGasto, resumenPresupuestos, resumenProyectos, resumenVisitas,
  type FacturaResumen, type LineaResumen, type PresupuestoResumen, type ProyectoResumen, type VisitaResumen,
} from "@/lib/dashboard/resumen";

// ---------------------------------------------------------------------------
// Dashboard › «Hoy en la cristalería»: una consulta pequeña por tarjeta, con la RLS de su sección. Cada una solo
// se lanza si el usuario ve ese módulo («Ver») y está activado en Control del Panel. Si la tabla aún no existe en
// un entorno (falta la migración) o la base responde con error, la tarjeta no sale: el Dashboard no se rompe.
// Proyectos y Visitas no tienen tipos generados (tablas nuevas): se leen sin tipos.
// ---------------------------------------------------------------------------
const sb = supabase as unknown as SupabaseClient;
const CLAVE = ["dashboard", "resumen"] as const;
/** Las cifras se refrescan solas cada 5 minutos con el Dashboard abierto (la tablet del taller). */
const REFRESCO_MS = 5 * 60 * 1000;

export type Tarjeta = "visitas" | "presupuestos" | "proyectos" | "facturas";

/** Módulo y permiso («Ver») de cada tarjeta. */
const PERMISO: Record<Tarjeta, string> = {
  visitas: "visitas",
  presupuestos: "presupuestos",
  proyectos: "proyectos",
  facturas: "facturas",
};

function useTarjetasVisibles(): { visibles: Record<Tarjeta, boolean>; cargando: boolean } {
  const { permissions, loading } = useUserRole();
  const { isSuperAdmin, loading: superLoading } = useSuperAdmin();
  const { isEnabled, loading: togglesLoading } = useAdminFeatureToggles();
  const cargando = loading || superLoading || togglesLoading;
  const ve = (t: Tarjeta) => {
    if (cargando) return false;
    // Gasto en facturas: solo el super admin (Facturas es del Super Admin desde el 09/12/2026).
    if (t === "facturas") return isSuperAdmin;
    const modulo = moduloPorClave(t);
    if (modulo && !moduloActivo(modulo, isEnabled)) return false;
    return isSuperAdmin || permissions.some((p) => p.section_key === PERMISO[t] && p.can_view);
  };
  return {
    visibles: { visitas: ve("visitas"), presupuestos: ve("presupuestos"), proyectos: ve("proyectos"), facturas: ve("facturas") },
    cargando,
  };
}

const ahoraHm = (d = new Date()) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

export function useResumenDashboard() {
  const { visibles, cargando } = useTarjetasVisibles();
  const hoy = hoyIso();
  const comun = { retry: false, refetchInterval: REFRESCO_MS, staleTime: 60_000 } as const;

  const visitas = useQuery({
    ...comun,
    queryKey: [...CLAVE, "visitas", hoy],
    enabled: visibles.visitas,
    queryFn: async () => {
      const { data, error } = await sb
        .from("visitas_tecnicas")
        .select("id, fecha, hora_inicio, hora_fin, cliente_nombre, poblacion, tipo_nombre")
        .eq("estado", "reservada")
        .gte("fecha", hoy)
        .lte("fecha", sumarDias(hoy, 6))
        .order("fecha")
        .order("hora_inicio");
      if (error) throw error;
      return resumenVisitas((data ?? []) as VisitaResumen[], hoy, ahoraHm());
    },
  });

  const presupuestos = useQuery({
    ...comun,
    queryKey: [...CLAVE, "presupuestos", hoy],
    enabled: visibles.presupuestos,
    queryFn: async () => {
      const { data, error } = await sb.from("presupuestos").select("estado, fecha, validez_dias").in("estado", ["solicitud", "enviado"]).limit(5000);
      if (error) throw error;
      return resumenPresupuestos((data ?? []) as PresupuestoResumen[], hoy);
    },
  });

  const proyectos = useQuery({
    ...comun,
    queryKey: [...CLAVE, "proyectos"],
    enabled: visibles.proyectos,
    queryFn: async () => {
      const { data, error } = await sb.from("proyectos").select("id, estado, visita_cobrada, visita_iva_pct");
      if (error) throw error;
      const lista = ((data ?? []) as ProyectoResumen[]).map((p) => ({
        ...p,
        visita_cobrada: Number(p.visita_cobrada ?? 0),
        visita_iva_pct: Number(p.visita_iva_pct ?? 21) as ProyectoResumen["visita_iva_pct"],
      }));
      const ids = lista.filter((p) => ESTADOS_CON_IMPORTE.includes(p.estado)).map((p) => p.id);
      let lineas: LineaResumen[] = [];
      if (ids.length) {
        const r = await sb.from("proyecto_lineas").select("proyecto_id, tipo, cantidad, coste_unitario, precio_unitario, descuento_pct, iva_pct, pendiente").in("proyecto_id", ids);
        if (r.error) throw r.error;
        // numeric de Postgres puede llegar como texto: a número.
        lineas = ((r.data ?? []) as LineaResumen[]).map((l) => ({
          ...l,
          cantidad: Number(l.cantidad),
          coste_unitario: Number(l.coste_unitario),
          precio_unitario: Number(l.precio_unitario),
          descuento_pct: Number(l.descuento_pct),
          iva_pct: Number(l.iva_pct) as LineaResumen["iva_pct"],
        }));
      }
      return resumenProyectos(lista, lineas);
    },
  });

  const facturas = useQuery({
    ...comun,
    queryKey: [...CLAVE, "facturas", hoy.slice(0, 7)],
    enabled: visibles.facturas,
    queryFn: async () => {
      const { desde, hasta } = rangoGasto(hoy);
      const { data, error } = await sb.from("facturas").select("fecha, total").gte("fecha", desde).lte("fecha", hasta).limit(10000);
      if (error) throw error;
      return resumenGasto((data ?? []) as FacturaResumen[], hoy);
    },
  });

  return { hoy, cargando, visibles, visitas, presupuestos, proyectos, facturas };
}
