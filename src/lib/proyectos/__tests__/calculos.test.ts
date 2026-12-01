import { describe, expect, it } from "vitest";
import {
  bajoMinimo, cobroVisita, descuentoCliente, euros, importeLinea, multiplicador, porcentaje, precioMinimo, precioViaje,
  resumenCostes, totalesPresupuesto, veces,
} from "../calculos";
import { CONFIG_POR_DEFECTO, columnaEstado, pasoEstado, type LineaProyecto } from "../tipos";

const linea = (p: Partial<LineaProyecto>): LineaProyecto => ({
  id: Math.random().toString(), proyecto_id: "p", orden: 0, tipo: "material", partida: "vidrio", categoria_mo: null,
  descripcion: "x", proveedor_id: null, cantidad: 1, unidad: "ud", coste_unitario: 0, precio_unitario: 0, descuento_pct: 0,
  iva_pct: 21, motivo_iva: null, pendiente: false, ...p,
});

// El ejemplo real del documento: reforma Sant Antoni del Plà (Vaper Ilice), con las reglas del 01/12/2026.
const SANT_ANTONI = [
  linea({ tipo: "material", partida: "vidrio", descripcion: "Doble acristalamiento, 17 piezas", coste_unitario: 1068.63, precio_unitario: 2250, descuento_pct: 5 }),
  linea({ tipo: "mano_obra", partida: "mano_obra", categoria_mo: "oficial", cantidad: 8, coste_unitario: 22, precio_unitario: 30 }),
  linea({ tipo: "mano_obra", partida: "mano_obra", categoria_mo: "peon", cantidad: 8, coste_unitario: 15, precio_unitario: 20 }),
  linea({ tipo: "desplazamiento", partida: "desplazamiento", cantidad: 2, coste_unitario: 20, precio_unitario: 20 }),
  linea({ tipo: "material", partida: "aluminio", descripcion: "Ventanas RPT: falta presupuesto", pendiente: true, precio_unitario: 999 }),
];

describe("presupuesto al cliente", () => {
  it("aplica el descuento de la parte", () => {
    expect(importeLinea({ cantidad: 1, precio_unitario: 2250, descuento_pct: 5 })).toBe(2137.5);
  });

  it("suma por tipo de IVA, sin las pendientes, y descuenta lo cobrado en la visita", () => {
    const t = totalesPresupuesto(SANT_ANTONI, 70, 21);
    expect(t.base).toBe(2577.5);
    expect(t.iva).toBe(541.28);
    expect(t.total).toBe(3118.78);
    expect(t.yaCobrado).toBe(84.7);
    expect(t.quedaPorCobrar).toBe(3034.08);
    expect(t.descuento).toBe(112.5);
  });

  it("separa la base y la cuota de cada tipo de IVA", () => {
    const t = totalesPresupuesto([
      linea({ precio_unitario: 100, iva_pct: 21 }),
      linea({ precio_unitario: 200, iva_pct: 10 }),
      linea({ precio_unitario: 50, iva_pct: 0, motivo_iva: "ISP" }),
    ]);
    expect(t.grupos).toEqual([{ iva: 21, base: 100, cuota: 21 }, { iva: 10, base: 200, cuota: 20 }, { iva: 0, base: 50, cuota: 0 }]);
    expect(t.total).toBe(391);
  });
});

