// Web › Simulador: ajustes del simulador «Así quedará tu baño» (tabla web_simulador, una fila), sus cifras
// (web_simulador_resumen), el catálogo de mamparas y el botón «Probar» (Edge Function web-simulador con prueba: true).
// Todo con el permiso de «Web · Contenido»: «Ver» consulta; «Editar» cambia y prueba (la base y la función lo exigen).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { mensajeErrorWeb } from "@/lib/web/fotos";
import { leerResumenSimulador, type AjustesSimulador, type CalidadSimulador, type ModeloMampara, type ResumenSimulador } from "@/lib/web/simulador";

export const CLAVE_WEB_SIMULADOR = ["web-simulador"] as const;
export const CLAVE_WEB_SIMULADOR_RESUMEN = ["web-simulador", "resumen"] as const;
export const CLAVE_WEB_SIMULADOR_CATALOGO = ["web-simulador", "catalogo"] as const;

export const useAjustesSimulador = () =>
  useQuery({
    queryKey: CLAVE_WEB_SIMULADOR,
    retry: false,
    queryFn: async (): Promise<AjustesSimulador | null> => {
      const { data, error } = await supabase
        .from("web_simulador")
        .select("activo, modelo, calidad, catalogos, max_imagenes_dia, max_imagenes_ip_dia, gasto_max_mes_usd")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        ...data,
        calidad: (["medium", "high", "xhigh", "max"].includes(data.calidad) ? data.calidad : "high") as CalidadSimulador,
        catalogos: Array.isArray(data.catalogos) ? data.catalogos : [],
        gasto_max_mes_usd: Number(data.gasto_max_mes_usd),
      };
    },
  });

export const useResumenSimulador = () =>
  useQuery({
    queryKey: CLAVE_WEB_SIMULADOR_RESUMEN,
    retry: false,
    refetchInterval: 60_000,
    queryFn: async (): Promise<ResumenSimulador> => {
      const { data, error } = await supabase.rpc("web_simulador_resumen");
      if (error) throw error;
      return leerResumenSimulador(data);
    },
  });

/** Mamparas para «Probar» (todas las de los catálogos con fotos, aunque esté apagado). */
export const useCatalogoSimulador = () =>
  useQuery({
    queryKey: CLAVE_WEB_SIMULADOR_CATALOGO,
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<ModeloMampara[]> => {
      const { data, error } = await supabase.functions.invoke<{ modelos?: ModeloMampara[] }>("web-simulador", { body: { accion: "catalogo", prueba: true } });
      if (error) throw new Error(await mensajeDeFuncion(error, "No se ha podido cargar el catálogo de mamparas."));
      return data?.modelos ?? [];
    },
  });

export function useGuardarSimulador() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: AjustesSimulador) => {
      const { error } = await supabase
        .from("web_simulador")
        .update({
          activo: a.activo, modelo: a.modelo.trim(), calidad: a.calidad, catalogos: a.catalogos,
          max_imagenes_dia: a.max_imagenes_dia, max_imagenes_ip_dia: a.max_imagenes_ip_dia, gasto_max_mes_usd: a.gasto_max_mes_usd,
        })
        .eq("id", 1);
      if (error) throw error;
    },
    onSuccess: (_r, a) => {
      qc.invalidateQueries({ queryKey: CLAVE_WEB_SIMULADOR });
      toast.success(a.activo ? "Simulador guardado y encendido" : "Simulador guardado", {
        description: a.activo ? "La web lo ofrece desde ya (como mucho, en un minuto)." : "Apagado: la web no lo ofrece.",
      });
    },
    onError: (e) => toast.error("No se ha guardado", { description: mensajeErrorWeb(e, "Web · Contenido") }),
  });
}

export interface RespuestaSimulador {
  imagen: string;
  modelo: string;
  acabado: string;
  vidrio: string;
  aviso?: string;
  prompt?: string;
  escena?: Record<string, unknown> | null;
  segundos?: number;
}

/** Mensaje de error de la función (su { error }) o el que se pase. */
async function mensajeDeFuncion(error: unknown, porDefecto: string): Promise<string> {
  const ctx = (error as { context?: unknown } | null)?.context;
  if (ctx instanceof Response) {
    try {
      const cuerpo = (await ctx.clone().json()) as { error?: unknown };
      if (typeof cuerpo?.error === "string" && cuerpo.error) return cuerpo.error;
    } catch {
      /* sin JSON */
    }
    if (ctx.status === 404) return "La función del simulador (web-simulador) aún no está publicada en Supabase.";
  }
  return porDefecto;
}

export function useProbarSimulador() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: {
      foto: string; ancho: number; alto: number; foto_id: string; acabado: string; vidrio: string; nota: string; modelo: string; calidad: CalidadSimulador;
    }): Promise<RespuestaSimulador> => {
      const { data, error } = await supabase.functions.invoke<RespuestaSimulador>("web-simulador", {
        body: { accion: "generar", prueba: true, ...p },
      });
      if (error) throw new Error(await mensajeDeFuncion(error, "No se ha podido hacer la imagen. Prueba otra vez en un momento."));
      if (!data?.imagen) throw new Error("El simulador no ha devuelto imagen.");
      return data;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: CLAVE_WEB_SIMULADOR_RESUMEN }),
  });
}
