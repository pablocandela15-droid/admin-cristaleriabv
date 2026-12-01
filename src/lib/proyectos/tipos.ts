// ============================================================================
//  Proyectos (migración 20261201100000_proyectos): tipos, estados y partidas
// ============================================================================

export type CategoriaMo = "oficial" | "peon" | "aprendiz";
export type Complejidad = "sencillo" | "medio" | "complejo";
export type TipoLinea = "material" | "mano_obra" | "desplazamiento" | "otro";
export type IvaPct = 0 | 10 | 21;

export interface ConfigProyectos {
  mano_obra: Record<CategoriaMo, { coste: number; venta: number }>;
  euros_cada_10km: number;
  multiplicador_minimo: number;
  material_general_pct: number;
  cobro_presupuesto: Record<Complejidad, number>;
  validez_dias: number;
}

export const CONFIG_POR_DEFECTO: ConfigProyectos = {
  mano_obra: { oficial: { coste: 22, venta: 30 }, peon: { coste: 15, venta: 20 }, aprendiz: { coste: 10, venta: 15 } },
  euros_cada_10km: 10,
  multiplicador_minimo: 2,
  material_general_pct: 3,
  cobro_presupuesto: { sencillo: 20, medio: 50, complejo: 80 },
  validez_dias: 30,
};

export type TipoCliente = "particular" | "constructora" | "administrador_fincas" | "interiorista" | "comunidad" | "empresa" | "otro";

export interface Cliente {
  id: string;
  nombre: string;
  nif: string | null;
  telefono: string | null;
  email: string | null;
  direccion: string | null;
  poblacion: string | null;
  tipo: TipoCliente;
  que_hace: string | null;
  condiciones_pago: string | null;
  origen: "web" | "recomendacion" | "recurrente" | "otro" | null;
  descuentos: Record<string, number>;
  cobra_visita: boolean;
  notas: string | null;
  activo: boolean;
  creado_en: string;
}

export type EstadoProyecto =
  | "iniciado" | "cliente" | "medicion" | "presupuestos_proveedor" | "eleccion_proveedor" | "presupuesto" | "precio"
  | "presupuesto_pasado" | "esperando_material" | "en_curso" | "instalacion" | "finalizado" | "cobrado" | "perdido";

export interface Proyecto {
  id: string;
  numero: string;
  nombre: string;
  cliente_id: string;
  tipo_trabajo: string | null;
  direccion: string | null;
  poblacion: string | null;
  distancia_km: number;
  estado: EstadoProyecto;
  estado_en: string;
  motivo_perdido: string | null;
  fecha_alta: string;
  fecha_visita: string | null;
  fecha_entrega: string | null;
  fecha_fin: string | null;
  responsable: string | null;
  notas: string | null;
  complejidad: Complejidad | null;
  visita_cobrada: number;
  visita_iva_pct: IvaPct;
  viajes_reales: number;
  validez_dias: number;
  creado_en: string;
  actualizado_en: string;
}

export interface LineaProyecto {
  id: string;
  proyecto_id: string;
  orden: number;
  tipo: TipoLinea;
  partida: string;
  categoria_mo: CategoriaMo | null;
  descripcion: string;
  proveedor_id: number | null;
  cantidad: number;
  unidad: string;
  coste_unitario: number;
  precio_unitario: number;
  descuento_pct: number;
  iva_pct: IvaPct;
  motivo_iva: string | null;
  pendiente: boolean;
}

export interface HoraProyecto {
  id: string;
  proyecto_id: string;
  categoria_mo: CategoriaMo;
  horas: number;
  fecha: string;
  nota: string | null;
}

export interface FacturaProyecto {
  asignacion_id: string;
  factura_id: number;
  numero_documento: string;
  fecha: string;
  proveedor: string | null;
  subtotal: number | null;
  total: number | null;
  importe: number | null;
  importe_proyecto: number;
  nota: string | null;
  compartida: boolean;
}

export interface FacturaBuscada {
  factura_id: number;
  numero_documento: string;
  fecha: string;
  proveedor: string | null;
  subtotal: number | null;
  total: number | null;
  asignada: number;
  proyectos: string[];
  stock: boolean;
}

// ─── Estados ────────────────────────────────────────────────────────────────
export type ColumnaTablero = "futuros" | "en_curso" | "hechos" | "perdidos";

export const ESTADOS: { valor: EstadoProyecto; etiqueta: string; columna: ColumnaTablero }[] = [
  { valor: "iniciado", etiqueta: "Proyecto iniciado", columna: "futuros" },
  { valor: "cliente", etiqueta: "Selección de cliente", columna: "futuros" },
  { valor: "medicion", etiqueta: "Medir y planear", columna: "futuros" },
  { valor: "presupuestos_proveedor", etiqueta: "Presupuestos de proveedores", columna: "futuros" },
  { valor: "eleccion_proveedor", etiqueta: "Elegir proveedor", columna: "futuros" },
  { valor: "presupuesto", etiqueta: "Presupuesto", columna: "futuros" },
  { valor: "precio", etiqueta: "Descuento y precio", columna: "futuros" },
  { valor: "presupuesto_pasado", etiqueta: "Presupuesto pasado", columna: "futuros" },
  { valor: "esperando_material", etiqueta: "Esperando material", columna: "en_curso" },
  { valor: "en_curso", etiqueta: "Trabajo en curso", columna: "en_curso" },
  { valor: "instalacion", etiqueta: "Instalación", columna: "en_curso" },
  { valor: "finalizado", etiqueta: "Finalizado", columna: "hechos" },
  { valor: "cobrado", etiqueta: "Cobrado", columna: "hechos" },
  { valor: "perdido", etiqueta: "Perdido", columna: "perdidos" },
];

