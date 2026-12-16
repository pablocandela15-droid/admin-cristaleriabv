// ============================================================================
//  ContaGlass: tipos de las tablas conta_* (migración 20261210200000_contaglass)
// ----------------------------------------------------------------------------
//  ContaGlass es la contabilidad del panel, el sustituto de ContaSOL: plan de
//  cuentas, diario, libros de IVA y el enlace con FactuGlass (las facturas
//  emitidas y sus cobros pasan a la contabilidad como asientos, igual que
//  Factusol con ContaSOL). Estructura de ContaSOL y decisiones:
//  docs/CONTAGLASS-CONTASOL.md.
// ============================================================================

export type DesgloseEnlace = "ninguno" | "familia" | "articulo";

export interface ConfigConta {
  /** Dígitos de las cuentas auxiliares (las que admiten apuntes). */
  digitos: number;
  /** Al traspasar una factura, apuntarla también en el libro de IVA repercutido. */
  enlace_iva: boolean;
  /** Las ventas, a una sola cuenta o repartidas por la cuenta de la familia o del artículo. */
  enlace_desglose: DesgloseEnlace;
  raiz_clientes: string;
  cuenta_ventas: string;
  cuenta_devoluciones: string | null;
  cuenta_iva_repercutido: string;
  cuenta_recargo_repercutido: string | null;
  cuenta_retenciones: string;
  cuenta_caja: string;
  cuenta_banco: string;
  texto_factura: string;
  texto_cobro: string;
  concepto_con_nombre: boolean;
  // Facturas recibidas (migración 20261216200000_conta_traer_facturas). Opcionales: sin ella no vienen.
  raiz_proveedores?: string;
  raiz_acreedores?: string;
  cuenta_compras?: string;
  cuenta_iva_soportado?: string;
  cuenta_retenciones_practicadas?: string;
  texto_factura_recibida?: string;
}

export const CONFIG_CONTA_POR_DEFECTO: ConfigConta = {
  digitos: 8, enlace_iva: true, enlace_desglose: "ninguno", raiz_clientes: "430", cuenta_ventas: "700", cuenta_devoluciones: null,
  cuenta_iva_repercutido: "477", cuenta_recargo_repercutido: null, cuenta_retenciones: "473", cuenta_caja: "570", cuenta_banco: "572",
  texto_factura: "N/ Fra.", texto_cobro: "Cobro N/ Fra.", concepto_con_nombre: true,
};

export interface EjercicioConta {
  ejercicio: number; inicio: string; fin: string; cerrado: boolean;
  /** Debe menos haber de todos sus apuntes: distinto de cero solo con asientos importados que ya no cuadraban. */
  descuadre?: number;
}

export type OrigenCuenta = "panel" | "plan" | "factuglass" | "contasol";
export interface CuentaConta {
  codigo: string;
  descripcion: string;
  auxiliar: boolean;
  nif: string | null;
  direccion: string | null;
  cp: string | null;
  poblacion: string | null;
  provincia: string | null;
  telefono: string | null;
  email: string | null;
  cliente_id: string | null;
  observaciones: string | null;
  origen: OrigenCuenta;
}

export type TipoAsiento = "normal" | "apertura" | "regularizacion" | "cierre";
export const TIPOS_ASIENTO: { valor: TipoAsiento; etiqueta: string }[] = [
  { valor: "normal", etiqueta: "Normal" }, { valor: "apertura", etiqueta: "Apertura" },
  { valor: "regularizacion", etiqueta: "Regularización" }, { valor: "cierre", etiqueta: "Cierre" },
];
export type OrigenAsiento = "manual" | "factuglass" | "contasol" | "facturas";

export interface AsientoConta {
  id: string;
  ejercicio: number;
  diario: number;
  numero: number;
  fecha: string;
  concepto: string;
  tipo: TipoAsiento;
  origen: OrigenAsiento;
  ventas_documento_id: string | null;
  ventas_cobro_id: string | null;
  importe: number;
}

export interface ApunteConta {
  id: string;
  asiento_id: string;
  orden: number;
  fecha: string;
  cuenta: string;
  concepto: string;
  documento: string | null;
  debe: number;
  haber: number;
  contrapartida: string | null;
  punteado: boolean;
}

export type LibroIva = "repercutido" | "soportado";
export type TipoOperacionIva = "interior" | "intracomunitaria" | "exportacion" | "importacion" | "inversion_sujeto_pasivo" | "exenta" | "no_sujeta";
export const TIPOS_OPERACION_IVA: { valor: TipoOperacionIva; etiqueta: string }[] = [
  { valor: "interior", etiqueta: "Interior" }, { valor: "intracomunitaria", etiqueta: "Intracomunitaria" }, { valor: "exportacion", etiqueta: "Exportación" },
  { valor: "importacion", etiqueta: "Importación" }, { valor: "inversion_sujeto_pasivo", etiqueta: "Inversión del sujeto pasivo" },
  { valor: "exenta", etiqueta: "Exenta" }, { valor: "no_sujeta", etiqueta: "No sujeta" },
];

