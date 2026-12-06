// ============================================================================
//  Archivos que se suben al chat de Proyectos (06/12/2026)
// ----------------------------------------------------------------------------
//  El archivo NO se sube a ningún sitio: se lee en el navegador y a la IA le
//  llega su TEXTO, que se guarda con la conversación (así sigue ahí al volver
//  a abrirla desde el historial).
//
//    PDF con texto          → pdf.js, hoja a hoja (`=== Página N ===`)
//    PDF escaneado y fotos  → cada hoja se pinta en JPEG y la lee la IA
//                             (función proyectos-chat, acción «leer_imagen»)
//    Excel (.xlsx)          → todas las hojas, fila a fila (leerOffice.ts)
//    Word (.docx)           → párrafos y tablas (leerOffice.ts)
//    CSV, TXT y similares   → tal cual
//
//  Topes: 25 MB por archivo, 200.000 letras de texto por archivo (lo que pase
//  se recorta y se avisa) y 12 hojas escaneadas por PDF.
// ============================================================================
import { supabase } from "@/integrations/supabase/client";

export type TipoAdjunto = "pdf" | "excel" | "word" | "texto" | "imagen";

/** Un archivo ya leído, tal como se guarda en el mensaje. */
export interface AdjuntoChat {
  id: string;
  nombre: string;
  tipo: TipoAdjunto;
  /** Bytes del archivo original. */
  tamano: number;
  /** Texto que se ha sacado de él (lo que ve la IA). */
  texto: string;
  /** Hojas del PDF. */
  paginas?: number;
  /** Hojas del Excel con datos. */
  hojas?: string[];
  /** El archivo era más largo de lo que se lee. */
  recortado?: boolean;
  /** Alguna hoja la ha leído la IA (escaneado o foto): puede traer erratas. */
  conIA?: boolean;
  /** Avisos para enseñar junto al archivo («faltan las hojas 13 a 20»). */
  avisos?: string[];
}

/** Un archivo en la caja de escribir: leyéndose, ya leído o con un error que contar. */
export interface AdjuntoPendiente {
  id: string;
  nombre: string;
  tamano: number;
  tipo: TipoAdjunto | null;
  estado: "leyendo" | "listo" | "error";
  /** «Leyendo la página 3 de 12…». */
  avance?: string;
  error?: string;
  adjunto?: AdjuntoChat;
}

export const MAX_BYTES_ARCHIVO = 25 * 1024 * 1024;
export const MAX_LETRAS_ARCHIVO = 200_000;
export const MAX_HOJAS_ESCANEADAS = 12;
/** Adjuntos por mensaje y texto de archivos por conversación (lo mismo que admite la función). */
export const MAX_ADJUNTOS_MENSAJE = 4;
export const MAX_LETRAS_CONVERSACION = 600_000;

/** Lo que admite el selector de archivos. */
export const ACEPTA = ".pdf,.xlsx,.xlsm,.docx,.csv,.tsv,.txt,.md,.json,.xml,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/jpeg,image/png,image/webp,text/plain,text/csv";

export class ErrorArchivo extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorArchivo";
  }
}

const extension = (nombre: string) => /\.([a-z0-9]{1,8})$/i.exec(nombre)?.[1]?.toLowerCase() ?? "";

/** Tipo de archivo por su extensión o su tipo MIME. Lanza `ErrorArchivo` con el porqué si no se puede leer. */
export function tipoDeArchivo(f: Pick<File, "name" | "type">): TipoAdjunto {
  const ext = extension(f.name);
  const mime = (f.type || "").toLowerCase();
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (ext === "xlsx" || ext === "xlsm" || mime.includes("spreadsheetml")) return "excel";
  if (ext === "docx" || mime.includes("wordprocessingml")) return "word";
  if (["jpg", "jpeg", "png", "webp", "heic", "heif"].includes(ext) || /^image\/(jpeg|png|webp|hei[cf])/.test(mime)) return "imagen";
  if (["csv", "tsv", "txt", "md", "json", "xml", "log"].includes(ext) || mime.startsWith("text/")) return "texto";
  if (ext === "xls" || mime === "application/vnd.ms-excel") throw new ErrorArchivo("Ese Excel es del formato antiguo (.xls). Ábrelo y guárdalo como «Libro de Excel (.xlsx)» o como PDF, y súbelo otra vez.");
  if (ext === "doc" || mime === "application/msword") throw new ErrorArchivo("Ese Word es del formato antiguo (.doc). Guárdalo como .docx o como PDF y súbelo otra vez.");
  if (ext === "ods" || ext === "odt" || ext === "numbers" || ext === "pages") throw new ErrorArchivo("Ese formato no se puede leer aquí. Expórtalo a PDF o a Excel (.xlsx) y súbelo otra vez.");
  throw new ErrorArchivo("Ese tipo de archivo no se puede leer. Vale PDF, Excel (.xlsx), Word (.docx), CSV, texto y fotos (JPG, PNG).");
}

