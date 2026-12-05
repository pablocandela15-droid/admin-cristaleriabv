// ============================================================================
//  Web › Simulador: «Así quedará tu baño» (sin React)
// ----------------------------------------------------------------------------
//  Ajustes de la tabla web_simulador (una fila), las cifras de la pestaña y la
//  foto que se manda a la Edge Function web-simulador (reducida en el
//  navegador). La web (cristaleriabv) tiene su propia copia de la reducción.
// ============================================================================

import { formatoDolares } from "@/lib/web/asistente";

export type CalidadSimulador = "medium" | "high" | "xhigh" | "max";

export const CALIDADES_SIMULADOR: { id: CalidadSimulador; nombre: string; nota: string }[] = [
  { id: "medium", nombre: "Media", nota: "La más rápida y barata. Bien para probar, menos detalle en reflejos y perfiles." },
  { id: "high", nombre: "Alta (recomendada)", nota: "Fotorrealista: buen detalle de vidrio, perfiles y sombras a un coste razonable." },
  { id: "xhigh", nombre: "Muy alta", nota: "Más detalle fino. Tarda y cuesta bastante más que «Alta»." },
  { id: "max", nombre: "Máxima", nota: "El máximo que da el modelo. La más lenta y cara: solo si «Muy alta» se queda corta." },
];

export const MODELOS_IMAGEN: { id: string; nombre: string; nota: string }[] = [
  { id: "gpt-image-2.6-sunburst", nombre: "GPT-Image 2.6 Sunburst", nota: "Recomendado: el modelo de OpenAI para ediciones precisas y con detalle." },
  { id: "gpt-image-2.6-flare", nombre: "GPT-Image 2.6 Flare", nota: "Más rápido, algo menos preciso en ediciones." },
  { id: "gpt-image-2.5-sunburst", nombre: "GPT-Image 2.5 Sunburst", nota: "La versión anterior de Sunburst." },
];

export interface AjustesSimulador {
  activo: boolean;
  modelo: string;
  calidad: CalidadSimulador;
  catalogos: string[];
  max_imagenes_dia: number;
  max_imagenes_ip_dia: number;
  gasto_max_mes_usd: number;
}

export interface ResumenSimulador {
  hoy_ok: number;
  hoy_error: number;
  hoy_rechazadas: number;
  hoy_limitadas: number;
  mes_ok: number;
  mes_error: number;
  mes_rechazadas: number;
  mes_limitadas: number;
  mes_pruebas: number;
  gasto_mes_usd: number;
}

export const LIMITES_SIMULADOR = {
  dia: { min: 1, max: 2000 },
  ipDia: { min: 1, max: 50 },
  gasto: { min: 1, max: 2000 },
} as const;

export function errorAjustesSimulador(a: AjustesSimulador): string | null {
  const entre = (v: number, l: { min: number; max: number }) => Number.isFinite(v) && v >= l.min && v <= l.max;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{2,119}$/.test(a.modelo.trim())) return "El modelo no es válido.";
  if (!CALIDADES_SIMULADOR.some((c) => c.id === a.calidad)) return "Elige una calidad.";
  if (!Number.isInteger(a.max_imagenes_dia) || !entre(a.max_imagenes_dia, LIMITES_SIMULADOR.dia)) return `Imágenes al día: de ${LIMITES_SIMULADOR.dia.min} a ${LIMITES_SIMULADOR.dia.max}.`;
  if (!Number.isInteger(a.max_imagenes_ip_dia) || !entre(a.max_imagenes_ip_dia, LIMITES_SIMULADOR.ipDia)) return `Por visitante y día: de ${LIMITES_SIMULADOR.ipDia.min} a ${LIMITES_SIMULADOR.ipDia.max}.`;
  if (!entre(a.gasto_max_mes_usd, LIMITES_SIMULADOR.gasto)) return `Gasto máximo al mes: de ${LIMITES_SIMULADOR.gasto.min} a ${LIMITES_SIMULADOR.gasto.max} $.`;
  return null;
}

export function mismosAjustesSimulador(a: AjustesSimulador, b: AjustesSimulador): boolean {
  return a.activo === b.activo && a.modelo.trim() === b.modelo.trim() && a.calidad === b.calidad
    && a.max_imagenes_dia === b.max_imagenes_dia && a.max_imagenes_ip_dia === b.max_imagenes_ip_dia
    && a.gasto_max_mes_usd === b.gasto_max_mes_usd
    && [...a.catalogos].sort().join(",") === [...b.catalogos].sort().join(",");
}