export interface LineaIva { base: number; iva_pct: number; cuota: number; recargo_pct: number; recargo: number }

export interface RegistroIva {
  id: string;
  libro: LibroIva;
  ejercicio: number;
  numero: number;
  fecha: string;
  fecha_operacion: string | null;
  cuenta: string | null;
  nombre: string;
  nif: string | null;
  factura: string | null;
  tipo_operacion: TipoOperacionIva;
  lineas: LineaIva[];
  base: number;
  cuota: number;
  recargo: number;
  retencion_pct: number;
  retencion: number;
  total: number;
  deducible: boolean;
  bien_inversion: boolean;
  en_347: boolean;
  asiento_id: string | null;
  origen: OrigenAsiento;
}

/** Lo que se manda a `conta_guardar_asiento`. */
export interface ApunteEntrada { cuenta: string; concepto: string; documento?: string | null; debe: number; haber: number; contrapartida?: string | null }
export interface IvaEntrada {
  libro: LibroIva; cuenta: string | null; nombre: string; nif: string | null; factura: string | null; tipo_operacion: TipoOperacionIva;
  lineas: { base: number; iva_pct: number; recargo_pct: number }[]; retencion_pct: number; deducible: boolean; bien_inversion: boolean; en_347: boolean;
}
export interface AsientoEntrada {
  fecha: string;
  concepto: string;
  tipo: TipoAsiento;
  apuntes: ApunteEntrada[];
  /** `undefined` deja el registro de IVA como esté; `null` lo quita. */
  iva?: IvaEntrada | null;
}

export interface ResumenConta {
  ejercicio: number | null;
  ejercicios: EjercicioConta[];
  cuentas: number;
  asientos: number;
  iva_repercutido: number;
  iva_soportado: number;
  descuadre: number;
  facturas_sin_traspasar: number;
  cobros_sin_traspasar: number;
}

export interface FilaBalance { cuenta: string; descripcion: string | null; debe: number; haber: number; saldo: number }
export interface ApunteMayor {
  id: string; asiento_id: string; numero: number; fecha: string; orden: number; cuenta: string; concepto: string; documento: string | null;
  debe: number; haber: number; punteado: boolean;
}
export interface Mayor { saldo_anterior: number; apuntes: ApunteMayor[] }

export interface OmitidoTraspaso { tipo: string; documento: string; motivo: string }
export interface ResultadoTraspaso { facturas: number; cobros: number; omitidos: OmitidoTraspaso[] }

export const ORIGEN_ASIENTO: Record<OrigenAsiento, string> = { manual: "A mano", factuglass: "FactuGlass", contasol: "ContaSOL", facturas: "Facturas de proveedor" };

// ─── «Traer facturas» (migración 20261216200000_conta_traer_facturas) ───────
export type TipoPendiente = "recibidas" | "emitidas";
/** De dónde sale la cuenta propuesta: la usada la última vez, la más usada antes, la de la IA o la de Ajustes. */
export type OrigenPropuesta = "aprendida" | "historial" | "ia" | "ajustes";
export const ORIGEN_PROPUESTA: Record<OrigenPropuesta, string> = { aprendida: "Aprendida", historial: "Historial", ia: "IA", ajustes: "Ajustes" };

export interface FacturaPendiente {
  /** id de la factura: número (recibidas) o uuid (emitidas), en texto. */
  id: string;
  fecha: string;
  numero: string;
  tercero: string;
  nif: string | null;
  base: number;
  iva: number;
  retencion: number;
  total: number;
  verificada: boolean;
  /** Recibidas: ya está en el libro de IVA soportado (llegó de ContaSOL con el mismo número y NIF). */
  ya_contabilizada: boolean;
  importada?: boolean;
  /** La cuenta del proveedor o cliente, si ya tiene; si no, se crea con raiz_tercero al contabilizar. */
  cuenta_tercero: string | null;
  cuenta_tercero_nombre: string | null;
  tercero_nuevo: boolean;
  raiz_tercero: string;
  /** Recibidas: cuenta de gasto (6xx) o inmovilizado (2xx). */
  cuenta_gasto?: string | null;
  cuenta_gasto_nombre?: string | null;
  /** Emitidas: cuenta de ventas (7xx); null = las de Ajustes. */
  cuenta_ventas?: string | null;
  cuenta_ventas_nombre?: string | null;
  origen_propuesta: OrigenPropuesta;
  motivo: string;
  resumen: string | null;
}

export interface FacturaAContabilizar {
  tipo: "recibida" | "emitida";
  id: string;
  cuenta_tercero?: string | null;
  cuenta_gasto?: string | null;
  cuenta_ventas?: string | null;
}

export interface ResultadoContabilizar { facturas: number; omitidos: { tipo: string; documento: string; motivo: string }[] }