/** «1,2 MB», «340 KB». */
export function tamanoLegible(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toLocaleString("es-ES", { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("es-ES")} KB`;
}

/** Resumen corto de lo leído, para la ficha del archivo: «PDF · 3 páginas», «Excel · 2 hojas». */
export function resumenAdjunto(a: Pick<AdjuntoChat, "tipo" | "paginas" | "hojas" | "conIA">): string {
  const nombre = { pdf: "PDF", excel: "Excel", word: "Word", texto: "Texto", imagen: "Foto" }[a.tipo];
  if (a.tipo === "pdf" && a.paginas) return `${nombre} · ${a.paginas} ${a.paginas === 1 ? "página" : "páginas"}${a.conIA ? " · leído con IA" : ""}`;
  if (a.tipo === "excel" && a.hojas?.length) return `${nombre} · ${a.hojas.length} ${a.hojas.length === 1 ? "hoja" : "hojas"}`;
  if (a.tipo === "imagen") return `${nombre} · leída con IA`;
  return nombre;
}

/** Texto de debajo del nombre para un archivo de la caja de escribir. */
export function detallePendiente(p: AdjuntoPendiente): string {
  if (p.estado === "error") return p.error ?? "No se ha podido leer.";
  if (p.estado === "leyendo") return p.avance ?? "Leyendo…";
  const a = p.adjunto;
  if (!a) return tamanoLegible(p.tamano);
  return [resumenAdjunto(a), tamanoLegible(a.tamano), a.avisos?.length ? "leído en parte" : ""].filter(Boolean).join(" · ");
}

/** Texto de un fichero de texto: UTF-8 (con o sin BOM) y, si no lo es, el de Windows (los CSV de Excel en español). */
export function decodificarTexto(bytes: Uint8Array): string {
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    return new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes.subarray(2));
  }
  try {
    const texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Rangos legibles de una lista de hojas: [3, 4, 5, 9] → «3-5 y 9». */
export function rangos(numeros: number[]): string {
  const orden = [...new Set(numeros)].sort((a, b) => a - b);
  const tramos: string[] = [];
  for (let i = 0; i < orden.length; i++) {
    let j = i;
    while (j + 1 < orden.length && orden[j + 1] === orden[j] + 1) j++;
    tramos.push(j > i ? `${orden[i]}-${orden[j]}` : String(orden[i]));
    i = j;
  }
  return tramos.length > 1 ? `${tramos.slice(0, -1).join(", ")} y ${tramos[tramos.length - 1]}` : (tramos[0] ?? "");
}

const aBase64 = (blob: Blob) =>
  new Promise<string>((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => ok(String(lector.result).replace(/^data:[^,]*,/, ""));
    lector.onerror = () => mal(new ErrorArchivo("No se ha podido leer el archivo."));
    lector.readAsDataURL(blob);
  });

const bytesDe = async (f: Blob): Promise<ArrayBuffer> =>
  typeof f.arrayBuffer === "function"
    ? f.arrayBuffer()
    : new Promise<ArrayBuffer>((ok, mal) => {
        const lector = new FileReader();
        lector.onload = () => ok(lector.result as ArrayBuffer);
        lector.onerror = () => mal(new ErrorArchivo("No se ha podido leer el archivo."));
        lector.readAsArrayBuffer(f);
      });

/** Mensaje de error de la función ({ error }) o el genérico. */
async function motivo(error: unknown, generico: string): Promise<string> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const cuerpo = await ctx.json();
      if (typeof cuerpo?.error === "string") return cuerpo.error;
    } catch {
      /* sin cuerpo */
    }
  }
  return generico;
}

/** Lee con IA una foto o una hoja escaneada (función proyectos-chat, acción «leer_imagen»). */
export async function leerImagenConIA(imagen: Blob, nombre: string, pagina?: number): Promise<string> {
  const { data, error } = await supabase.functions.invoke<{ texto: string }>("proyectos-chat", {
    body: { accion: "leer_imagen", imagen: await aBase64(imagen), tipo: imagen.type || "image/jpeg", nombre, ...(pagina ? { pagina } : {}) },
  });
  if (error || typeof data?.texto !== "string") throw new ErrorArchivo(await motivo(error, "No se ha podido leer la imagen con la IA. Prueba otra vez en un momento."));
  return data.texto;
}

/** Foto reducida a JPEG (lado mayor ≤ 2000 px): se lee igual de bien y pesa mucho menos. */
async function fotoParaLeer(fichero: Blob, nombre: string): Promise<Blob> {
  const { cargarImagen } = await import("@/lib/rrss/imagen");
  let img;
  try {
    img = await cargarImagen(fichero);
  } catch {
    // Las fotos HEIC del iPhone que el navegador no sabe abrir se pasan a JPEG aquí mismo.
    const esHeic = /^image\/hei[cf]/i.test(fichero.type) || /\.hei[cf]$/i.test(nombre);
    if (!esHeic) throw new ErrorArchivo("No se ha podido abrir la foto. Prueba con un JPG o un PNG.");
    try {
      const { heicTo } = await import("heic-to");
      img = await cargarImagen(await heicTo({ blob: fichero, type: "image/jpeg", quality: 0.9 }));
    } catch {
      throw new ErrorArchivo("No se ha podido abrir la foto del iPhone (HEIC). Expórtala como JPG y súbela otra vez.");
    }
  }
  try {
    const escala = Math.min(1, 2000 / Math.max(img.ancho, img.alto));
    const lienzo = document.createElement("canvas");
    lienzo.width = Math.max(1, Math.round(img.ancho * escala));
    lienzo.height = Math.max(1, Math.round(img.alto * escala));
    const ctx = lienzo.getContext("2d");
    if (!ctx) throw new ErrorArchivo("El navegador no deja preparar la foto.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, lienzo.width, lienzo.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img.fuente, 0, 0, lienzo.width, lienzo.height);
    const jpeg = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, "image/jpeg", 0.85));
    if (!jpeg) throw new ErrorArchivo("No se ha podido preparar la foto.");
    return jpeg;
  } finally {
    img.cerrar();
  }
}

export interface OpcionesLectura {
  /** Avance para enseñar mientras se lee («Leyendo la página 3 de 12…»). */
  alAvance?: (texto: string) => void;
  cancelado?: () => boolean;
}

let contador = 0;
const nuevoId = () => `a${Date.now().toString(36)}${(contador++).toString(36)}`;

/**
 * Lee un archivo y devuelve su texto listo para el chat. Lanza `ErrorArchivo` (con un mensaje para enseñar tal
 * cual) si el tipo no vale, pesa demasiado, está protegido o no tiene nada que leer.
 */
export async function leerArchivo(fichero: File, opciones: OpcionesLectura = {}): Promise<AdjuntoChat> {
  const tipo = tipoDeArchivo(fichero);
  if (fichero.size > MAX_BYTES_ARCHIVO) throw new ErrorArchivo(`El archivo pesa ${tamanoLegible(fichero.size)} y el máximo son ${tamanoLegible(MAX_BYTES_ARCHIVO)}.`);
  if (fichero.size === 0) throw new ErrorArchivo("El archivo está vacío.");
  const base: AdjuntoChat = { id: nuevoId(), nombre: fichero.name.slice(0, 120) || "archivo", tipo, tamano: fichero.size, texto: "" };
  const avisos: string[] = [];
  const avance = (t: string) => opciones.alAvance?.(t);

  if (tipo === "pdf") {
    avance("Abriendo el PDF…");
    const { leerTextoPdf } = await import("@/lib/pintarPdf");
    let leido;
    try {
      leido = await leerTextoPdf(await bytesDe(fichero), {
        maxLetras: MAX_LETRAS_ARCHIVO,
        maxEscaneadas: MAX_HOJAS_ESCANEADAS,
        cancelado: opciones.cancelado,
        leerEscaneada: (jpeg, hoja) => leerImagenConIA(jpeg, base.nombre, hoja),
        alAvance: (hoja, total, conIA) => avance(conIA ? `Leyendo con IA la página ${hoja} de ${total} (está escaneada)…` : `Leyendo la página ${hoja} de ${total}…`),
      });
    } catch (e) {
      if (e instanceof ErrorArchivo) throw e;
      const nombreError = (e as { name?: string } | null)?.name ?? "";
      if (nombreError === "PasswordException") throw new ErrorArchivo("El PDF está protegido con contraseña. Quítasela o imprímelo a un PDF nuevo y súbelo otra vez.");
      throw new ErrorArchivo("No se ha podido abrir el PDF: puede que esté dañado.");
    }
    const conTexto = leido.hojas.filter((h) => h.texto.trim());
    if (!conTexto.length) throw new ErrorArchivo("No se ha podido leer nada del PDF: no tiene texto y sus páginas no se han podido leer con la IA.");
    if (leido.sinLeer.length) avisos.push(`Las páginas ${rangos(leido.sinLeer)} están escaneadas y no se han leído (se leen como mucho ${MAX_HOJAS_ESCANEADAS} páginas escaneadas por archivo).`);
    const ultima = leido.hojas[leido.hojas.length - 1]?.n ?? 0;
    if (leido.recortado && ultima < leido.total) avisos.push(`Es muy largo: se han leído las páginas 1 a ${ultima} de ${leido.total}.`);
    const texto = conTexto.map((h) => `=== Página ${h.n} ===\n${h.texto.trim()}`).join("\n\n");
    return {
      ...base, paginas: leido.total, texto: texto.slice(0, MAX_LETRAS_ARCHIVO),
      ...(leido.recortado || texto.length > MAX_LETRAS_ARCHIVO ? { recortado: true } : {}),
      ...(leido.hojas.some((h) => h.conIA) ? { conIA: true } : {}),
      ...(avisos.length ? { avisos } : {}),
    };
  }

  if (tipo === "imagen") {
    avance("Preparando la foto…");
    const jpeg = await fotoParaLeer(fichero, fichero.name);
    avance("Leyendo la foto con IA…");
    const texto = (await leerImagenConIA(jpeg, base.nombre)).trim();
    if (!texto) throw new ErrorArchivo("La IA no ha encontrado nada que leer en la foto.");
    return { ...base, texto: texto.slice(0, MAX_LETRAS_ARCHIVO), conIA: true };
  }

  const bytes = new Uint8Array(await bytesDe(fichero));
  if (tipo === "excel" || tipo === "word") {
    avance(tipo === "excel" ? "Leyendo el Excel…" : "Leyendo el Word…");
    const { textoDeExcel, textoDeWord } = await import("./leerOffice");
    let leido;
    try {
      leido = tipo === "excel" ? await textoDeExcel(bytes, MAX_LETRAS_ARCHIVO) : await textoDeWord(bytes, MAX_LETRAS_ARCHIVO);
    } catch (e) {
      const mensaje = e instanceof Error && e.name === "ErrorXlsx" ? e.message : "";
      if (/DecompressionStream/.test(mensaje)) throw new ErrorArchivo("Este navegador no puede abrir archivos de Excel o Word. Actualízalo o guarda el archivo como PDF.");
      if (/contraseña/.test(mensaje)) throw new ErrorArchivo("El archivo está protegido con contraseña. Quítasela y súbelo otra vez.");
      throw new ErrorArchivo(tipo === "excel" ? "No se ha podido abrir el Excel: puede que esté dañado o no sea un .xlsx." : "No se ha podido abrir el Word: puede que esté dañado o no sea un .docx.");
    }
    if (!leido.texto.trim()) throw new ErrorArchivo(tipo === "excel" ? "El Excel no tiene datos." : "El Word no tiene texto.");
    if (leido.recortado) avisos.push("Es muy largo: solo se ha leído el principio.");
    return { ...base, texto: leido.texto, ...(leido.hojas ? { hojas: leido.hojas } : {}), ...(leido.recortado ? { recortado: true } : {}), ...(avisos.length ? { avisos } : {}) };
  }

  avance("Leyendo el archivo…");
  const texto = decodificarTexto(bytes).replace(/\r\n?/g, "\n").split(String.fromCharCode(0)).join("").trim();
  if (!texto) throw new ErrorArchivo("El archivo no tiene texto.");
  const recortado = texto.length > MAX_LETRAS_ARCHIVO;
  return { ...base, texto: texto.slice(0, MAX_LETRAS_ARCHIVO), ...(recortado ? { recortado: true, avisos: ["Es muy largo: solo se ha leído el principio."] } : {}) };
}

/** Lo que viaja a la función por cada adjunto (sin lo que solo le sirve al panel). */
export function adjuntoParaEnviar(a: AdjuntoChat): { nombre: string; tipo: string; texto: string; paginas?: number; recortado?: boolean } {
  return { nombre: a.nombre, tipo: a.tipo, texto: a.texto, ...(a.paginas ? { paginas: a.paginas } : {}), ...(a.recortado ? { recortado: true } : {}) };
}
