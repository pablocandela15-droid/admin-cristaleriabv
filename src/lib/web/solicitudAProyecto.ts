// ============================================================================
//  Web › Presupuestos › «Pasar a proyecto» (01/12/2026)
// ----------------------------------------------------------------------------
//  De una solicitud de la calculadora de la web sale un proyecto del módulo
//  Proyectos: el cliente (el que ya estaba con ese teléfono o correo, o uno
//  nuevo con los datos de la solicitud) y el proyecto con la obra, el tipo de
//  trabajo y, en las notas, lo que pidió, lo que escribió y el precio que vio.
//  Aquí solo la parte pura (sin base de datos), para poder probarla.
// ============================================================================
import type { PresupuestoLista } from "@/hooks/usePresupuestos";
import type { Cliente, Proyecto } from "@/lib/proyectos/tipos";
import { fechaCorta } from "@/lib/presupuestos/estados";
import { eurosCentimos } from "@/lib/presupuestos/totales";

/** Tipo de trabajo de Proyectos (partida) para cada categoría de la calculadora de la web. */
const TIPO_TRABAJO_DE_CATEGORIA: Record<string, string> = {
  mamparas: "mamparas",
  domino: "vidrio",
  espejos: "espejos",
  cerramientos: "cerramientos",
  aluminio: "aluminio",
  barandillas: "barandillas",
  armarios: "armarios",
  otros: "vidrio",
};

export const tipoTrabajoDeCategoria = (categoria: string | null | undefined): string | null =>
  (categoria && TIPO_TRABAJO_DE_CATEGORIA[categoria]) || null;

const soloDigitos = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "").replace(/^(0034|34)(?=\d{9}$)/, "");

/** El cliente que ya está dado de alta con el mismo teléfono o correo que la solicitud (o null). */
export function clienteDeLaSolicitud(p: Pick<PresupuestoLista, "cliente_telefono" | "cliente_email">, clientes: readonly Cliente[]): Cliente | null {
  const tel = soloDigitos(p.cliente_telefono);
  const correo = (p.cliente_email ?? "").trim().toLowerCase();
  if (tel.length >= 6) {
    const c = clientes.find((x) => soloDigitos(x.telefono) === tel);
    if (c) return c;
  }
  if (correo) {
    const c = clientes.find((x) => (x.email ?? "").trim().toLowerCase() === correo);
    if (c) return c;
  }
  return null;
}

/** El cliente nuevo con los datos de la solicitud (particular, que llega por la web). */
export function clienteNuevoDeLaSolicitud(p: PresupuestoLista): Partial<Cliente> & { nombre: string } {
  return {
    nombre: p.cliente_nombre.trim().slice(0, 200) || "Cliente de la web",
    telefono: p.cliente_telefono?.trim() || null,
    email: p.cliente_email?.trim() || null,
    direccion: p.cliente_direccion?.trim() || null,
    poblacion: p.cliente_poblacion?.trim() || null,
    tipo: "particular",
    origen: "web",
  };
}

/** Nombre propuesto: lo que pidió y el cliente (p. ej. «Mampara a medida · Ana López»). */
export function nombreProyectoDeLaSolicitud(p: PresupuestoLista): string {
  const que = (p.pedido?.descripcion ?? "").split(" · ")[0].trim() || "Solicitud web";
  return `${que} · ${p.cliente_nombre.trim()}`.slice(0, 200);
}

/** Notas del proyecto: de dónde viene, lo que pidió, lo que escribió el cliente y el precio que vio en la web. */
export function notasDeLaSolicitud(p: PresupuestoLista): string {
  const partes = [`Viene de la solicitud web ${p.numero} del ${fechaCorta(p.fecha)}.`];
  if (p.pedido) partes.push(`Ha pedido: ${p.pedido.descripcion}${p.pedido.detalle ? `\n${p.pedido.detalle}` : ""}`);
  if (p.notas_cliente?.trim()) partes.push(`Comentario del cliente: ${p.notas_cliente.trim()}`);
  if (p.precioWeb != null) partes.push(`Precio que vio en la web (IVA incl.): ${eurosCentimos(p.precioWeb)}`);
  return partes.join("\n\n").slice(0, 10000);
}

/** El proyecto que se crea (falta el cliente_id), en «Selección de cliente» como los que se crean a mano. */
export function proyectoDeLaSolicitud(p: PresupuestoLista, nombre?: string): Partial<Proyecto> & { presupuesto_id: string } {
  return {
    nombre: (nombre?.trim() || nombreProyectoDeLaSolicitud(p)).slice(0, 200),
    tipo_trabajo: tipoTrabajoDeCategoria(p.pedido?.categoria),
    direccion: p.cliente_direccion?.trim().slice(0, 300) || null,
    poblacion: p.cliente_poblacion?.trim().slice(0, 120) || null,
    estado: "cliente",
    notas: notasDeLaSolicitud(p),
    presupuesto_id: p.id,
  };
}
