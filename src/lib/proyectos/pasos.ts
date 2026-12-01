import { bajoMinimo } from "./calculos";
import { ESTADOS, type Cliente, type EstadoProyecto, type LineaProyecto, type Proyecto } from "./tipos";

/** Qué se hace en cada paso del flujo (lo que se enseña en la ficha encima de las pestañas). */
export const AYUDA_PASO: Record<EstadoProyecto, string> = {
  iniciado: "Ha entrado una petición. Apunta el nombre del trabajo y quién lo pide.",
  cliente: "Elige o crea el cliente y apunta cómo contactar con él.",
  medicion: "Ve a medir: apunta la fecha de la visita técnica y los km desde el taller.",
  presupuestos_proveedor: "Pide precio a los proveedores y apunta el material en «Presupuesto al cliente» con su coste.",
  eleccion_proveedor: "Elige el proveedor de cada línea de material (el más barato o el que convenga).",
  presupuesto: "Completa el presupuesto: mano de obra, desplazamiento y lo que falte por presupuestar.",
  precio: "Revisa descuentos y precio: ningún material debería quedar por debajo del mínimo (×2).",
  presupuesto_pasado: "Presupuesto enviado al cliente. Cuando lo acepte, pasa a «Esperando material».",
  esperando_material: "Pide el material y asigna sus facturas al proyecto en la pestaña «Facturas».",
  en_curso: "Trabajo en marcha: apunta las horas en «Coste y beneficio».",
  instalacion: "Montaje en obra: apunta los viajes reales en «Coste y beneficio».",
  finalizado: "Trabajo terminado. Apunta la fecha de fin y cobra.",
  cobrado: "Proyecto cerrado y cobrado. Mira en «Coste y beneficio» cuánto se ha ganado.",
  perdido: "El cliente no siguió adelante. Puedes reabrirlo si vuelve.",
};

export const PASOS_FLUJO = ESTADOS.filter((e) => e.valor !== "perdido");

export function siguienteEstado(e: EstadoProyecto): EstadoProyecto | null {
  const i = PASOS_FLUJO.findIndex((x) => x.valor === e);
  return i >= 0 && i < PASOS_FLUJO.length - 1 ? PASOS_FLUJO[i + 1].valor : null;
}

export function anteriorEstado(e: EstadoProyecto): EstadoProyecto | null {
  const i = PASOS_FLUJO.findIndex((x) => x.valor === e);
  return i > 0 ? PASOS_FLUJO[i - 1].valor : null;
}

/**
 * Lo que falta del paso actual. Es un aviso, no un bloqueo: el paso se puede pasar igual
 * (en una cristalería hay trabajos que se saltan pasos).
 */
export function pendientesPaso(
  e: EstadoProyecto,
  { proyecto, cliente, lineas, multiplicadorMinimo }: { proyecto: Proyecto; cliente?: Cliente | null; lineas: LineaProyecto[]; multiplicadorMinimo: number },
): string[] {
  const material = lineas.filter((l) => l.tipo === "material" && !l.pendiente);
  switch (e) {
    case "cliente":
      return cliente && !cliente.telefono && !cliente.email ? ["Teléfono o email del cliente (en la pestaña Clientes)"] : [];
    case "medicion":
      return [
        ...(!proyecto.fecha_visita ? ["Fecha de la visita técnica"] : []),
        ...(!(proyecto.distancia_km > 0) ? ["Km desde el taller"] : []),
      ];
    case "presupuestos_proveedor":
      return material.length === 0 ? ["Alguna línea de material con su coste"] : [];
    case "eleccion_proveedor": {
      const sin = material.filter((l) => l.proveedor_id == null).length;
      return sin ? [`Proveedor en ${sin} línea${sin === 1 ? "" : "s"} de material`] : [];
    }
    case "presupuesto": {
      const pend = lineas.filter((l) => l.pendiente).length;
      return [
        ...(!lineas.some((l) => l.tipo === "mano_obra") ? ["Mano de obra"] : []),
        ...(!lineas.some((l) => l.tipo === "desplazamiento") ? ["Desplazamiento"] : []),
        ...(pend ? [`${pend} línea${pend === 1 ? "" : "s"} por presupuestar`] : []),
      ];
    }
    case "precio": {
      const bajo = lineas.filter((l) => bajoMinimo(l, multiplicadorMinimo)).length;
      return bajo ? [`${bajo} línea${bajo === 1 ? "" : "s"} de material por debajo del ×${multiplicadorMinimo}`] : [];
    }
    case "finalizado":
      return !proyecto.fecha_fin ? ["Fecha de fin (en Resumen)"] : [];
    default:
      return [];
  }
}
