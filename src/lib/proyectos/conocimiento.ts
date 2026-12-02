import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { leerCatalogo, paraImportar } from "./catalogosTexto";

/** Chat › Conocimiento: los catálogos y tarifas que conoce el chat, agrupados por proveedor. */
export type CatalogoResumen = {
  catalogo_id: string; proveedor: string; titulo: string; url: string | null; uso_interno: boolean; paginas: number; actualizado: string | null;
};
export type ProveedorConocimiento = { proveedor: string; catalogos: CatalogoResumen[]; paginas: number };

const sb = supabase as unknown as SupabaseClient;

export async function listarCatalogos(): Promise<CatalogoResumen[]> {
  const { data, error } = await sb.rpc("chat_catalogos_resumen");
  if (error) throw error;
  return (data ?? []) as CatalogoResumen[];
}

export function agruparPorProveedor(catalogos: CatalogoResumen[]): ProveedorConocimiento[] {
  const grupos = new Map<string, CatalogoResumen[]>();
  for (const c of catalogos) grupos.set(c.proveedor, [...(grupos.get(c.proveedor) ?? []), c]);
  return [...grupos.entries()]
    .map(([proveedor, cs]) => ({ proveedor, catalogos: cs.sort((a, b) => a.titulo.localeCompare(b.titulo, "es")), paginas: cs.reduce((s, c) => s + c.paginas, 0) }))
    .sort((a, b) => a.proveedor.localeCompare(b.proveedor, "es"));
}

/** Importa un .md de catálogo: devuelve título y páginas guardadas. */
export async function importarTexto(texto: string): Promise<{ titulo: string; paginas: number }> {
  const filas = leerCatalogo(texto);
  if (!filas.length) throw new Error("El texto no tiene páginas con contenido.");
  const { data, error } = await sb.rpc("chat_catalogos_importar", { p_catalogo: paraImportar(filas) });
  if (error) throw error;
  return { titulo: filas[0].titulo, paginas: Number(data) || 0 };
}

export async function quitarCatalogo(catalogoId: string): Promise<void> {
  const { error } = await sb.rpc("chat_catalogos_quitar", { p_catalogo_id: catalogoId });
  if (error) throw error;
}