export const etiquetaEstado = (e: EstadoProyecto): string => ESTADOS.find((x) => x.valor === e)?.etiqueta ?? e;
export const columnaEstado = (e: EstadoProyecto): ColumnaTablero => ESTADOS.find((x) => x.valor === e)?.columna ?? "futuros";
/** Paso del flujo (1..13); Perdido no tiene paso. */
export const pasoEstado = (e: EstadoProyecto): number | null => (e === "perdido" ? null : ESTADOS.findIndex((x) => x.valor === e) + 1);
export const TOTAL_PASOS = ESTADOS.length - 1;

export const COLUMNAS: { valor: ColumnaTablero; etiqueta: string }[] = [
  { valor: "futuros", etiqueta: "Futuros" },
  { valor: "en_curso", etiqueta: "En curso" },
  { valor: "hechos", etiqueta: "Hechos" },
  { valor: "perdidos", etiqueta: "Perdidos" },
];

// ─── Partidas (para el descuento del cliente) y tipos de trabajo ────────────
export const PARTIDAS: { valor: string; etiqueta: string }[] = [
  { valor: "vidrio", etiqueta: "Vidrio" },
  { valor: "aluminio", etiqueta: "Aluminio" },
  { valor: "mamparas", etiqueta: "Mamparas" },
  { valor: "espejos", etiqueta: "Espejos" },
  { valor: "cerramientos", etiqueta: "Cerramientos" },
  { valor: "barandillas", etiqueta: "Barandillas" },
  { valor: "armarios", etiqueta: "Armarios" },
  { valor: "otros", etiqueta: "Otros" },
  { valor: "mano_obra", etiqueta: "Mano de obra" },
  { valor: "desplazamiento", etiqueta: "Desplazamiento" },
];
export const etiquetaPartida = (p: string): string => PARTIDAS.find((x) => x.valor === p)?.etiqueta ?? p;
export const TIPOS_TRABAJO = PARTIDAS.filter((p) => p.valor !== "mano_obra" && p.valor !== "desplazamiento");

export const CATEGORIAS_MO: { valor: CategoriaMo; etiqueta: string }[] = [
  { valor: "oficial", etiqueta: "Oficial" },
  { valor: "peon", etiqueta: "Peón" },
  { valor: "aprendiz", etiqueta: "Aprendiz" },
];
export const etiquetaMo = (c: CategoriaMo): string => CATEGORIAS_MO.find((x) => x.valor === c)?.etiqueta ?? c;

export const TIPOS_CLIENTE: { valor: TipoCliente; etiqueta: string }[] = [
  { valor: "particular", etiqueta: "Particular" },
  { valor: "constructora", etiqueta: "Constructora" },
  { valor: "administrador_fincas", etiqueta: "Administrador de fincas" },
  { valor: "interiorista", etiqueta: "Interiorista" },
  { valor: "comunidad", etiqueta: "Comunidad" },
  { valor: "empresa", etiqueta: "Empresa" },
  { valor: "otro", etiqueta: "Otro" },
];
export const etiquetaTipoCliente = (t: TipoCliente): string => TIPOS_CLIENTE.find((x) => x.valor === t)?.etiqueta ?? t;

export const COMPLEJIDADES: { valor: Complejidad; etiqueta: string }[] = [
  { valor: "sencillo", etiqueta: "Sencillo" },
  { valor: "medio", etiqueta: "Medio" },
  { valor: "complejo", etiqueta: "Complejo" },
];

export const TIPOS_IVA: { valor: IvaPct; etiqueta: string }[] = [
  { valor: 21, etiqueta: "21 %" },
  { valor: 10, etiqueta: "10 % (reforma de vivienda)" },
  { valor: 0, etiqueta: "0 % (inversión del sujeto pasivo)" },
];
export const MOTIVO_ISP_POR_DEFECTO = "Inversión del sujeto pasivo (art. 84.Uno.2.f de la Ley 37/1992 del IVA)";

// ─── Presupuestos de proveedores (migración 20261201120000) ─────────────────
export interface LineaProveedor {
  ref?: string | null;
  descripcion: string;
  cantidad?: number | null;
  unidad?: string | null;
  importe?: number | null;
}

export interface PresupuestoProveedor {
  id: string;
  proyecto_id: string;
  proveedor_id: number;
  partida: string;
  numero: string | null;
  fecha: string | null;
  validez_dias: number | null;
  condiciones: string | null;
  base: number;
  iva_pct: number;
  total: number | null;
  lineas: LineaProveedor[];
  elegido: boolean;
  notas: string | null;
  creado_en: string;
}
