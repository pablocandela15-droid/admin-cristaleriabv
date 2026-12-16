// ============================================================================
//  Ventas: PDF de un presupuesto, un albarán o una factura
// ----------------------------------------------------------------------------
//  PDF vectorial con paginación (jsPDF, cargado bajo demanda), con las fuentes
//  incrustadas: no depende del navegador ni de capturas de pantalla. Por
//  defecto va sin logotipo ni datos de la empresa (ni arriba ni en el pie):
//  arriba a la izquierda, el cliente. Con `conMembrete` lleva el logotipo y
//  los datos de la empresa arriba a la izquierda (el cliente pasa a la derecha)
//  y la razón social, el NIF y el registro mercantil en el pie de cada página. Lleva número y fecha, líneas, bases, tipos y cuotas
//  de IVA (y recargo de equivalencia), retención, total, vencimientos y la
//  mención legal cuando va sin IVA o es rectificativa. Un albarán puede salir
//  sin los precios de las líneas (y entonces sin «Recibí conforme») y/o sin el
//  total, y un albarán o una factura,
//  sin las observaciones. Si el cliente tiene código en su ficha, sale en su
//  recuadro.
// ============================================================================
import type { jsPDF } from "jspdf";
import { COLORES_MARCA, LOGOTIPO, NEGOCIO } from "@/config/negocio";
import { cantidad, euros, fechaCorta, importe, sumarDias } from "./calculos";
import { NOMBRE_TIPO, REGIMENES_IVA, numeroDocumento, type ConfigVentas, type DocumentoVenta, type FormaPago, type LineaVenta } from "./tipos";

export interface DatosPdf {
  documento: DocumentoVenta;
  lineas: LineaVenta[];
  config: ConfigVentas;
  formaPago?: FormaPago | null;
  /** La factura que rectifica (para la mención obligatoria). */
  rectificada?: Pick<DocumentoVenta, "serie" | "ejercicio" | "numero" | "origen" | "fecha"> | null;
  /** Sin precio, descuento, IVA ni importe en cada línea (para albaranes). */
  ocultarPrecios?: boolean;
  /** Sin totales, desglose de IVA ni importes de vencimientos (para albaranes). */
  ocultarTotal?: boolean;
  /** Sin el bloque de observaciones. */
  ocultarObservaciones?: boolean;
  /** Código de la ficha del cliente: sale en el recuadro del cliente si lo tiene. */
  codigoCliente?: string | number | null;
  /** Con el logotipo y los datos de la empresa (cabecera y pie). Por defecto, sin ellos. */
  conMembrete?: boolean;
}

const IZQ = 15;
const DER = 195;
const ANCHO = DER - IZQ;
const LIMITE = 270;

export async function base64(ruta: string): Promise<string> {
  const r = await fetch(ruta);
  if (!r.ok) throw new Error("No se han podido cargar los recursos del documento.");
  const blob = await r.blob();
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(String(lector.result).split(",")[1]);
    lector.onerror = () => reject(new Error("No se ha podido leer un recurso del documento."));
    lector.readAsDataURL(blob);
  });
}

/** El logotipo (SVG) pasado a PNG para el PDF. Si el navegador no puede, sale el nombre escrito. */
async function logotipoPng(): Promise<{ datos: string; ancho: number; alto: number } | null> {
  try {
    const img = new Image();
    img.src = LOGOTIPO.horizontal.src;
    await img.decode();
    const escala = 3;
    const lienzo = document.createElement("canvas");
    lienzo.width = LOGOTIPO.horizontal.ancho * escala;
    lienzo.height = LOGOTIPO.horizontal.alto * escala;
    const ctx = lienzo.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, lienzo.width, lienzo.height);
    return { datos: lienzo.toDataURL("image/png"), ancho: LOGOTIPO.horizontal.ancho, alto: LOGOTIPO.horizontal.alto };
  } catch {
    return null;
  }
}

export function tituloDocumento(d: Pick<DocumentoVenta, "tipo" | "rectifica_id">): string {
  return d.tipo === "factura" && d.rectifica_id ? "Factura rectificativa" : NOMBRE_TIPO[d.tipo].uno;
}

export function nombreArchivo(d: DocumentoVenta): string {
  const n = d.numero == null ? "borrador" : numeroDocumento(d);
  return `${tituloDocumento(d)}-${n}`.replace(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ_-]+/g, "-") + ".pdf";
}

