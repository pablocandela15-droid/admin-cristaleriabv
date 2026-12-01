// Fotos de páginas de catálogo para el chat de Proyectos.
// La página se pinta en el navegador (pdf.js, PDF a través de la función catalogo-pdf) y se guarda 1 hora en el
// cubo privado «chat-fotos» (migración 20261201310000): si alguien vuelve a pedirla en esa hora, sale al momento.
// Al guardar una foto se borran las caducadas (más de 1 hora).
import { supabase } from "@/integrations/supabase/client";

export const CUBO_FOTOS = "chat-fotos";
export const CADUCIDAD_MS = 60 * 60 * 1000;

/** Huella corta de las palabras resaltadas (la misma página con otro resaltado es otra foto). */
export function huella(palabras: string[]): string {
  const t = palabras.map((p) => p.toLowerCase()).sort().join(" ");
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export const nombreFoto = (catalogoId: string, pagina: number, marcar: string[]) => `${catalogoId}--p${pagina}--${huella(marcar)}.png`;

export const caducada = (creada: string | null | undefined, ahora = Date.now()) => !creada || ahora - new Date(creada).getTime() > CADUCIDAD_MS;

/** URL firmada de la foto si está guardada y no ha caducado. */
async function deLaCache(nombre: string): Promise<string | null> {
  const { data } = await supabase.storage.from(CUBO_FOTOS).list("", { search: nombre, limit: 5 });
  const f = data?.find((x) => x.name === nombre);
  if (!f || caducada(f.created_at)) return null;
  const { data: firmada } = await supabase.storage.from(CUBO_FOTOS).createSignedUrl(nombre, 3600);
  return firmada?.signedUrl ?? null;
}

/** Borra las fotos de más de 1 hora (lo que falle se queda para la próxima). */
async function borrarCaducadas(): Promise<void> {
  const { data } = await supabase.storage.from(CUBO_FOTOS).list("", { limit: 100, sortBy: { column: "created_at", order: "asc" } });
  const viejas = (data ?? []).filter((f) => caducada(f.created_at)).map((f) => f.name);
  if (viejas.length) await supabase.storage.from(CUBO_FOTOS).remove(viejas);
}

/** Foto de la página (URL para <img>): de la caché o pintada ahora y guardada. */
export async function fotoPagina(f: { catalogo_id: string; pagina: number; marcar: string[] }): Promise<string> {
  const nombre = nombreFoto(f.catalogo_id, f.pagina, f.marcar);
  const guardada = await deLaCache(nombre).catch(() => null);
  if (guardada) return guardada;

  const { data: sesion } = await supabase.auth.getSession();
  const token = sesion.session?.access_token;
  if (!token) throw new Error("La sesión ha caducado: vuelve a entrar.");
  const base = import.meta.env.VITE_SUPABASE_URL;
  const clave = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
  const { pintarHojaRemota } = await import("@/lib/pintarPdf");
  const png = await pintarHojaRemota(`${base}/functions/v1/catalogo-pdf?catalogo=${encodeURIComponent(f.catalogo_id)}`, f.pagina, {
    cabeceras: { Authorization: `Bearer ${token}`, apikey: clave },
    marcar: f.marcar,
  });
  const { error } = await supabase.storage.from(CUBO_FOTOS).upload(nombre, png, { contentType: "image/png", upsert: true });
  if (!error) {
    void borrarCaducadas().catch(() => {});
    const { data: firmada } = await supabase.storage.from(CUBO_FOTOS).createSignedUrl(nombre, 3600);
    if (firmada?.signedUrl) return firmada.signedUrl;
  }
  return URL.createObjectURL(png); // sin caché, pero se ve igual
}
