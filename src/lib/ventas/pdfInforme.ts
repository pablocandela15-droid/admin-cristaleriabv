// ============================================================================
//  Ventas › Informes: PDF del extracto de cobros
// ----------------------------------------------------------------------------
//  Con la forma del «Listado de pagos clasificado por proveedor» de Factusol:
//  arriba la empresa, el título, la fecha y hora en que se saca y el número de
//  página; debajo, qué se ha pedido (fechas y cliente), los títulos de las
//  columnas y las facturas. Por cliente, cada uno con su cabecera
//  («Cliente: 2 - NOMBRE») y sus totales; por facturas, una sola lista. Al
//  final, los totales generales. A4 vertical, con las mismas fuentes que el
//  PDF de los documentos.
// ============================================================================
import type { jsPDF } from "jspdf";
import { NEGOCIO } from "@/config/negocio";
import { fechaCorta, importe } from "./calculos";
import { base64 } from "./pdfDocumento";
import {
  agruparPorCliente, compararFacturas, MODOS_EXTRACTO, nombreCliente, sumar, type FilaExtracto, type FiltroExtracto, type ModoExtracto, type SumasExtracto,
} from "./informes";

export interface DatosPdfInforme {
  modo: ModoExtracto;
  filtro: FiltroExtracto;
  filas: FilaExtracto[];
  /** Razón social de Ajustes (si no hay, el nombre del negocio). */
  empresa: string | null;
  /** Nombre del cliente elegido (si se ha filtrado por uno). */
  cliente?: string | null;
  /** Fecha y hora en que se saca (para los tests). */
  ahora?: Date;
}

const IZQ = 12;
const DER = 198;
const LIMITE = 284;
const ALTO_FILA = 4.4;

/** Columnas: x de cada una y si va alineada a la derecha. */
const COL = {
  factura: IZQ,
  fecha: 42,
  cliente: 60,
  total: 136,
  fechaCobro: 139,
  cobrado: 172,
  pendiente: DER,
};
const ANCHO_CLIENTE = COL.total - 22 - COL.cliente;

const corta = (f: string | null): string => (f ? fechaCorta(f).replace(/\/(\d{2})(\d{2})$/, "/$2") : "");

export function tituloInforme(modo: ModoExtracto): string {
  return MODOS_EXTRACTO.find((m) => m.valor === modo)?.titulo ?? "Extracto de cobros";
}

export function nombreArchivoInforme(modo: ModoExtracto, f: FiltroExtracto): string {
  return `${tituloInforme(modo)} ${f.desde} a ${f.hasta}`.replace(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ_-]+/g, "-") + ".pdf";
}

/** Qué se ha pedido, en una línea (como «Estado de pagos de facturas recibidas entre … y fecha entre …»). */
export function lineaFiltro(f: FiltroExtracto, cliente?: string | null): string {
  const partes = [`Facturas emitidas con fecha entre ${fechaCorta(f.desde)} y ${fechaCorta(f.hasta)}`];
  if (cliente) partes.push(`del cliente ${cliente}`);
  partes.push(f.soloPendientes ? "con importe pendiente" : "cobradas y pendientes");
  return partes.join(", ");
}