/** Texto de las medidas de una línea («1,2 × 0,8»), si las tiene. */
export const medidas = (l: Pick<LineaVenta, "alto" | "ancho">): string =>
  l.alto && l.ancho ? `${cantidad(l.alto)} × ${cantidad(l.ancho)}` : l.alto ? cantidad(l.alto) : l.ancho ? cantidad(l.ancho) : "";

export async function crearPdfDocumento({ documento: d, lineas, config, formaPago, rectificada, ocultarPrecios = false, ocultarTotal = false, ocultarObservaciones = false, codigoCliente, conMembrete = false }: DatosPdf): Promise<jsPDF> {
  const { jsPDF: JsPDF } = await import("jspdf");
  const doc = new JsPDF({ unit: "mm", format: "a4", compress: true });
  const [regular, negrita, logo] = await Promise.all([
    base64("/branding/fonts/DejaVuSans.ttf"),
    base64("/branding/fonts/DejaVuSans-Bold.ttf"),
    conMembrete ? logotipoPng() : Promise.resolve(null),
  ]);
  doc.addFileToVFS("DejaVuSans.ttf", regular);
  doc.addFont("DejaVuSans.ttf", "Ventas", "normal");
  doc.addFileToVFS("DejaVuSans-Bold.ttf", negrita);
  doc.addFont("DejaVuSans-Bold.ttf", "Ventas", "bold");

  const borrador = d.tipo === "factura" && d.estado === "borrador";
  const titulo = tituloDocumento(d).toUpperCase();
  const numero = borrador ? "BORRADOR" : numeroDocumento(d);
  const conPrecios = !ocultarPrecios;
  const conTotal = !ocultarTotal;
  const hayDto = conPrecios && lineas.some((l) => l.dto1 || l.dto2 || l.dto3);
  const hayCodigo = lineas.some((l) => l.codigo);
  const general = d.regimen_iva === "general";
  let y = 0;

  const fuente = (size: number, bold = false, gris = false) => {
    doc.setFont("Ventas", bold ? "bold" : "normal");
    doc.setFontSize(size);
    if (gris) doc.setTextColor(95, 105, 115);
    else doc.setTextColor(20, 26, 34);
  };
  const texto = (v: string, x: number, py: number, size = 9, bold = false, gris = false) => { fuente(size, bold, gris); doc.text(v, x, py); };
  const aLaDerecha = (v: string, x: number, py: number, size = 9, bold = false, gris = false) => { fuente(size, bold, gris); doc.text(v, x, py, { align: "right" }); };
  const partir = (v: string, ancho: number, size = 9, bold = false): string[] => { fuente(size, bold); return doc.splitTextToSize(v, ancho) as string[]; };

  // ── Datos de la empresa (solo con membrete) ──────────────────────────────
  const emisor = config.nombre_comercial || config.razon_social || NEGOCIO.nombre;
  const datosEmisor = [
    // Con el logotipo, el nombre comercial ya se ve: la razón social va siempre debajo.
    config.razon_social && (logo || config.razon_social !== emisor) ? config.razon_social : null,
    config.nif ? `NIF ${config.nif}` : null,
    config.direccion,
    [config.cp, config.poblacion, config.provincia && config.provincia !== config.poblacion ? `(${config.provincia})` : null].filter(Boolean).join(" ") || null,
    config.telefono ? `Tel. ${config.telefono}` : null,
    [config.email, config.web].filter(Boolean).join(" · ") || null,
  ].filter((x): x is string => !!x);
  const pieEmisor = [config.razon_social || emisor, config.nif ? `NIF ${config.nif}` : null, config.registro_mercantil].filter(Boolean).join(" · ");

  // ── Cabecera de cada página (con membrete, el logotipo; en la primera, además los datos) ──
  const cabecera = (primera = false) => {
    let ye = 36;
    if (conMembrete) {
      ye = 16;
      if (logo) {
        const alto = 20;
        doc.addImage(logo.datos, "PNG", IZQ, 8, (alto * logo.ancho) / logo.alto, alto);
        ye = 33;
      } else {
        texto(emisor, IZQ, ye, 13, true);
        ye += 5.5;
      }
      if (primera) for (const l of datosEmisor) for (const p of partir(l, 88, 8)) { texto(p, IZQ, ye, 8, false, true); ye += 3.8; }
      ye = Math.max(ye, 36);
    }
    aLaDerecha(titulo, DER, 16, 15, true);
    aLaDerecha(`N.º ${numero}`, DER, 22.5, 10, true);
    aLaDerecha(`Fecha: ${fechaCorta(d.fecha)}`, DER, 27.5, 9);
    if (d.tipo === "presupuesto" && d.validez_dias) aLaDerecha(`Válido hasta el ${fechaCorta(sumarDias(d.fecha, d.validez_dias))}`, DER, 32, 8, false, true);
    if (borrador) {
      fuente(60, true);
      doc.setTextColor(232, 232, 232);
      doc.text("BORRADOR", 105, 170, { align: "center", angle: 35 });
    }
    return ye;
  };

  // ── Primera página: el cliente, arriba a la izquierda (a la derecha, con membrete) ──
  const finEmisor = cabecera(true);
  const xCli = conMembrete ? 110 : IZQ;
  const anchoCli = conMembrete ? DER - 110 : 100;
  const codigoCli = codigoCliente == null ? "" : String(codigoCliente).trim();
  const cliente = [
    codigoCli ? `Código de cliente: ${codigoCli}` : null,
    d.cliente_nif ? `NIF ${d.cliente_nif}` : null,
    d.cliente_direccion,
    [d.cliente_cp, d.cliente_poblacion, d.cliente_provincia && d.cliente_provincia !== d.cliente_poblacion ? `(${d.cliente_provincia})` : null].filter(Boolean).join(" ") || null,
    d.cliente_pais && !/^espa[ñn]a$/i.test(d.cliente_pais.trim()) ? d.cliente_pais : null,
  ].filter((x): x is string => !!x);
  const nombreCli = partir(d.cliente_nombre, anchoCli - 8, 10, true);
  const altoCli = 9 + nombreCli.length * 4.6 + cliente.reduce((t, l) => t + partir(l, anchoCli - 8, 8.5).length * 4, 0) + 2;
  const yCli = conMembrete ? 37 : 10;
  doc.setDrawColor(200, 208, 216);
  doc.setFillColor(247, 249, 251);
  doc.roundedRect(xCli, yCli, anchoCli, altoCli, 1.5, 1.5, "FD");
  texto("CLIENTE", xCli + 4, yCli + 5, 7, true, true);
  let yc = yCli + 10;
  for (const l of nombreCli) { texto(l, xCli + 4, yc, 10, true); yc += 4.6; }
  for (const l of cliente) for (const p of partir(l, anchoCli - 8, 8.5)) { texto(p, xCli + 4, yc, 8.5); yc += 4; }
  y = Math.max(39, finEmisor + 4, yCli + altoCli + 6);
  if (d.referencia) { texto(`Referencia: ${d.referencia}`, IZQ, y, 9); y += 6; }

  // ── Líneas ─────────────────────────────────────────────────────────────────
  const col = { codigo: IZQ + 1.5, desc: hayCodigo ? IZQ + 24 : IZQ + 1.5, cant: 124, precio: 146, dto: 158, iva: 170, imp: DER - 1.5 };
  // Sin precios, la cantidad pasa al borde derecho y la descripción gana el sitio.
  const xCant = !conPrecios ? col.imp : hayDto ? col.cant : col.cant + 12;
  const xPrecio = hayDto ? col.precio : col.precio + 12;
  const anchoDesc = xCant - 15 - col.desc;
  const cabeceraTabla = () => {
    doc.setFillColor(COLORES_MARCA.marino);
    doc.rect(IZQ, y - 4.5, ANCHO, 7, "F");
    doc.setFont("Ventas", "bold"); doc.setFontSize(7.5); doc.setTextColor(255, 255, 255);
    if (hayCodigo) doc.text("CÓDIGO", col.codigo, y);
    doc.text("DESCRIPCIÓN", col.desc, y);
    doc.text("CANT.", xCant, y, { align: "right" });
    if (conPrecios) {
      doc.text("PRECIO", xPrecio, y, { align: "right" });
      if (hayDto) doc.text("DTO.", col.dto, y, { align: "right" });
      doc.text("IVA", col.iva, y, { align: "right" });
      doc.text("IMPORTE", col.imp, y, { align: "right" });
    }
    y += 7;
  };
  const paginaNueva = (conTabla: boolean) => {
    doc.addPage();
    y = cabecera() + 4;
    if (conTabla) cabeceraTabla();
  };
  cabeceraTabla();
  for (const l of lineas) {
    const m = medidas(l);
    const desc = partir(l.descripcion + (m ? `\nMedidas: ${m}` : ""), anchoDesc, 8.5);
    const alto = Math.max(desc.length * 3.9, 3.9) + 2.6;
    // Una descripción más alta que la página se parte; lo normal es saltar entera.
    if (y + Math.min(alto, 60) > LIMITE) paginaNueva(true);
    const soloTexto = l.cantidad === 0 && l.precio === 0 && l.importe === 0;
    if (hayCodigo && l.codigo) texto(l.codigo, col.codigo, y, 7.5, false, true);
    if (!soloTexto) {
      aLaDerecha(cantidad(l.cantidad), xCant, y, 8.5);
    }
    if (!soloTexto && conPrecios) {
      // Precios con más de dos decimales (p. ej. 19,1234 €/m²) se enseñan enteros.
      aLaDerecha(Math.abs(l.precio * 100 - Math.round(l.precio * 100)) > 1e-6 ? cantidad(l.precio, 4) : importe(l.precio), xPrecio, y, 8.5);
      if (hayDto) aLaDerecha([l.dto1, l.dto2, l.dto3].filter((x) => x).map((x) => cantidad(x, 2)).join("+") || "", col.dto, y, 8);
      aLaDerecha(general ? `${cantidad(l.iva_pct, 2)} %` : "—", col.iva, y, 8);
      aLaDerecha(importe(l.importe), col.imp, y, 8.5);
    }
    let yl = y;
    for (const p of desc) {
      if (yl > LIMITE) { paginaNueva(true); yl = y; }
      texto(p, col.desc, yl, 8.5);
      yl += 3.9;
    }
    doc.setDrawColor(226, 231, 236);
    doc.line(IZQ, yl - 2.4, DER, yl - 2.4);
    y = yl + 2.2;
  }
  if (lineas.length === 0) { texto("(Sin líneas)", col.desc, y, 8.5, false, true); y += 6; }

  // ── Totales ────────────────────────────────────────────────────────────────
  const hayRecargo = d.cuota_recargo !== 0;
  const filasResumen: [string, string, boolean][] = [];
  if (d.descuento_pct || d.pronto_pago_pct) {
    filasResumen.push(["Importe bruto", euros(d.neto), false]);
    const dto = d.desglose.reduce((t, g) => t + g.descuento, 0);
    const pp = d.desglose.reduce((t, g) => t + g.pronto_pago, 0);
    if (dto) filasResumen.push([`Descuento ${cantidad(d.descuento_pct, 2)} %`, euros(-dto), false]);
    if (pp) filasResumen.push([`Pronto pago ${cantidad(d.pronto_pago_pct, 2)} %`, euros(-pp), false]);
  }
  filasResumen.push(["Base imponible", euros(d.base_imponible), false]);
  if (general) filasResumen.push(["IVA", euros(d.cuota_iva), false]);
  if (hayRecargo) filasResumen.push(["Recargo de equivalencia", euros(d.cuota_recargo), false]);
  if (d.retencion_importe) filasResumen.push([`Retención IRPF ${cantidad(d.retencion_pct, 2)} %`, euros(-d.retencion_importe), false]);
  filasResumen.push(["TOTAL", euros(d.total), true]);
  const altoTotales = Math.max(filasResumen.length * 5.2 + 6, general ? d.desglose.length * 4.6 + 12 : 0);
  if (conTotal) {
    if (y + altoTotales + 4 > LIMITE) paginaNueva(false);
    y += 3;
    const yTot = y;
    // Desglose por tipo de IVA, a la izquierda.
    if (general && d.desglose.length > 0) {
      const cx = hayRecargo ? [IZQ + 26, IZQ + 40, IZQ + 62, IZQ + 76, IZQ + 96] : [IZQ + 26, IZQ + 42, IZQ + 66];
      doc.setFont("Ventas", "bold"); doc.setFontSize(7); doc.setTextColor(95, 105, 115);
      doc.text("BASE", cx[0], y, { align: "right" });
      doc.text("% IVA", cx[1], y, { align: "right" });
      doc.text("CUOTA", cx[2], y, { align: "right" });
      if (hayRecargo) { doc.text("% R.E.", cx[3], y, { align: "right" }); doc.text("RECARGO", cx[4], y, { align: "right" }); }
      let yd = y + 4.6;
      for (const g of d.desglose) {
        aLaDerecha(importe(g.base), cx[0], yd, 8.5);
        aLaDerecha(cantidad(g.iva_pct, 2), cx[1], yd, 8.5);
        aLaDerecha(importe(g.cuota), cx[2], yd, 8.5);
        if (hayRecargo) { aLaDerecha(cantidad(g.recargo_pct, 2), cx[3], yd, 8.5); aLaDerecha(importe(g.recargo), cx[4], yd, 8.5); }
        yd += 4.6;
      }
    }
    const xEt = 128;
    for (const [etiqueta, valor, fuerte] of filasResumen) {
      if (fuerte) {
        doc.setFillColor(COLORES_MARCA.marino);
        doc.rect(xEt - 3, y - 4.6, DER - xEt + 3, 7.4, "F");
        doc.setFont("Ventas", "bold"); doc.setFontSize(11); doc.setTextColor(255, 255, 255);
        doc.text(etiqueta, xEt, y + 0.4);
        doc.text(valor, DER - 1.5, y + 0.4, { align: "right" });
        y += 8;
      } else {
        texto(etiqueta, xEt, y, 9);
        aLaDerecha(valor, DER - 1.5, y, 9);
        y += 5.2;
      }
    }
    y = Math.max(y, yTot + (general ? d.desglose.length * 4.6 + 8 : 0)) + 4;
  } else {
    y += 4;
  }

  // ── Pie: menciones, pago y observaciones ───────────────────────────────────
  const bloque = (cabeza: string, cuerpo: string) => {
    const partes = partir(cuerpo, ANCHO, 8.5);
    if (y + 5 + Math.min(partes.length, 6) * 4 > LIMITE) paginaNueva(false);
    texto(cabeza.toUpperCase(), IZQ, y, 7, true, true);
    y += 4.2;
    for (const p of partes) {
      if (y > LIMITE) paginaNueva(false);
      texto(p, IZQ, y, 8.5);
      y += 4;
    }
    y += 2.5;
  };
  if (rectificada) {
    bloque("Factura rectificativa", `Rectifica la factura ${numeroDocumento(rectificada)} del ${fechaCorta(rectificada.fecha)}.${d.motivo_rectificacion ? ` Motivo: ${d.motivo_rectificacion}` : ""}`);
  }
  const leyenda = REGIMENES_IVA.find((r) => r.valor === d.regimen_iva)?.leyenda;
  if (leyenda) bloque("IVA", leyenda);
  if (d.tipo !== "albaran" || formaPago) {
    const pago: string[] = [];
    if (formaPago) pago.push(formaPago.descripcion);
    if (d.vencimientos.length && conTotal) pago.push(`Vencimientos: ${d.vencimientos.map((v) => `${fechaCorta(v.fecha)} (${euros(v.importe)})`).join(", ")}`);
    if (config.iban && d.tipo !== "albaran" && !formaPago?.efectivo) pago.push(`Cuenta para el pago: ${config.iban.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim()}`);
    if (pago.length) bloque("Forma de pago", pago.join("\n"));
  }
  if (d.observaciones && !ocultarObservaciones) bloque("Observaciones", d.observaciones);
  const pie = d.tipo === "presupuesto" ? config.pie_presupuesto : d.tipo === "albaran" ? config.pie_albaran : config.pie_factura;
  if (pie) bloque("Condiciones", pie);
  // El albarán sin precios va sin «Recibí conforme».
  if (d.tipo === "albaran" && conPrecios) {
    if (y + 22 > LIMITE) paginaNueva(false);
    y += 4;
    texto("Recibí conforme (firma y fecha):", IZQ, y, 8.5, false, true);
    doc.setDrawColor(160, 170, 180);
    doc.line(IZQ, y + 14, IZQ + 70, y + 14);
  }

  // ── Pie de cada página ─────────────────────────────────────────────────────
  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    doc.setDrawColor(210, 216, 222);
    doc.line(IZQ, 282, DER, 282);
    if (conMembrete && pieEmisor) texto(pieEmisor.slice(0, 150), IZQ, 286.5, 6.5, false, true);
    aLaDerecha(`${titulo.charAt(0)}${titulo.slice(1).toLowerCase()} ${numero} · Página ${i} de ${paginas}`, DER, 290.5, 6.5, false, true);
  }
  doc.setProperties({ title: `${tituloDocumento(d)} ${numero}`, ...(conMembrete ? { author: config.razon_social || emisor } : {}) });
  return doc;
}

export async function descargarPdfDocumento(datos: DatosPdf): Promise<void> {
  const doc = await crearPdfDocumento(datos);
  doc.save(nombreArchivo(datos.documento));
}

/** Abre el PDF en otra pestaña (para verlo o imprimirlo sin descargarlo). */
export async function abrirPdfDocumento(datos: DatosPdf): Promise<void> {
  const doc = await crearPdfDocumento(datos);
  const url = URL.createObjectURL(doc.output("blob"));
  const ventana = window.open(url, "_blank", "noopener");
  if (!ventana) doc.save(nombreArchivo(datos.documento));
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
