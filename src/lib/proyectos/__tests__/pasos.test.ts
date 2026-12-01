import { describe, expect, it } from "vitest";
import { anteriorEstado, pendientesPaso, siguienteEstado } from "../pasos";
import type { LineaProyecto, Proyecto } from "../tipos";

const proyecto = { distancia_km: 0, fecha_visita: null, fecha_fin: null } as unknown as Proyecto;
const linea = (x: Partial<LineaProyecto>) =>
  ({ tipo: "material", pendiente: false, proveedor_id: null, cantidad: 1, coste_unitario: 100, precio_unitario: 200, descuento_pct: 0, iva_pct: 21, ...x }) as LineaProyecto;

describe("pasos del proyecto", () => {
  it("siguiente y anterior siguen el flujo y Perdido queda fuera", () => {
    expect(siguienteEstado("iniciado")).toBe("cliente");
    expect(siguienteEstado("eleccion_proveedor")).toBe("presupuesto");
    expect(siguienteEstado("cobrado")).toBeNull();
    expect(anteriorEstado("iniciado")).toBeNull();
    expect(anteriorEstado("presupuesto")).toBe("eleccion_proveedor");
    expect(siguienteEstado("perdido")).toBeNull();
  });

  it("avisa de lo que falta en cada paso", () => {
    const base = { proyecto, lineas: [] as LineaProyecto[], multiplicadorMinimo: 2 };
    expect(pendientesPaso("medicion", base)).toEqual(["Fecha de la visita técnica", "Km desde el taller"]);
    expect(pendientesPaso("presupuestos_proveedor", base)).toEqual(["Alguna línea de material con su coste"]);
    expect(pendientesPaso("eleccion_proveedor", { ...base, lineas: [linea({}), linea({ proveedor_id: 1 }), linea({ pendiente: true })] })).toEqual(["Proveedor en 1 línea de material"]);
    expect(pendientesPaso("presupuesto", { ...base, lineas: [linea({ pendiente: true })] })).toEqual(["Mano de obra", "Desplazamiento", "1 línea por presupuestar"]);
    expect(pendientesPaso("precio", { ...base, lineas: [linea({ precio_unitario: 150 })] })).toEqual(["1 línea de material por debajo del ×2"]);
    expect(pendientesPaso("precio", { ...base, lineas: [linea({})] })).toEqual([]);
    expect(pendientesPaso("presupuesto_pasado", base)).toEqual([]);
  });
});