export function leerResumenSimulador(v: unknown): ResumenSimulador {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const n = (k: string) => (Number.isFinite(Number(o[k])) ? Number(o[k]) : 0);
  return {
    hoy_ok: n("hoy_ok"), hoy_error: n("hoy_error"), hoy_rechazadas: n("hoy_rechazadas"), hoy_limitadas: n("hoy_limitadas"),
    mes_ok: n("mes_ok"), mes_error: n("mes_error"), mes_rechazadas: n("mes_rechazadas"), mes_limitadas: n("mes_limitadas"),
    mes_pruebas: n("mes_pruebas"), gasto_mes_usd: n("gasto_mes_usd"),
  };
}

/** Coste medio por imagen del mes (las hechas, las de prueba y las fallidas cuentan), o null si aún no hay. */
export function costeMedioImagen(r: ResumenSimulador): string | null {
  const n = r.mes_ok + r.mes_pruebas + r.mes_error;
  return n > 0 && r.gasto_mes_usd > 0 ? formatoDolares(r.gasto_mes_usd / n) : null;
}

/** Lado mayor de la foto que se manda (más no mejora el resultado y tarda más en subir). */
export const LADO_MAXIMO_FOTO = 2048;

/** Tamaño reducido conservando la proporción. */
export function tamanoReducido(ancho: number, alto: number, max = LADO_MAXIMO_FOTO): { ancho: number; alto: number } {
  const k = Math.min(1, max / Math.max(ancho, alto));
  return { ancho: Math.round(ancho * k), alto: Math.round(alto * k) };
}

/** ¿Es HEIC/HEIF (fotos del iPhone)? Por tipo o, si el navegador no lo da, por la extensión. */
export const esHeic = (f: Pick<File, "type" | "name">) => /^image\/hei[cf](-sequence)?$/i.test(f.type) || /\.hei[cf]$/i.test(f.name);

/**
 * Abre la foto girada según su EXIF. Safari lee HEIC; Chrome, Edge y Firefox no, así que una HEIC que el navegador no
 * sabe abrir se convierte a JPEG en el propio navegador (heic-to, que solo se descarga en ese caso).
 */
async function abrirFoto(fichero: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(fichero, { imageOrientation: "from-image" });
  } catch (e) {
    if (!esHeic(fichero)) throw e;
  }
  const { heicTo } = await import("heic-to");
  const jpeg = await heicTo({ blob: fichero, type: "image/jpeg", quality: 0.92 });
  return createImageBitmap(jpeg, { imageOrientation: "from-image" });
}

/** Reduce la foto en el navegador (y la gira según su EXIF) y la devuelve en JPEG como data URL. */
export async function prepararFoto(fichero: File): Promise<{ dataUrl: string; ancho: number; alto: number }> {
  if (!esHeic(fichero) && !/^image\/(jpeg|png|webp|heic|heif)$/i.test(fichero.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(fichero.name)) {
    throw new Error("La foto tiene que ser una imagen (JPG, PNG, WebP o HEIC).");
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await abrirFoto(fichero);
  } catch {
    throw new Error("No se ha podido abrir la foto. Prueba con otra (JPG, PNG o HEIC).");
  }
  const t = tamanoReducido(bitmap.width, bitmap.height);
  if (Math.min(t.ancho, t.alto) < 256) throw new Error("La foto es demasiado pequeña.");
  const lienzo = document.createElement("canvas");
  lienzo.width = t.ancho;
  lienzo.height = t.alto;
  lienzo.getContext("2d")!.drawImage(bitmap, 0, 0, t.ancho, t.alto);
  bitmap.close?.();
  return { dataUrl: lienzo.toDataURL("image/jpeg", 0.9), ...t };
}

/** Modelo de mampara del catálogo tal como lo devuelve web-simulador (accion: catalogo). */
export interface ModeloMampara {
  id: string;
  nombre: string;
  coleccion: string;
  proveedor: string;
  apertura: string;
  configuracion: string;
  ubicacion: string;
  perfileria: string;
  guia_inferior: boolean | null;
  hojas: string;
  a_medida: boolean;
  acabados: string[];
  vidrios: string[];
  fotos: { id: string; url: string; color: string; vidrio: string; ancho: number | null; alto: number | null }[];
}

export const NOMBRE_ACABADO: Record<string, string> = { plata: "Plata", cromo: "Cromo brillo", negro: "Negro mate", blanco: "Blanco", oro: "Oro", terracota: "Terracota" };
export const NOMBRE_VIDRIO: Record<string, string> = {
  transparente: "Transparente", satinado: "Mate (satinado)", acido: "Mate al ácido", acrilico: "Acrílico", imagik: "Imagik (decorado)", wavy: "Wavy (ondulado)", gris: "Gris",
};
