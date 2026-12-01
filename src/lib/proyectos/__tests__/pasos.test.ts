import { describe, expect, it } from "vitest";
import { PESTANA_PASO, PASOS_FLUJO, anteriorEstado, pendientesPaso, siguienteEstado } from "../pasos";
import type { Cliente, LineaProyecto, Proyecto } from "../tipos";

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
    const textos = (...a: Parameters<typeof pendientesPaso>) => pendientesPaso(...a).map((x) => x.texto);
    expect(textos("medicion", base)).toEqual(["Fecha de la visita técnica", "Km desde el taller"]);
    expect(textos("presupuestos_proveedor", base)).toEqual(["Alguna línea de material con su coste"]);
    expect(textos("eleccion_proveedor", { ...base, lineas: [linea({}), linea({ proveedor_id: 1 }), linea({ pendiente: true })] })).toEqual(["Proveedor en 1 línea de material"]);
    expect(textos("presupuesto", { ...base, lineas: [linea({ pendiente: true })] })).toEqual(["Mano de obra", "Desplazamiento", "1 línea por presupuestar"]);
    expect(textos("precio", { ...base, lineas: [linea({ precio_unitario: 150 })] })).toEqual(["1 línea de material por debajo del ×2"]);
    expect(textos("precio", { ...base, lineas: [linea({})] })).toEqual([]);
    expect(textos("presupuesto_pasado", base)).toEqual([]);
  });

  it("dice dónde se rellena: el campo de Resumen o la pestaña", () => {
    const base = { proyecto, lineas: [] as LineaProyecto[], multiplicadorMinimo: 2 };
    const cliente = { telefono: null, email: null } as unknown as Cliente;
    expect(pendientesPaso("cliente", { ...base, cliente })).toEqual([{ texto: "Teléfono o email del cliente", pestana: "resumen", campo: "contacto_cliente" }]);
    expect(pendientesPaso("cliente", { ...base, cliente: { ...cliente, email: "a@b.es" } })).toEqual([]);
    expect(pendientesPaso("medicion", base).map((x) => x.campo)).toEqual(["fecha_visita", "distancia_km"]);
    expect(pendientesPaso("finalizado", base)[0].campo).toBe("fecha_fin");
    expect(pendientesPaso("presupuesto", base).map((x) => x.pestana)).toEqual(["presupuesto", "presupuesto"]);
  });

  it("cada paso tiene su pestaña de trabajo", () => {
    expect(PASOS_FLUJO.every((x) => PESTANA_PASO[x.valor])).toBe(true);
    expect(PESTANA_PASO.eleccion_proveedor).toBe("proveedores");
    expect(PESTANA_PASO.esperando_material).toBe("facturas");
  });
});
