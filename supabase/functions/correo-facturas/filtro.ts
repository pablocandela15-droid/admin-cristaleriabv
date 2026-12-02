// ============================================================================
//  correo-facturas/filtro.ts · Qué correos y qué adjuntos se leen, y dónde van
// ----------------------------------------------------------------------------
//  Sin Deno ni red: lo usan la Edge Function y las pruebas (vitest).
//
//  · Un correo cuenta si el ASUNTO o el TEXTO dicen «adjunto», «adjuntado»
//    (y familia: adjunta, adjuntamos, adjuntada…) o «factura» (facturas,
//    facturación…). Sin tildes ni mayúsculas: «ADJUNTO», «Factúra» valen.
//  · De ese correo se leen SOLO los adjuntos PDF de hasta 10 MB (las fotos,
//    logos y firmas no: orden de Pablo, 2-dic-2026).
//  · Las promociones se saltan: correo cuyo asunto, o adjunto cuyo nombre,
//    dice «promoción», «oferta», «descuento», «newsletter», «catálogo»…
//  · En Drive cada documento va a FACTURAS / <Proveedor> / AAAA-MM Mes /
//    <nombre del adjunto>, como en el restaurante. Sin proveedor reconocido:
//    «Sin proveedor».
// ============================================================================

export const MAX_BYTES_ADJUNTO = 10 * 1024 * 1024;
export const MIN_BYTES_IMAGEN = 15 * 1024;
export const CARPETA_RAIZ = "FACTURAS";
export const SIN_PROVEEDOR = "Sin proveedor";

const MESES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];

