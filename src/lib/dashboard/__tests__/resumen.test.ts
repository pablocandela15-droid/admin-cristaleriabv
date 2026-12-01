import { describe, expect, it } from "vitest";
import {
  cuandoVisita, eurosRedondos, rangoGasto, resumenGasto, resumenPresupuestos, resumenProyectos, resumenVisitas,
  type LineaResumen, type ProyectoResumen, type VisitaResumen,
} from "@/lib/dashboard/resumen";

const visita = (id: string, fecha: string, hora_inicio: string, hora_fin: string): VisitaResumen => ({
  id, fecha, hora_inicio, hora_fin, cliente_nombre: `Cliente ${id}`, poblacion: "Elche", tipo_nombre: "Mampara",
});

describe("resumenVisitas", () => {
  const hoy = "2026-12-01";
  const lista = [
    visita("c", "2026-12-03", "09:00:00", "10:00:00"),
    visita("a", hoy, "08:00:00", "09:00:00"),
    visita("b", hoy, "12:00:00", "13:00:00"),
    visita("fuera", "2026-12-08", "09:00:00", "10:00:00"),
  ];

  it("cuenta las de hoy y las de los próximos 7 días (hoy incluido), y la siguiente es la primera que no ha terminado", () => {
    const r = resumenVisitas(lista, hoy, "10:15");
    expect(r.hoy).toBe(2);
    expect(r.semana).toBe(3);
    expect(r.proxima?.id).toBe("b");
  });

  it("si las de hoy ya han pasado, la siguiente es la de otro día", () => {
    expect(resumenVisitas(lista, hoy, "18:00").proxima?.id).toBe("c");
  });

  it("sin visitas: ceros y sin siguiente", () => {
    expect(resumenVisitas([], hoy, "10:00")).toEqual({ hoy: 0, semana: 0, proxima: null });
  });

  it("cuandoVisita: hoy, mañana o el día de la semana", () => {
    expect(cuandoVisita({ fecha: hoy, hora_inicio: "09:30:00" }, hoy)).toBe("Hoy 9:30");
    expect(cuandoVisita({ fecha: "2026-12-02", hora_inicio: "17:00:00" }, hoy)).toBe("Mañana 17:00");
    expect(cuandoVisita({ fecha: "2026-12-03", hora_inicio: "10:00:00" }, hoy)).toBe("jue 3 dic 10:00");
  });
});

describe("resumenPresupuestos", () => {
  it("solicitudes por revisar, enviados sin respuesta y cuántos han caducado", () => {
    const r = resumenPresupuestos(
      [
        { estado: "solicitud", fecha: "2026-11-30", validez_dias: 30 },
        { estado: "solicitud", fecha: "2026-12-01", validez_dias: 30 },
        { estado: "enviado", fecha: "2026-11-25", validez_dias: 30 },
        { estado: "enviado", fecha: "2026-10-01", validez_dias: 15 },
      ],
      "2026-12-01",
    );
    expect(r).toEqual({ solicitudes: 2, enviados: 2, caducados: 1 });
  });
});

describe("resumenProyectos", () => {
  const p = (id: string, estado: ProyectoResumen["estado"], visita_cobrada = 0): ProyectoResumen => ({ id, estado, visita_cobrada, visita_iva_pct: 21 });
  const l = (proyecto_id: string, precio_unitario: number, extra: Partial<LineaResumen> = {}): LineaResumen => ({
    proyecto_id, tipo: "material", cantidad: 1, coste_unitario: 0, precio_unitario, descuento_pct: 0, iva_pct: 21, pendiente: false, ...extra,
  });

  it("cuenta en curso y por empezar; suma lo que queda por cobrar de los finalizados y lo que espera respuesta", () => {
    const r = resumenProyectos(
      [p("1", "en_curso"), p("2", "instalacion"), p("3", "medicion"), p("4", "finalizado", 50), p("5", "presupuesto_pasado"), p("6", "cobrado"), p("7", "perdido")],
      [l("4", 1000), l("4", 500, { pendiente: true }), l("5", 2000, { descuento_pct: 10 }), l("6", 9999)],
    );
    expect(r.enCurso).toBe(2);
    // Futuros: medición y presupuesto pasado.
    expect(r.porEmpezar).toBe(2);
    // 1000 + 21 % = 1210, menos la visita cobrada (50 + 21 % = 60,50). La línea pendiente no suma.
    expect(r.porCobrar).toBe(1149.5);
    expect(r.numPorCobrar).toBe(1);
    expect(r.enEspera).toBe(1800);
    expect(r.numEnEspera).toBe(1);
  });

  it("un finalizado sin líneas no resta (no hay deudas negativas)", () => {
    expect(resumenProyectos([p("1", "finalizado", 50)], []).porCobrar).toBe(0);
  });
});

describe("resumenGasto", () => {
  it("rango: del 1 del mes anterior al último día del actual (también en enero)", () => {
    expect(rangoGasto("2026-12-01")).toEqual({ desde: "2026-11-01", hasta: "2026-12-31" });
    expect(rangoGasto("2027-01-15")).toEqual({ desde: "2026-12-01", hasta: "2027-01-31" });
    expect(rangoGasto("2028-03-10")).toEqual({ desde: "2028-02-01", hasta: "2028-03-31" });
  });

  it("suma el mes actual y el anterior por separado (los abonos restan; sin total cuenta 0)", () => {
    const r = resumenGasto(
      [
        { fecha: "2026-12-01", total: 100.5 },
        { fecha: "2026-12-01", total: -20 },
        { fecha: "2026-12-01", total: null },
        { fecha: "2026-11-15", total: 300 },
      ],
      "2026-12-01",
    );
    expect(r).toEqual({ mes: 80.5, numMes: 3, mesAnterior: 300, etiquetaMes: "diciembre", etiquetaMesAnterior: "noviembre" });
  });

  it("euros redondos con separador de miles", () => {
    expect(eurosRedondos(1234.6).replace(/\s/g, " ")).toBe("1.235 €");
  });
});
