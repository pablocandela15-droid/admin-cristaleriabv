import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

/**
 * Historial del chat de Proyectos (tabla chat_conversaciones). Cada usuario solo ve y toca las suyas:
 * lo garantiza la RLS, aquí no se filtra por usuario.
 */
export type ResumenConversacion = { id: string; titulo: string; actualizado_en: string };

const sb = supabase as unknown as SupabaseClient;
const TABLA = "chat_conversaciones";
const MAX_LISTA = 50;

/** Título a partir de la primera pregunta: una línea, hasta 80 caracteres. */
export function tituloConversacion(pregunta: string): string {
  const linea = pregunta.replace(/\s+/g, " ").trim();
  if (!linea) return "Conversación";
  return linea.length > 80 ? `${linea.slice(0, 79).trimEnd()}…` : linea;
}

export async function listarConversaciones(): Promise<ResumenConversacion[]> {
  const { data, error } = await sb.from(TABLA).select("id, titulo, actualizado_en").order("actualizado_en", { ascending: false }).limit(MAX_LISTA);
  if (error) throw error;
  return (data ?? []) as ResumenConversacion[];
}

export async function cargarConversacion<M>(id: string): Promise<M[]> {
  const { data, error } = await sb.from(TABLA).select("mensajes").eq("id", id).maybeSingle();
  if (error) throw error;
  return ((data as { mensajes?: M[] } | null)?.mensajes ?? []) as M[];
}

/** Crea la conversación (si no hay id) o reescribe sus mensajes. Devuelve el id. */
export async function guardarConversacion<M>(id: string | null, mensajes: M[], titulo: string): Promise<string> {
  if (id) {
    const { error } = await sb.from(TABLA).update({ mensajes }).eq("id", id);
    if (error) throw error;
    return id;
  }
  const { data, error } = await sb.from(TABLA).insert({ titulo, mensajes }).select("id").single();
  if (error) throw error;
  return (data as { id: string }).id;
}

export async function borrarConversacion(id: string): Promise<void> {
  const { error } = await sb.from(TABLA).delete().eq("id", id);
  if (error) throw error;
}