describe("reglas del dueño", () => {
  it("material como mínimo ×2", () => {
    expect(bajoMinimo(SANT_ANTONI[0], 2)).toBe(false);
    expect(bajoMinimo(linea({ coste_unitario: 100, precio_unitario: 199 }), 2)).toBe(true);
    expect(bajoMinimo(SANT_ANTONI[1], 2)).toBe(false); // la mano de obra va a su tarifa
    expect(precioMinimo(1068.63, 2, 5)).toBe(2249.75);
    expect(multiplicador(2137.5, 1108.63)).toBe(1.93);
  });

  it("desplazamiento a 10 € cada 10 km o fracción", () => {
    expect(precioViaje(20, 10)).toBe(20);
    expect(precioViaje(21, 10)).toBe(30);
    expect(precioViaje(0, 10)).toBe(0);
    expect(precioViaje(4, 10)).toBe(10);
  });

  it("cobro de visita: desplazamiento + presupuesto según complejidad", () => {
    expect(cobroVisita(20, "medio", CONFIG_POR_DEFECTO)).toBe(70);
    expect(cobroVisita(20, "sencillo", CONFIG_POR_DEFECTO)).toBe(40);
    expect(cobroVisita(35, "complejo", CONFIG_POR_DEFECTO)).toBe(120);
    expect(cobroVisita(20, null, CONFIG_POR_DEFECTO)).toBe(20);
  });

  it("descuento del cliente por partida", () => {
    expect(descuentoCliente({ vidrio: 5, aluminio: 3 }, "vidrio")).toBe(5);
    expect(descuentoCliente({ vidrio: 5 }, "mano_obra")).toBe(0);
    expect(descuentoCliente(null, "vidrio")).toBe(0);
  });
});

describe("coste y beneficio", () => {
  it("el ejemplo de Sant Antoni: previsto 44,3 %, real 39,6 % y el vidrio a ×1,93", () => {
    const r = resumenCostes({
      lineas: SANT_ANTONI,
      horas: [
        { id: "1", proyecto_id: "p", categoria_mo: "oficial", horas: 10, fecha: "2026-12-01", nota: null },
        { id: "2", proyecto_id: "p", categoria_mo: "peon", horas: 9, fecha: "2026-12-01", nota: null },
      ],
      facturas: [{ importe_proyecto: 1108.63 }],
      viajesReales: 3,
      distanciaKm: 20,
      config: CONFIG_POR_DEFECTO,
    });
    expect(r.filas.map((f) => [f.clave, f.previsto, f.real])).toEqual([
      ["material", 1068.63, 1108.63],
      ["material_general", 32.06, 32.06],
      ["mano_obra", 296, 355],
      ["desplazamiento", 40, 60],
      ["otro", 0, 0],
    ]);
    expect(r.costePrevisto).toBe(1436.69);
    expect(r.costeReal).toBe(1555.69);
    expect(r.precio).toBe(2577.5);
    expect(r.beneficioPrevisto).toBe(1140.81);
    expect(r.beneficioReal).toBe(1021.81);
    expect(r.margenPrevisto).toBe(44.3);
    expect(r.margenReal).toBe(39.6);
    expect(r.multMaterialPrevisto).toBe(2);
    expect(r.multMaterialReal).toBe(1.93);
    expect(r.horasPrevistas).toEqual({ oficial: 8, peon: 8, aprendiz: 0 });
    expect(r.horasReales).toEqual({ oficial: 10, peon: 9, aprendiz: 0 });
    expect(r.viajesPrevistos).toBe(2);
  });

  it("sin facturas todavía no da multiplicador real", () => {
    const r = resumenCostes({ lineas: SANT_ANTONI, horas: [], facturas: [], viajesReales: 0, distanciaKm: 20, config: CONFIG_POR_DEFECTO });
    expect(r.multMaterialReal).toBeNull();
    expect(r.filas[0].real).toBe(0);
  });
});

describe("estados y formato", () => {
  it("columnas del tablero", () => {
    expect(columnaEstado("presupuesto_pasado")).toBe("futuros");
    expect(columnaEstado("instalacion")).toBe("en_curso");
    expect(columnaEstado("cobrado")).toBe("hechos");
    expect(columnaEstado("perdido")).toBe("perdidos");
    expect(pasoEstado("presupuesto_pasado")).toBe(8);
    expect(pasoEstado("perdido")).toBeNull();
  });

  it("formatos", () => {
    expect(euros(2577.5)).toBe("2.577,50 €");
    expect(veces(1.93)).toBe("×1,93");
    expect(porcentaje(44.3)).toBe("44,3 %");
  });
});
