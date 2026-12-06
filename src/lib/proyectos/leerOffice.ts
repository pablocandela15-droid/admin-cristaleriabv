// ============================================================================
//  Texto de un Excel (.xlsx) o de un Word (.docx) para el chat de Proyectos
// ----------------------------------------------------------------------------
//  Los dos formatos son un zip con XML dentro. Se abren con el lector de zip
//  que ya usa el Excel de control (`_shared/xlsx-celdas.ts`, sin dependencias;
//  descomprime con `DecompressionStream`, que hay en los navegadores actuales y
//  en Node) y se pasa a texto llano:
//
//    === Hoja «Tarifa» ===
//    1: Referencia | Descripción | Precio
//    2: VL-44 | Laminar 4+4 | 45,3
//
//  Cada fila empieza por su número de fila de Excel; las celdas, separadas por
//  « | »; los números, con coma decimal y sin puntos de millar; las fechas,
//  dd/mm/aaaa. Las fórmulas dan el último valor que guardó Excel.
//  Sin DOM ni red: se prueba con vitest.
// ============================================================================
import {
  contenidoEntrada, desescaparXml, ErrorXlsx, leerZip, LibroXlsx, numeroDeColumna, serialAFecha, type Celda, type EntradaZip,
} from "../../../supabase/functions/_shared/xlsx-celdas";

export interface TextoOffice {
  texto: string;
  /** Hojas del Excel con algún dato. */
  hojas?: string[];
  /** Se cortó al llegar al tope de letras. */
  recortado: boolean;
}

const MAX_COLUMNAS = 60;

// Formatos de número de Excel que son fechas u horas (los de serie) y porcentajes.
const FORMATOS_FECHA = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const FORMATOS_HORA = new Set([18, 19, 20, 21, 45, 46, 47]);

type ClaseFormato = "fecha" | "hora" | "porcentaje" | null;

/** Qué clase de dato enseña cada estilo de celda (`s`), leyendo xl/styles.xml. */
export function clasesDeEstilo(xmlEstilos: string): ClaseFormato[] {
  const propios = new Map<number, string>();
  for (const m of xmlEstilos.matchAll(/<numFmt\b[^>]*?numFmtId="(\d+)"[^>]*?formatCode="([^"]*)"/g)) propios.set(Number(m[1]), desescaparXml(m[2]));
  const clase = (id: number): ClaseFormato => {
    const codigo = propios.get(id);
    if (codigo != null) {
      // Sin lo que va entre comillas o corchetes ([$-C0A], [Red]) ni lo escapado: quedan las letras del formato.
      const limpio = codigo.replace(/"[^"]*"|\[[^\]]*\]|\\.|_./g, "").toLowerCase();
      if (/[dy]/.test(limpio)) return "fecha"; // dd/mm/yyyy, d-mmm-yy…
      if (/[hs]/.test(limpio)) return "hora"; // hh:mm, mm:ss
      if (limpio.includes("m")) return "fecha"; // «mmmm» a solas: el mes
      if (limpio.includes("%")) return "porcentaje";
      return null;
    }
    if (FORMATOS_HORA.has(id)) return "hora";
    if (FORMATOS_FECHA.has(id)) return "fecha";
    if (id === 9 || id === 10) return "porcentaje";
    return null;
  };
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xmlEstilos)?.[1] ?? "";
  return [...xfs.matchAll(/<xf\b([^>]*)/g)].map((m) => clase(Number(/numFmtId="(\d+)"/.exec(m[1])?.[1] ?? 0)));
}

const dosCifras = (n: number) => String(n).padStart(2, "0");

/** Número como lo escribiría alguien aquí: coma decimal, sin millares y sin los decimales de más del binario. */
export function numeroLlano(n: number): string {
  if (!Number.isFinite(n)) return "";
  const redondo = Number(n.toPrecision(12));
  const t = Math.abs(redondo) >= 1e15 || (redondo !== 0 && Math.abs(redondo) < 1e-6) ? String(redondo) : String(Number(redondo.toFixed(6)));
  return t.replace(".", ",");
}

function valorComoTexto(c: Celda, clases: ClaseFormato[]): string {
  const v = c.valor;
  if (v == null) return "";
  if (typeof v === "boolean") return v ? "Sí" : "No";
  if (typeof v === "string") return v.replace(/\s*\n\s*/g, " ").replace(/\s{2,}/g, " ").trim();
  const clase = c.estilo != null ? clases[Number(c.estilo)] ?? null : null;
  if (clase === "fecha" && v >= 1) {
    const iso = serialAFecha(v);
    if (iso) {
      const [a, m, d] = iso.split("-");
      const resto = v - Math.floor(v);
      const minutos = Math.round(resto * 1440);
      return `${d}/${m}/${a}${minutos > 0 && minutos < 1440 ? ` ${dosCifras(Math.floor(minutos / 60))}:${dosCifras(minutos % 60)}` : ""}`;
    }
  }
  if (clase === "hora" && v >= 0 && v < 1) {
    const minutos = Math.round(v * 1440);
    return `${dosCifras(Math.floor(minutos / 60))}:${dosCifras(minutos % 60)}`;
  }
  if (clase === "porcentaje") return `${numeroLlano(v * 100)} %`;
  return numeroLlano(v);
}

