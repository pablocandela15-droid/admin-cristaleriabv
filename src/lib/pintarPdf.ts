// ============================================================================
//  Hojas de un PDF como imágenes, con pdf.js, en el navegador (13/11/2026)
// ----------------------------------------------------------------------------
//  «La factura en PDF no se ve en el panel»: el original de Drive llega como
//  blob y la CSP del panel no deja incrustarlo (`object-src 'none'`, `frame-src`
//  sin blob:). En vez de abrir la CSP, el panel pinta cada hoja en un <canvas>
//  y la enseña como imagen (`img-src` ya admite blob:). De paso se ven TODAS
//  las hojas también en el iPad, donde un PDF incrustado solo enseña la primera.
//
//  · El worker de pdf.js va empaquetado (`?url`, mismo origen: `worker-src 'self'`).
//  · Lo que pdf.js pide aparte (decodificadores wasm de JBIG2/JPEG 2000, típicos
//    de facturas escaneadas, y las fuentes Symbol/ZapfDingbats) se sirve con un
//    `BinaryDataFactory` propio que apunta a esos ficheros empaquetados: sin
//    tocar la configuración de Vite ni pedir nada a otros dominios.
//  · Solo se carga al abrir un PDF (import dinámico desde VisorPdf).
// ============================================================================
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import urlTrabajador from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import urlJbig2 from "pdfjs-dist/wasm/jbig2.wasm?url";
import urlOpenjpeg from "pdfjs-dist/wasm/openjpeg.wasm?url";
import urlSimbolos from "pdfjs-dist/standard_fonts/FoxitSymbol.pfb?url";
import urlDingbats from "pdfjs-dist/standard_fonts/FoxitDingbats.pfb?url";

GlobalWorkerOptions.workerSrc = urlTrabajador;

/** Lo que pdf.js puede pedir por nombre y va empaquetado. */
const FICHEROS: Record<string, string> = {
  "jbig2.wasm": urlJbig2,
  "openjpeg.wasm": urlOpenjpeg,
  "FoxitSymbol.pfb": urlSimbolos,
  "FoxitDingbats.pfb": urlDingbats,
};

/** `BinaryDataFactory` de pdf.js: devuelve los ficheros empaquetados por su nombre. */
class FicherosEmpaquetados {
  // pdf.js la construye con { cMapUrl, standardFontDataUrl, wasmUrl }: no se usan.
  constructor(_opciones?: unknown) {}

  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const url = FICHEROS[filename];
    if (!url) throw new Error(`pdf.js pide «${kind}/${filename}», que no va empaquetado`);
    const r = await fetch(url);
    if (!r.ok) throw new Error(`No se pudo cargar ${filename} (${r.status})`);
    return new Uint8Array(await r.arrayBuffer());
  }
}

/** Ancho en píxeles de cada hoja pintada: nítida al ampliar sin gastar de más (≈ 2,8 Mpx por hoja A4). */
export const ANCHO_HOJA_PX = 1400;
/** Tope de hojas que se pintan (las facturas tienen 1–3; un PDF enorme no bloquea la ficha). */
export const MAX_HOJAS = 15;

export interface HojasPdf {
  /** blob URL de cada hoja pintada (PNG), en orden. Quien las recibe las libera. */
  hojas: string[];
  /** Hojas que tiene el PDF (puede ser más que las pintadas). */
  total: number;
}

/**
 * Pinta las primeras `MAX_HOJAS` hojas del PDF. `alHoja` avisa de cada una en
 * cuanto está, para enseñarla sin esperar al resto. `cancelado()` corta entre
 * hojas (la ficha se ha cerrado o ha cambiado de documento).
 */
export async function pintarHojasPdf(
  datos: ArrayBuffer,
  opciones: { alHoja?: (url: string, indice: number, total: number) => void; cancelado?: () => boolean } = {},
): Promise<HojasPdf> {
  const tarea = getDocument({
    data: new Uint8Array(datos),
    BinaryDataFactory: FicherosEmpaquetados,
    useWorkerFetch: false,
    // Ni formularios XFA ni scripts del PDF: solo se quiere ver el papel.
    enableXfa: false,
  });
  const hojas: string[] = [];
  try {
    const pdf = await tarea.promise;
    const total = pdf.numPages;
    for (let n = 1; n <= Math.min(total, MAX_HOJAS); n++) {
      if (opciones.cancelado?.()) break;
      const pagina = await pdf.getPage(n);
      const base = pagina.getViewport({ scale: 1 });
      const escala = Math.min(4, Math.max(0.5, ANCHO_HOJA_PX / base.width));
      const vista = pagina.getViewport({ scale: escala });
      const lienzo = document.createElement("canvas");
      lienzo.width = Math.floor(vista.width);
      lienzo.height = Math.floor(vista.height);
      await pagina.render({ canvas: lienzo, viewport: vista, background: "#ffffff" }).promise;
      const blob = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, "image/png"));
      // Libera la memoria del lienzo enseguida (en iPad cuenta).
      lienzo.width = 0;
      lienzo.height = 0;
      pagina.cleanup();
      if (!blob) throw new Error(`No se pudo pintar la hoja ${n}`);
      const url = URL.createObjectURL(blob);
      hojas.push(url);
      opciones.alHoja?.(url, n - 1, total);
    }
    return { hojas, total };
  } catch (e) {
    for (const u of hojas) URL.revokeObjectURL(u);
    throw e;
  } finally {
    void tarea.destroy();
  }
}