/** Minúsculas y sin tildes ni diéresis. */
export function sinTildes(texto: string): string {
  return (texto ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Palabra que empieza por «adjunt» (adjunto, adjuntado, adjuntamos…) o por «factur» (factura, facturas…). */
const RE_PALABRAS = /(?:^|[^a-z0-9])(adjunt[a-z]*|factur[a-z]*)/;

/** ¿El asunto o el texto del correo dicen «adjunto», «adjuntado» o «factura»? Devuelve la palabra o null. */
export function palabraClave(...textos: Array<string | null | undefined>): string | null {
  for (const t of textos) {
    if (!t) continue;
    const m = RE_PALABRAS.exec(sinTildes(t));
    if (m) return m[1];
  }
  return null;
}

/** De HTML a texto (lo justo para buscar las palabras: sin etiquetas, estilos ni entidades básicas). */
export function textoDeHtml(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&aacute;/gi, "á").replace(/&eacute;/gi, "é").replace(/&iacute;/gi, "í")
    .replace(/&oacute;/gi, "ó").replace(/&uacute;/gi, "ú").replace(/&ntilde;/gi, "ñ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export type TipoAdjunto = "application/pdf" | "image/jpeg" | "image/png" | "image/webp";

const POR_EXTENSION: Record<string, TipoAdjunto> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/** Tipo admitido por el OCR a partir del tipo MIME declarado o, si no sirve (octet-stream), de la extensión. */
export function tipoAdmitido(mime: string | null | undefined, nombre: string | null | undefined): TipoAdjunto | null {
  const m = (mime ?? "").toLowerCase().split(";")[0].trim();
  if (m === "application/pdf" || m === "application/x-pdf") return "application/pdf";
  if (m === "image/jpeg" || m === "image/jpg" || m === "image/pjpeg") return "image/jpeg";
  if (m === "image/png") return "image/png";
  if (m === "image/webp") return "image/webp";
  const ext = /\.([a-z0-9]{2,5})$/i.exec(nombre ?? "")?.[1]?.toLowerCase();
  return ext ? POR_EXTENSION[ext] ?? null : null;
}

export interface AdjuntoCorreo {
  nombre: string | null;
  mime: string | null;
  bytes: number;
  /** «attachment», «inline» o null. */
  disposicion: string | null;
}

export type MotivoDescarte = "tipo" | "grande" | "vacio" | "imagen_incrustada" | "imagen" | "promocion";

/** Si el adjunto se lee: su tipo (solo PDF); si no, el motivo. */
export function evaluarAdjunto(a: AdjuntoCorreo): { ok: true; tipo: TipoAdjunto } | { ok: false; motivo: MotivoDescarte } {
  const tipo = tipoAdmitido(a.mime, a.nombre);
  if (!tipo) return { ok: false, motivo: "tipo" };
  if (tipo !== "application/pdf") {
    const incrustada = (a.disposicion ?? "").toLowerCase() === "inline" && !a.nombre;
    return { ok: false, motivo: incrustada || a.bytes < MIN_BYTES_IMAGEN ? "imagen_incrustada" : "imagen" };
  }
  if (!(a.bytes > 0)) return { ok: false, motivo: "vacio" };
  if (a.bytes > MAX_BYTES_ADJUNTO) return { ok: false, motivo: "grande" };
  if (esPromocion(a.nombre)) return { ok: false, motivo: "promocion" };
  return { ok: true, tipo };
}

/** Palabras de publicidad: «promoción», «oferta», «descuento», «newsletter», «catálogo», «folleto», «rebajas»… */
const RE_PROMOCION =
  /(?:^|[^a-z0-9])(promo(?:cion|ciones|cional|ciones|s)?|ofertas?|descuentos?|newsletter|boletin|catalogos?|folletos?|publicidad|publicitari[oa]s?|rebajas|black ?friday|cyber ?monday|sorteos?|webinar|invitacion)(?=$|[^a-z0-9])/;

/** ¿El texto (asunto, nombre de fichero) es de una promoción y no de una factura? */
export function esPromocion(...textos: Array<string | null | undefined>): boolean {
  return textos.some((t) => !!t && RE_PROMOCION.test(sinTildes(t).replace(/[_.-]+/g, " ")));
}

/** Extensión de fichero para el tipo. */
export function extension(tipo: TipoAdjunto): string {
  return tipo === "application/pdf" ? "pdf" : tipo === "image/png" ? "png" : tipo === "image/webp" ? "webp" : "jpg";
}

/** Nombre para Drive: el del adjunto sin caracteres problemáticos; si no tiene, «factura-<fecha>.<ext>». */
export function nombreArchivo(nombre: string | null | undefined, tipo: TipoAdjunto, recibido: Date): string {
  const limpio = (nombre ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  if (limpio && limpio !== "." && limpio !== "..") {
    return /\.[a-z0-9]{2,5}$/i.test(limpio) ? limpio : `${limpio}.${extension(tipo)}`;
  }
  return `factura-${recibido.toISOString().slice(0, 10)}.${extension(tipo)}`;
}

/** Nombre de la carpeta del proveedor: sin «/» ni espacios de más; vacío → «Sin proveedor». */
export function carpetaProveedor(nombre: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  const limpio = (nombre ?? "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/[\\/]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 120);
  return limpio || SIN_PROVEEDOR;
}

/** «2026-11 Noviembre» para una fecha AAAA-MM-DD (o un Date); null si no es válida. */
export function carpetaMes(fecha: string | Date | null | undefined): string | null {
  let anio: number, mes: number;
  if (fecha instanceof Date) {
    if (Number.isNaN(fecha.getTime())) return null;
    anio = fecha.getUTCFullYear();
    mes = fecha.getUTCMonth() + 1;
  } else {
    const m = /^(\d{4})-(\d{2})/.exec(fecha ?? "");
    if (!m) return null;
    anio = Number(m[1]);
    mes = Number(m[2]);
  }
  if (anio < 2000 || anio > 2100 || mes < 1 || mes > 12) return null;
  return `${anio}-${String(mes).padStart(2, "0")} ${MESES[mes - 1]}`;
}

/** Tramos de la ruta en Drive debajo de la carpeta raíz: [proveedor, mes]. Mes de la factura o, si no, del correo. */
export function rutaDrive(proveedor: string | null | undefined, fechaFactura: string | null | undefined, recibido: Date): [string, string] {
  return [carpetaProveedor(proveedor), carpetaMes(fechaFactura) ?? carpetaMes(recibido) ?? "Sin fecha"];
}

/** Fecha IMAP para SEARCH SINCE: «24-Nov-2026». */
export function fechaImap(d: Date): string {
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  return `${d.getUTCDate()}-${m}-${d.getUTCFullYear()}`;
}

/**
 * ¿El remitente está en la lista de excluidos? Cada patrón es una dirección («avisos@x.com»), un dominio
 * («google.com», que también cubre «accounts.google.com») o «@dominio». El remitente puede venir como
 * «Nombre <dir@dominio>». Sin remitente, no se excluye.
 */
export function remitenteExcluido(remitente: string | null | undefined, patrones: readonly string[]): boolean {
  if (!remitente || !patrones.length) return false;
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(remitente) ?? /([^\s<>"']+@[^\s<>"']+)/.exec(remitente);
  if (!m) return false;
  const dir = m[1].toLowerCase();
  const dominio = dir.slice(dir.lastIndexOf("@") + 1);
  return patrones.some((p0) => {
    const p = p0.trim().toLowerCase().replace(/^@/, "");
    if (!p) return false;
    if (p.includes("@")) return dir === p;
    return dominio === p || dominio.endsWith(`.${p}`);
  });
}
