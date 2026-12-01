import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { CLAVE_PROYECTOS, mensajeError } from "@/hooks/useProyectos";
import type { PresupuestoLista } from "@/hooks/usePresupuestos";
import type { Cliente } from "@/lib/proyectos/tipos";
import { clienteNuevoDeLaSolicitud, proyectoDeLaSolicitud } from "@/lib/web/solicitudAProyecto";

// ---------------------------------------------------------------------------
// Web › Presupuestos: qué solicitudes de la web ya son proyecto (proyectos.presupuesto_id, migración
// 20261201300000_proyectos_presupuesto_web) y «Pasar a proyecto». Lee y escribe con la RLS de Proyectos: sin «Ver»
// en Proyectos no se sabe cuáles están pasadas, y sin «Editar» no se puede pasar ninguna.
// ---------------------------------------------------------------------------
const sb = supabase as unknown as SupabaseClient;

export const claveProyectosDeSolicitudes = [...CLAVE_PROYECTOS, "de-solicitudes"] as const;

export interface ProyectoDeSolicitud {
  id: string;
  numero: string;
  presupuesto_id: string;
}

/** Proyecto de cada solicitud ya pasada, por id de la solicitud. Sin permiso o sin la migración, ninguno. */
export function useProyectosDeSolicitudes({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: claveProyectosDeSolicitudes,
    enabled,
    retry: false,
    queryFn: async (): Promise<Record<string, ProyectoDeSolicitud>> => {
      const { data, error } = await sb.from("proyectos").select("id, numero, presupuesto_id").not("presupuesto_id", "is", null);
      if (error) return {};
      return Object.fromEntries(((data ?? []) as ProyectoDeSolicitud[]).map((p) => [p.presupuesto_id, p]));
    },
  });
}

/** Crea (si hace falta) el cliente y el proyecto de una solicitud de la web. Devuelve el proyecto. */
export function usePasarAProyecto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ solicitud, cliente, nombre }: { solicitud: PresupuestoLista; cliente: Cliente | null; nombre: string }) => {
      let clienteId = cliente?.id;
      if (!clienteId) {
        const r = await sb.from("clientes").insert(clienteNuevoDeLaSolicitud(solicitud)).select("id").single();
        if (r.error) throw new Error(mensajeError(r.error));
        clienteId = (r.data as { id: string }).id;
      }
      const r = await sb
        .from("proyectos")
        .insert({ ...proyectoDeLaSolicitud(solicitud, nombre), cliente_id: clienteId })
        .select("id, numero, presupuesto_id")
        .single();
      if (r.error) {
        if (/presupuesto_id/.test(r.error.message ?? "") && /duplicate|unique/i.test(r.error.message ?? "")) {
          throw new Error("Esta solicitud ya está pasada a un proyecto.");
        }
        if (/presupuesto_id/.test(r.error.message ?? "")) {
          throw new Error("Falta aplicar en la base de datos la migración 20261201300000_proyectos_presupuesto_web.");
        }
        throw new Error(mensajeError(r.error));
      }
      return r.data as ProyectoDeSolicitud;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: CLAVE_PROYECTOS }),
  });
}