export async function crearPdfInforme({ modo, filtro, filas, empresa, cliente, ahora = new Date() }: DatosPdfInforme): Promise<jsPDF> {
  const { jsPDF: JsPDF } = await import("jspdf");
  const doc = new JsPDF({ unit: "mm", format: "a4", compress: true });
  const [regular, negrita] = await Promise.all([base64("/branding/fonts/DejaVuSans.ttf"), base64("/branding/fonts/DejaVuSans-Bold.ttf")]);
  doc.addFileToVFS("DejaVuSans.ttf", regular);
  doc.addFont("DejaVuSans.ttf", "Ventas", "normal");
  doc.addFileToVFS("DejaVuSans-Bold.ttf", negrita);
  doc.addFont("DejaVuSans-Bold.ttf", "Ventas", "bold");

  const titulo = tituloInforme(modo);
  const sello = `${ahora.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" })}  ${ahora.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
  const fuente = (size: number, bold = false, gris = false) => {
    doc.setFont("Ventas", bold ? "bold" : "normal");
    doc.setFontSize(size);
    if (gris) doc.setTextColor(95, 105, 115);
    else doc.setTextColor(20, 26, 34);
  };
  const texto = (v: string, x: number, py: number, size = 7.5, bold = false, gris = false) => { fuente(size, bold, gris); doc.text(v, x, py); };
  const derecha = (v: string, x: number, py: number, size = 7.5, bold = false, gris = false) => { fuente(size, bold, gris); doc.text(v, x, py, { align: "right" }); };
  /** Recorta un texto para que quepa en un ancho (con «…»). */
  const recortar = (v: string, ancho: number, size = 7.5, bold = false): string => {
    fuente(size, bold);
    if (doc.getTextWidth(v) <= ancho) return v;
    let t = v;
    while (t.length > 1 && doc.getTextWidth(`${t}…`) > ancho) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  };

  let y = 0;
  const cabecera = () => {
    derecha(sello, DER, 12, 8, false, true);
    doc.setDrawColor(120, 128, 136);
    doc.line(IZQ, 14, DER, 14);
    texto(empresa?.trim() || NEGOCIO.nombre, IZQ, 20, 10, true);
    texto(titulo, IZQ, 25, 9);
    texto(recortar(lineaFiltro(filtro, cliente), DER - IZQ - 20, 8), IZQ, 32, 8);
    // Títulos de las columnas.
    const yt = 39;
    texto("Factura", COL.factura, yt, 7.5, true);
    texto("Fecha", COL.fecha, yt, 7.5, true);
    texto("Cliente", COL.cliente, yt, 7.5, true);
    derecha("Total", COL.total, yt, 7.5, true);
    texto("Fec. cobro", COL.fechaCobro + 2, yt, 7.5, true);
    derecha("Cobrado", COL.cobrado, yt, 7.5, true);
    derecha("Pendiente", COL.pendiente, yt, 7.5, true);
    doc.line(IZQ, yt + 1.5, DER, yt + 1.5);
    y = yt + 6;
  };
  const sitio = (alto: number) => {
    if (y + alto > LIMITE) {
      doc.addPage();
      cabecera();
    }
  };

  const fila = (f: FilaExtracto, sangria: number) => {
    sitio(ALTO_FILA);
    texto(recortar(f.numero, COL.fecha - COL.factura - sangria - 1.5), COL.factura + sangria, y);
    texto(corta(f.fecha), COL.fecha, y);
    texto(recortar(nombreCliente(f.cliente_codigo, f.cliente_nombre).replace(" - ", "-"), ANCHO_CLIENTE), COL.cliente, y);
    derecha(importe(f.total), COL.total, y);
    texto(corta(f.fecha_cobro), COL.fechaCobro + 2, y);
    derecha(importe(f.cobrado), COL.cobrado, y);
    derecha(importe(f.pendiente), COL.pendiente, y);
    y += ALTO_FILA;
  };
  const totales = (etiqueta: string, s: SumasExtracto) => {
    sitio(ALTO_FILA + 1);
    texto(etiqueta, COL.cliente, y, 7.5, true);
    derecha(importe(s.total), COL.total, y, 7.5, true);
    derecha(importe(s.cobrado), COL.cobrado, y, 7.5, true);
    derecha(importe(s.pendiente), COL.pendiente, y, 7.5, true);
    y += ALTO_FILA + 1;
  };

  cabecera();
  if (!filas.length) {
    texto("No hay facturas con estos filtros.", IZQ, y + 2, 8.5, false, true);
  } else if (modo === "cliente") {
    for (const g of agruparPorCliente(filas)) {
      // Que la cabecera del cliente no quede sola al pie de la página.
      sitio(ALTO_FILA * 2 + 2);
      texto(recortar(`Cliente: ${nombreCliente(g.codigo, g.nombre)}`, DER - IZQ), IZQ, y, 7.5, true);
      y += ALTO_FILA;
      for (const f of g.filas) fila(f, 4);
      totales("Totales del cliente:", g);
      y += 2;
    }
  } else {
    for (const f of [...filas].sort(compararFacturas)) fila(f, 0);
  }

  if (filas.length) {
    const s = sumar(filas);
    sitio(ALTO_FILA * 2 + 4);
    doc.setDrawColor(120, 128, 136);
    doc.line(IZQ, y - 2.5, DER, y - 2.5);
    y += 1.5;
    totales(`Totales generales (${s.facturas.toLocaleString("es-ES")} ${s.facturas === 1 ? "factura" : "facturas"}):`, s);
  }

  // Número de página arriba a la derecha, como en Factusol («Pág. 1»).
  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    derecha(`Pág. ${i} de ${paginas}`, DER, 20, 8.5);
  }
  doc.setProperties({ title: titulo });
  return doc;
}

export async function descargarPdfInforme(datos: DatosPdfInforme): Promise<void> {
  const doc = await crearPdfInforme(datos);
  doc.save(nombreArchivoInforme(datos.modo, datos.filtro));
}

/** Abre el PDF en otra pestaña (para verlo o imprimirlo sin descargarlo). */
export async function abrirPdfInforme(datos: DatosPdfInforme): Promise<void> {
  const doc = await crearPdfInforme(datos);
  const url = URL.createObjectURL(doc.output("blob"));
  const ventana = window.open(url, "_blank", "noopener");
  if (!ventana) doc.save(nombreArchivoInforme(datos.modo, datos.filtro));
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
