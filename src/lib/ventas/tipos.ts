// ============================================================================
//  Ventas (migración 20261210100000_ventas): tipos de artículos, documentos
//  (presupuesto, albarán, factura), cobros y ajustes
// ============================================================================
import type { Cliente } from "@/lib/proyectos/tipos";

export type TipoDocumento = "presupuesto" | "albaran" | "factura";
export type RegimenIva = "general" | "exento" | "intracomunitario" | "exportacion" | "inversion_sujeto_pasivo";
export type IvaTipo = "general" | "reducido" | "superreducido" | "exento";
export type EstadoCobro = "pendiente" | "parcial" | "cobrada" | "devuelta";
export type OrigenDato = "panel" | "factusol";

export const TIPOS_DOCUMENTO: TipoDocumento[] = ["presupuesto", "albaran", "factura"];

export const NOMBRE_TIPO: Record<TipoDocumento, { uno: string; varios: string; articulo: string }> = {
  presupuesto: { uno: "Presupuesto", varios: "Presupuestos", articulo: "el presupuesto" },
  albaran: { uno: "Albarán", varios: "Albaranes", articulo: "el albarán" },
  factura: { uno: "Factura", varios: "Facturas", articulo: "la factura" },
};

export const REGIMENES_IVA: { valor: RegimenIva; etiqueta: string; leyenda: string }[] = [
  { valor: "general", etiqueta: "Con IVA", leyenda: "" },
  { valor: "exento", etiqueta: "Exento de IVA", leyenda: "Operación exenta de IVA." },
  { valor: "intracomunitario", etiqueta: "Intracomunitario", leyenda: "Operación intracomunitaria exenta de IVA (art. 25 de la Ley 37/1992)." },
  { valor: "exportacion", etiqueta: "Exportación", leyenda: "Exportación exenta de IVA (art. 21 de la Ley 37/1992)." },
  { valor: "inversion_sujeto_pasivo", etiqueta: "Inversión del sujeto pasivo", leyenda: "Inversión del sujeto pasivo (art. 84.Uno.2.º de la Ley 37/1992)." },
];

export const ESTADOS: Record<TipoDocumento, { valor: string; etiqueta: string }[]> = {
  presupuesto: [
    { valor: "pendiente", etiqueta: "Pendiente" },
    { valor: "enviado", etiqueta: "Enviado" },
    { valor: "aceptado", etiqueta: "Aceptado" },
    { valor: "rechazado", etiqueta: "Rechazado" },
  ],
  albaran: [
    { valor: "pendiente", etiqueta: "Pendiente de facturar" },
    { valor: "facturado", etiqueta: "Facturado" },
  ],
  factura: [
    { valor: "borrador", etiqueta: "Borrador" },
    { valor: "emitida", etiqueta: "Emitida" },
    { valor: "anulada", etiqueta: "Anulada" },
  ],
};

export const ESTADOS_COBRO: Record<EstadoCobro, string> = {
  pendiente: "Sin cobrar",
  parcial: "Cobro parcial",
  cobrada: "Cobrada",
  devuelta: "Devuelta",
};

export interface ConfigVentas {
  razon_social: string | null;
  nombre_comercial: string | null;
  nif: string | null;
  direccion: string | null;
  cp: string | null;
  poblacion: string | null;
  provincia: string | null;
  telefono: string | null;
  email: string | null;
  web: string | null;
  registro_mercantil: string | null;
  iban: string | null;
  iva_general: number;
  iva_reducido: number;
  iva_superreducido: number;
  recargo_general: number;
  recargo_reducido: number;
  recargo_superreducido: number;
  serie_presupuesto: string;
  serie_albaran: string;
  serie_factura: string;
  serie_rectificativa: string;
  validez_presupuesto_dias: number;
  pie_presupuesto: string | null;
  pie_albaran: string | null;
  pie_factura: string | null;
}

export const CONFIG_VENTAS_POR_DEFECTO: ConfigVentas = {
  razon_social: null, nombre_comercial: null, nif: null, direccion: null, cp: null, poblacion: null, provincia: null,
  telefono: null, email: null, web: null, registro_mercantil: null, iban: null,
  iva_general: 21, iva_reducido: 10, iva_superreducido: 4,
  recargo_general: 5.2, recargo_reducido: 1.4, recargo_superreducido: 0.5,
  serie_presupuesto: "A", serie_albaran: "A", serie_factura: "A", serie_rectificativa: "R",
  validez_presupuesto_dias: 30, pie_presupuesto: null, pie_albaran: null, pie_factura: null,
};

export interface FormaPago {
  id: string;
  codigo: string;
  descripcion: string;
  /** Días de cada vencimiento desde la fecha del documento. Vacío = al contado. */
  dias: number[];
  efectivo: boolean;
  activo: boolean;
  origen: OrigenDato;
  /** Cuenta de caja o banco de ContaGlass contra la que se apuntan sus cobros (migración de ContaGlass). */
  cuenta_cobro?: string | null;
}