/** Quita acentos y pasa a minúsculas (para buscar palabras en el texto de la hoja). */
const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Pinta UNA hoja de un PDF remoto (fotos del chat de Proyectos) y resalta en amarillo los trozos de texto que
 * contienen alguna de las palabras de `marcar`. Pide el PDF por rangos (`disableAutoFetch`): si el servidor
 * los admite, solo baja los trozos de esa hoja. Devuelve el PNG.
 */
export async function pintarHojaRemota(
  url: string,
  hoja: number,
  { cabeceras, marcar = [] }: { cabeceras: Record<string, string>; marcar?: string[] },
): Promise<Blob> {
  const tarea = getDocument({
    url,
    httpHeaders: cabeceras,
    BinaryDataFactory: FicherosEmpaquetados,
    useWorkerFetch: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    rangeChunkSize: 256 * 1024,
  });
  try {
    const pdf = await tarea.promise;
    const pagina = await pdf.getPage(Math.min(Math.max(1, hoja), pdf.numPages));
    const base = pagina.getViewport({ scale: 1 });
    const vista = pagina.getViewport({ scale: Math.min(4, Math.max(0.5, ANCHO_HOJA_PX / base.width)) });
    const lienzo = document.createElement("canvas");
    lienzo.width = Math.floor(vista.width);
    lienzo.height = Math.floor(vista.height);
    await pagina.render({ canvas: lienzo, viewport: vista, background: "#ffffff" }).promise;
    const palabras = marcar.map(normalizar).filter((p) => p.length >= 3);
    if (palabras.length) {
      const contenido = await pagina.getTextContent();
      const ctx = lienzo.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "rgba(250, 204, 21, 0.35)";
        ctx.strokeStyle = "rgba(217, 119, 6, 0.9)";
        ctx.lineWidth = 3;
        for (const it of contenido.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number }>) {
          if (!it.str || !it.transform || !palabras.some((p) => normalizar(it.str!).includes(p))) continue;
          const [x, y] = vista.convertToViewportPoint(it.transform[4], it.transform[5]);
          const alto = Math.max(8, (it.height || Math.hypot(it.transform[2], it.transform[3])) * vista.scale);
          const ancho = Math.max(8, (it.width ?? 0) * vista.scale);
          ctx.fillRect(x - 4, y - alto - 4, ancho + 8, alto + 8);
          ctx.strokeRect(x - 4, y - alto - 4, ancho + 8, alto + 8);
        }
      }
    }
    const blob = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, "image/png"));
    lienzo.width = 0;
    lienzo.height = 0;
    pagina.cleanup();
    if (!blob) throw new Error("No se pudo pintar la hoja");
    return blob;
  } finally {
    void tarea.destroy();
  }
}

// ─── Texto de un PDF (archivos que se suben al chat de Proyectos, 06/12/2026) ───

/** Una hoja con menos letras que estas se toma por escaneada (una foto del papel): hay que leerla con IA. */
export const MIN_LETRAS_HOJA = 40;

interface TrozoTexto { str: string; transform: number[]; width: number; height: number }

/**
 * Líneas de una hoja a partir de los trozos sueltos de pdf.js: se agrupan por altura (misma línea), se ordenan de
 * izquierda a derecha y los huecos grandes (columnas de una tabla) quedan como tres espacios.
 */
