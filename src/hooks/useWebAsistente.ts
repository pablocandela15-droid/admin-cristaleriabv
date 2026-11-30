// Web › Asistente: ajustes del chat de la web con IA (tabla web_asistente, una fila), sus cifras
// (web_asistente_resumen) y el botón «Probar» (Edge Function web-chat con prueba: true). Todo con el permiso
// de «Web · Contenido»: «Ver» consulta; «Editar» cambia y prueba (la base y la función lo exigen).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { leerResumen, type AjustesAsistente, type ResumenAsistente } from "@/lib/web/asistente";
import { mensajeErrorWeb } from "@/lib/web/fotos";

export const CLAVE_WEB_ASISTENTE = ["web-asistente"] as const;
export const CLAVE_WEB_ASISTENTE_RESUMEN = ["web-asistente", "resumen"] as const;

export const useAjustesAsistente = () =>
  useQuery({
    queryKey: CLAVE_WEB_ASISTENTE,
    retry: false,
    queryFn: async (): Promise<AjustesAsistente | null> => {
      const { data, error } = await supabase
        .from("web_asistente")
        .select("activo, modelo, instrucciones, mensaje_limite, max_mensajes_dia, max_mensajes_ip_hora, gasto_max_mes_usd")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return data ? { ...data, gasto_max_mes_usd: Number(data.gasto_max_mes_usd) } : null;
    },
  });

export const useResumenAsistente = () =>
  useQuery({
    queryKey: CLAVE_WEB_ASISTENTE_RESUMEN,
    retry: false,
    refetchInterval: 60_000,
    queryFn: async (): Promise<ResumenAsistente> => {
      const { data, error } = await supabase.rpc("web_asistente_resumen");
      if (error) throw error;
      return leerResumen(data);
    },
  });

export function useGuardarAsistente() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: AjustesAsistente) => {
      const { error } = await supabase
        .from("web_asistente")
        .update({
          activo: a.activo,
          modelo: a.modelo.trim(),
          instrucciones: a.instrucciones,
          mensaje_limite: a.mensaje_limite,
          max_mensajes_dia: a.max_mensajes_dia,
          max_mensajes_ip_hora: a.max_mensajes_ip_hora,
          gasto_max_mes_usd: a.gasto_max_mes_usd,
        })
        .eq("id", 1);
      if (error) throw error;
    },
    onSuccess: (_r, a) => {
      qc.invalidateQueries({ queryKey: CLAVE_WEB_ASISTENTE });
      toast.success(a.activo ? "Asistente guardado y encendido" : "Asistente guardado", {
        description: a.activo ? "La web lo usa desde ya (como mucho, en un minuto)." : "Apagado: la web responde con las preguntas frecuentes.",
      });
    },
    onError: (e) => toast.error("No se ha guardado", { description: mensajeErrorWeb(e, "Web · Contenido") }),
  });
}

export interface RespuestaPrueba {
  reply: string;
  modelo: string;
  tokens: number;
  latencia_ms?: number;
}

/** Mensaje de error de la función (su { error }) o uno genérico. */
async function mensajeDeFuncion(error: unknown): Promise<string> {
  const ctx = (error as { context?: unknown } | null)?.context;
  if (ctx instanceof Response) {
    try {
      const cuerpo = (await ctx.clone().json()) as { error?: unknown };
      if (typeof cuerpo?.error === "string" && cuerpo.error) return cuerpo.error;
    } catch {
      /* sin JSON */
    }
    if (ctx.status === 404) return "La función del asistente (web-chat) aún no está publicada en Supabase.";
  }
  return "No se ha podido probar el asistente. Prueba otra vez en un momento.";
}

export function useProbarAsistente() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { pregunta: string; modelo: string; instrucciones: string; mensaje_limite: string }): Promise<RespuestaPrueba> => {
      const { data, error } = await supabase.functions.invoke<RespuestaPrueba>("web-chat", {
        body: { prueba: true, messages: [{ role: "user", content: p.pregunta }], modelo: p.modelo, instrucciones: p.instrucciones, mensaje_limite: p.mensaje_limite },
      });
      if (error) throw new Error(await mensajeDeFuncion(error));
      if (!data?.reply) throw new Error("El asistente no ha devuelto respuesta.");
      return data;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: CLAVE_WEB_ASISTENTE_RESUMEN }),
  });
}