async function textoDeEntrada(entradas: EntradaZip[], nombre: string): Promise<string | null> {
  const e = entradas.find((x) => x.nombre === nombre);
  return e ? new TextDecoder("utf-8").decode(await contenidoEntrada(e)) : null;
}

/** Texto de todas las hojas de un .xlsx (ver cabecera). Lanza `ErrorXlsx` si no es un Excel que se pueda abrir. */
export async function textoDeExcel(bytes: Uint8Array, maxLetras = 200_000): Promise<TextoOffice> {
  const libro = await LibroXlsx.abrir(bytes);
  const estilos = await textoDeEntrada(leerZip(bytes), "xl/styles.xml").catch(() => null);
  const clases = estilos ? clasesDeEstilo(estilos) : [];
  const partes: string[] = [];
  const hojas: string[] = [];
  let letras = 0;
  let recortado = false;
  for (const nombre of libro.nombresHojas()) {
    if (recortado) break;
    let hoja;
    try {
      hoja = await libro.hoja(nombre);
    } catch {
      continue; // hojas de gráfico y otras que no son una cuadrícula
    }
    const filas: string[] = [];
    for (const n of hoja.numerosDeFila()) {
      const celdas = [...hoja.fila(n).values()].filter((c) => c.valor != null);
      if (!celdas.length) continue;
      const valores: string[] = [];
      for (const c of celdas) {
        const col = numeroDeColumna(c.ref.replace(/\d+$/, ""));
        if (col > MAX_COLUMNAS) break;
        valores[col - 1] = valorComoTexto(c, clases);
      }
      const linea = Array.from(valores, (v) => v ?? "").join(" | ").replace(/(\s\|\s)+$/, "").trimEnd();
      if (!linea.replace(/[|\s]/g, "")) continue;
      const conNumero = `${n}: ${linea}`;
      if (letras + conNumero.length > maxLetras) {
        recortado = true;
        break;
      }
      filas.push(conNumero);
      letras += conNumero.length + 1;
    }
    if (filas.length) {
      hojas.push(nombre);
      partes.push(`=== Hoja «${nombre}» ===\n${filas.join("\n")}`);
    }
  }
  return { texto: partes.join("\n\n"), hojas, recortado };
}

/** Texto de un párrafo de Word: sus `<w:t>`, con tabuladores y saltos. */
function textoDeParrafo(xml: string): string {
  let t = "";
  for (const m of xml.matchAll(/<w:t\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:t>)|<w:(tab|br|cr)\b[^>]*\/>/g)) {
    if (m[2]) t += m[2] === "tab" ? "\t" : "\n";
    else t += desescaparXml(m[1] ?? "");
  }
  return t.replace(/[ \t]+\n/g, "\n").trim();
}

/** Texto de un .docx: párrafos y tablas (una línea por fila, celdas separadas por « | »), en el orden del documento. */
export async function textoDeWord(bytes: Uint8Array, maxLetras = 200_000): Promise<TextoOffice> {
  const entradas = leerZip(bytes);
  const xml = await textoDeEntrada(entradas, "word/document.xml");
  if (xml == null) throw new ErrorXlsx("No es un documento de Word (.docx)", "formato");
  const cuerpo = /<w:body\b[^>]*>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? xml;
  const lineas: string[] = [];
  for (const bloque of cuerpo.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[^>]*?(?:\/>|>[\s\S]*?<\/w:p>)/g)) {
    if (bloque[0].startsWith("<w:tbl")) {
      for (const fila of bloque[0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)) {
        const celdas = [...fila[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map((c) =>
          [...c[0].matchAll(/<w:p\b[^>]*?(?:\/>|>[\s\S]*?<\/w:p>)/g)].map((p) => textoDeParrafo(p[0])).filter(Boolean).join(" ").replace(/\s+/g, " "));
        if (celdas.some(Boolean)) lineas.push(celdas.join(" | "));
      }
      lineas.push("");
    } else {
      lineas.push(textoDeParrafo(bloque[0]));
    }
  }
  const texto = lineas.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { texto: texto.slice(0, maxLetras), recortado: texto.length > maxLetras };
}