export function lineasDeHoja(trozos: TrozoTexto[]): string[] {
  const utiles = trozos.filter((t) => t.str && t.str.trim());
  if (!utiles.length) return [];
  const filas: Array<{ y: number; alto: number; trozos: TrozoTexto[] }> = [];
  for (const t of [...utiles].sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])) {
    const y = t.transform[5];
    const alto = Math.abs(t.height) || Math.abs(t.transform[3]) || 10;
    const fila = filas.find((f) => Math.abs(f.y - y) <= Math.max(2, Math.min(f.alto, alto) * 0.45));
    if (fila) fila.trozos.push(t);
    else filas.push({ y, alto, trozos: [t] });
  }
  return filas.map((f) => {
    const enOrden = f.trozos.sort((a, b) => a.transform[4] - b.transform[4]);
    let linea = "";
    let fin = 0;
    for (const t of enOrden) {
      const x = t.transform[4];
      if (linea) {
        const hueco = x - fin;
        if (hueco > Math.max(14, f.alto * 1.6)) linea += "   ";
        else if (hueco > f.alto * 0.18 && !linea.endsWith(" ") && !t.str.startsWith(" ")) linea += " ";
      }
      linea += t.str;
      fin = x + (t.width || 0);
    }
    return linea.replace(/[ \t]+$/g, "");
  }).filter((l) => l.trim());
}

export interface TextoPdf {
  /** Hojas que tiene el PDF. */
  total: number;
  /** Texto de cada hoja leída, en orden (vacío si es una hoja escaneada que no se ha podido leer). */
  hojas: Array<{ n: number; texto: string; conIA: boolean }>;
  /** Hojas escaneadas que se han quedado sin leer (pasaban del tope o falló la lectura). */
  sinLeer: number[];
  /** Se dejó de leer antes del final (tope de hojas o de letras). */
  recortado: boolean;
}

/**
 * Saca el texto de un PDF hoja a hoja. Las hojas sin texto (escaneadas) se pintan en JPEG y se pasan a
 * `leerEscaneada`, que las lee con IA; como mucho `maxEscaneadas`. Para al llegar a `maxLetras`.
 */
export async function leerTextoPdf(
  datos: ArrayBuffer,
  opciones: {
    maxHojas?: number;
    maxLetras?: number;
    maxEscaneadas?: number;
    leerEscaneada?: (jpeg: Blob, hoja: number, total: number) => Promise<string>;
    alAvance?: (hoja: number, total: number, conIA: boolean) => void;
    cancelado?: () => boolean;
  } = {},
): Promise<TextoPdf> {
  const { maxHojas = 400, maxLetras = 200_000, maxEscaneadas = 12 } = opciones;
  const tarea = getDocument({ data: new Uint8Array(datos), BinaryDataFactory: FicherosEmpaquetados, useWorkerFetch: false, enableXfa: false });
  try {
    const pdf = await tarea.promise;
    const total = pdf.numPages;
    const hojas: TextoPdf["hojas"] = [];
    const sinLeer: number[] = [];
    let letras = 0;
    let escaneadas = 0;
    let recortado = false;
    for (let n = 1; n <= total; n++) {
      if (opciones.cancelado?.()) break;
      if (n > maxHojas || letras >= maxLetras) {
        recortado = true;
        break;
      }
      const pagina = await pdf.getPage(n);
      const contenido = await pagina.getTextContent();
      let texto = lineasDeHoja((contenido.items as unknown[]).filter((i): i is TrozoTexto => typeof (i as TrozoTexto).str === "string")).join("\n");
      let conIA = false;
      if (texto.replace(/\s/g, "").length < MIN_LETRAS_HOJA) {
        // Hoja escaneada: se pinta y la lee la IA.
        if (opciones.leerEscaneada && escaneadas < maxEscaneadas) {
          escaneadas++;
          opciones.alAvance?.(n, total, true);
          const base = pagina.getViewport({ scale: 1 });
          const vista = pagina.getViewport({ scale: Math.min(3, Math.max(0.5, 1500 / base.width)) });
          const lienzo = document.createElement("canvas");
          lienzo.width = Math.floor(vista.width);
          lienzo.height = Math.floor(vista.height);
          await pagina.render({ canvas: lienzo, viewport: vista, background: "#ffffff" }).promise;
          const jpeg = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, "image/jpeg", 0.82));
          lienzo.width = 0;
          lienzo.height = 0;
          try {
            if (!jpeg) throw new Error("sin imagen");
            texto = (await opciones.leerEscaneada(jpeg, n, total)).trim();
            conIA = true;
          } catch (e) {
            // Si la primera hoja escaneada ya falla (sin clave, sin conexión), el error se enseña tal cual.
            if (!hojas.some((h) => h.conIA)) throw e;
            sinLeer.push(n);
          }
        } else {
          sinLeer.push(n);
        }
      }
      pagina.cleanup();
      letras += texto.length;
      hojas.push({ n, texto, conIA });
      opciones.alAvance?.(n, total, false);
    }
    return { total, hojas, sinLeer, recortado };
  } finally {
    void tarea.destroy();
  }
}
