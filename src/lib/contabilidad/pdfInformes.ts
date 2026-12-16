// ============================================================================
//  ContaGlass › Informes: PDF de cualquier informe en forma de tabla
// ----------------------------------------------------------------------------
//  Con la forma de los listados de ContaSOL: arriba la empresa, el título, qué
//  se ha pedido, la fecha y hora en que se saca y la página; debajo los títulos
//  de las columnas (repetidos en cada página) y las filas. Las filas pueden ser
//  normales, en negrita (totales), en gris, con raya encima o un título que
//  ocupa todo el ancho (la cabecera de una cuenta en el extracto).
// ============================================================================
import type { jsPDF } from "jspdf";
import { NEGOCIO } from "@/config/negocio";
import { base64 } from "@/lib/ventas/pdfDocumento";

export interface ColumnaPdf {
  titulo: string;
  /** Ancho en mm. */
  ancho: number;
  derecha?: boolean;
}

export interface FilaPdf {
  celdas?: string[];
  /** Fila de título a todo el ancho (p. ej. «43000001 Cliente Uno»). */
  titulo?: string;
  negrita?: boolean;
  gris?: boolean;
  /** Raya encima de la fila. */
  raya?: boolean;
  /** Sangría de la primera celda, en mm. */
  sangria?: number;
  /** Espacio debajo, en mm. */
  hueco?: number;
}

export interface DatosPdfConta {
  titulo: string;
  /** Qué se ha pedido, en una línea. */
  filtro: string;
  columnas: ColumnaPdf[];
  filas: FilaPdf[];
  empresa?: string | null;
  horizontal?: boolean;
  ahora?: Date;
}

const ALTO = 4.3;

export async function crearPdfConta({ titulo, filtro, columnas, filas, empresa, horizontal = false, ahora = new Date() }: DatosPdfConta): Promise<jsPDF> {
  const { jsPDF: JsPDF } = await import("jspdf");
  const doc = new JsPDF({ unit: "mm", format: "a4", orientation: horizontal ? "landscape" : "portrait", compress: true });
  const [regular, negrita] = await Promise.all([base64("/branding/fonts/DejaVuSans.ttf"), base64("/branding/fonts/DejaVuSans-Bold.ttf")]);
  doc.addFileToVFS("DejaVuSans.ttf", regular);
  doc.addFont("DejaVuSans.ttf", "Conta", "normal");
  doc.addFileToVFS("DejaVuSans-Bold.ttf", negrita);
  doc.addFont("DejaVuSans-Bold.ttf", "Conta", "bold");

  const IZQ = 10;
  const DER = horizontal ? 287 : 200;
  const LIMITE = horizontal ? 200 : 287;
  // Las columnas se estiran o encogen para llenar el ancho de la página.
  const total = columnas.reduce((t, c) => t + c.ancho, 0);
  const escala = (DER - IZQ) / total;
  const xs: number[] = [];
  columnas.reduce((x, c) => (xs.push(x), x + c.ancho * escala), IZQ);
  const anchos = columnas.map((c) => c.ancho * escala);

  const fuente = (size: number, bold = false, gris = false) => {
    doc.setFont("Conta", bold ? "bold" : "normal");
    doc.setFontSize(size);
    if (gris) doc.setTextColor(95, 105, 115);
    else doc.setTextColor(20, 26, 34);
  };
  const recortar = (v: string, ancho: number): string => {
    if (doc.getTextWidth(v) <= ancho) return v;
    let t = v;
    while (t.length > 1 && doc.getTextWidth(`${t}…`) > ancho) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  };
  const sello = `${ahora.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" })}  ${ahora.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}`;

  let y = 0;
  const celdas = (valores: string[], bold: boolean, gris: boolean, sangria = 0) => {
    fuente(7.2, bold, gris);
    valores.forEach((v, i) => {
      if (!v) return;
      const c = columnas[i];
      const extra = i === 0 ? sangria : 0;
      const ancho = anchos[i] - 1.5 - extra;
      const t = recortar(v, ancho);
      if (c?.derecha) doc.text(t, xs[i] + anchos[i] - 0.5, y, { align: "right" });
      else doc.text(t, xs[i] + extra, y);
    });
  };
  const cabecera = () => {
    fuente(8, false, true);
    doc.text(sello, DER, 10, { align: "right" });
    doc.setDrawColor(120, 128, 136);
    doc.line(IZQ, 12, DER, 12);
    fuente(10, true);
    doc.text(empresa?.trim() || NEGOCIO.nombre, IZQ, 18);
    fuente(9);
    doc.text(titulo, IZQ, 23);
    fuente(8, false, true);
    doc.text(recortar(filtro, DER - IZQ - 25), IZQ, 28);
    y = 35;
    celdas(columnas.map((c) => c.titulo), true, false);
    doc.line(IZQ, y + 1.5, DER, y + 1.5);
    y += 5.5;
  };
  const sitio = (alto: number) => {
    if (y + alto > LIMITE) {
      doc.addPage();
      cabecera();
    }
  };

  cabecera();
  if (!filas.length) {
    fuente(8.5, false, true);
    doc.text("No hay datos con estos filtros.", IZQ, y + 2);
  }
  filas.forEach((f) => {
    // Que un título no quede solo al pie de la página.
    sitio(f.titulo ? ALTO * 3 : ALTO + (f.raya ? 1.5 : 0));
    if (f.raya) {
      doc.setDrawColor(150, 156, 162);
      doc.line(IZQ, y - 3.2, DER, y - 3.2);
      y += 0.6;
    }
    if (f.titulo) {
      fuente(7.6, true);
      doc.text(recortar(f.titulo, DER - IZQ), IZQ + (f.sangria ?? 0), y);
    } else {
      celdas(f.celdas ?? [], !!f.negrita, !!f.gris, f.sangria);
    }
    y += ALTO + (f.hueco ?? 0);
  });

  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    fuente(8.5);
    doc.text(`Pág. ${i} de ${paginas}`, DER, 18, { align: "right" });
  }
  doc.setProperties({ title: titulo });
  return doc;
}

export const nombreArchivoConta = (titulo: string, extra: string): string =>
  `${titulo} ${extra}`.trim().replace(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ_-]+/g, "-") + ".pdf";

/** Abre el PDF en otra pestaña (para verlo o imprimirlo); si el navegador no deja, lo descarga. */
export async function abrirPdfConta(datos: DatosPdfConta, archivo: string): Promise<void> {
  const doc = await crearPdfConta(datos);
  const url = URL.createObjectURL(doc.output("blob"));
  const ventana = window.open(url, "_blank", "noopener");
  if (!ventana) doc.save(archivo);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