export interface Familia {
  id: string;
  codigo: string;
  descripcion: string;
  origen: OrigenDato;
  /** Cuenta de ventas de ContaGlass de los artículos de esta familia (migración de ContaGlass). */
  cuenta_ventas?: string | null;
}

export interface Articulo {
  id: string;
  codigo: string;
  descripcion: string;
  descripcion_larga: string | null;
  familia_id: string | null;
  iva_tipo: IvaTipo;
  coste: number;
  precio: number;
  unidad: string;
  referencia_proveedor: string | null;
  proveedor_id: number | null;
  codigo_barras: string | null;
  controla_stock: boolean;
  stock: number;
  ubicacion: string | null;
  observaciones: string | null;
  activo: boolean;
  origen: OrigenDato;
  /** Cuenta de ventas de ContaGlass de este artículo (migración de ContaGlass). */
  cuenta_ventas?: string | null;
}

/** Cliente con los datos fiscales que añade Ventas. */
export interface ClienteVentas extends Cliente {
  codigo: number | null;
  nombre_comercial: string | null;
  cp: string | null;
  provincia: string | null;
  pais: string | null;
  movil: string | null;
  contacto: string | null;
  forma_pago_id: string | null;
  regimen_iva: RegimenIva;
  recargo_equivalencia: boolean;
  retencion_pct: number;
  descuento_pct: number;
  iban: string | null;
  en_proyectos: boolean;
  importado_de: "factusol" | null;
  /** Cuenta del cliente en ContaGlass (4300…); vacía, la crea el traspaso (migración de ContaGlass). */
  cuenta_contable?: string | null;
}

export interface GrupoIva {
  iva_pct: number;
  neto: number;
  descuento: number;
  pronto_pago: number;
  base: number;
  cuota: number;
  recargo_pct: number;
  recargo: number;
}

export interface Vencimiento {
  fecha: string;
  importe: number;
}

export interface DocumentoVenta {
  id: string;
  tipo: TipoDocumento;
  serie: string;
  ejercicio: number;
  numero: number | null;
  fecha: string;
  estado: string;
  cliente_id: string | null;
  cliente_nombre: string;
  cliente_nif: string | null;
  cliente_direccion: string | null;
  cliente_cp: string | null;
  cliente_poblacion: string | null;
  cliente_provincia: string | null;
  cliente_pais: string | null;
  cliente_telefono: string | null;
  cliente_email: string | null;
  regimen_iva: RegimenIva;
  recargo_equivalencia: boolean;
  descuento_pct: number;
  pronto_pago_pct: number;
  retencion_pct: number;
  neto: number;
  base_imponible: number;
  cuota_iva: number;
  cuota_recargo: number;
  retencion_importe: number;
  total: number;
  desglose: GrupoIva[];
  forma_pago_id: string | null;
  vencimientos: Vencimiento[];
  referencia: string | null;
  observaciones: string | null;
  notas_privadas: string | null;
  validez_dias: number | null;
  rectifica_id: string | null;
  motivo_rectificacion: string | null;
  proyecto_id: string | null;
  cobrado: number;
  estado_cobro: EstadoCobro;
  origen: OrigenDato;
  emitida_en: string | null;
  creado_en: string;
  actualizado_en: string;
}

export interface LineaVenta {
  id?: string;
  documento_id?: string;
  posicion: number;
  articulo_id: string | null;
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  alto: number | null;
  ancho: number | null;
  precio: number;
  dto1: number;
  dto2: number;
  dto3: number;
  iva_pct: number;
  coste: number;
  importe: number;
}

export interface CobroVenta {
  id: string;
  documento_id: string;
  fecha: string;
  importe: number;
  concepto: string | null;
  forma_pago_id: string | null;
  origen: OrigenDato;
  creado_en: string;
}

export interface ResumenVentas {
  presupuestos_pendientes: number;
  albaranes_pendientes: number;
  facturas_borrador: number;
  pendiente_cobro: number;
  facturas_pendientes_cobro: number;
  ejercicios: number[];
}

/**
 * ¿Se puede editar el documento? Todo menos los presupuestos de Factusol. Las facturas emitidas también (conservan su
 * número y su fecha; si están en ContaGlass, la base rehace su asiento) y lo de Factusol retocado no lo pisa una nueva importación.
 */
export const documentoAbierto = (d: Pick<DocumentoVenta, "tipo" | "estado" | "origen">): boolean =>
  !(d.origen === "factusol" && d.tipo === "presupuesto");

/** Número como se enseña: «A-2026-0001» (panel), «1-000123» (Factusol, como lo imprimía) o «Borrador». */
export function numeroDocumento(d: Pick<DocumentoVenta, "serie" | "ejercicio" | "numero" | "origen">): string {
  if (d.numero == null) return "Borrador";
  if (d.origen === "factusol") return `${d.serie}-${String(d.numero).padStart(6, "0")}`;
  return `${d.serie}-${d.ejercicio}-${String(d.numero).padStart(4, "0")}`;
}

export const etiquetaEstado = (tipo: TipoDocumento, estado: string): string =>
  ESTADOS[tipo].find((e) => e.valor === estado)?.etiqueta ?? estado;
