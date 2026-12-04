// @vitest-environment node
/**
 * Huecos libres y orden óptimo de las visitas (sin red): franjas, duración, viaje y margen, lo ocupado en el
 * calendario, y el ejemplo de Pablo (Elche, Santa Pola y Alicante en el orden que hace la ruta más corta).
 */
import { describe, expect, it } from "vitest";
import {
  aHora, aMinutos, costeRuta, diaSemana, esFecha, fechasConFranja, horasLibres, mereceLaPena, optimizarFranja, partesMadrid, sumarDias,
  type Franja, type Viaje,
} from "../horario.ts";

const MARTES: Franja = { dia: 2, inicio: "08:00", fin: "10:00" };
const fijo = (min: number): Viaje => (a, b) => (a === b ? 0 : min);

describe("horas y fechas", () => {
  it("convierte horas y fechas", () => {
    expect(aMinutos("08:30")).toBe(510);
    expect(aMinutos("08:30:00")).toBe(510);
    expect(aHora(605)).toBe("10:05");
    expect(diaSemana("2026-12-01")).toBe(2); // martes
    expect(diaSemana("2026-12-06")).toBe(7); // domingo
    expect(sumarDias("2026-12-30", 3)).toBe("2027-01-02");
    expect(esFecha("2026-02-30")).toBe(false);
    expect(esFecha("2026-12-01")).toBe(true);
  });

  it("fecha y hora de España (horario de invierno y de verano)", () => {
    expect(partesMadrid("2026-12-01T07:30:00Z")).toEqual({ fecha: "2026-12-01", minutos: 8 * 60 + 30 });
    expect(partesMadrid("2026-07-01T22:30:00Z")).toEqual({ fecha: "2026-07-02", minutos: 30 });
  });

  it("solo los días con franja, dentro de la antelación y sin los bloqueados", () => {
    const f = fechasConFranja("2026-11-30", [MARTES, { dia: 5, inicio: "10:00", fin: "12:00" }], 2, 14, ["2026-12-04"]);
    // El martes 1 queda dentro de los 2 días mínimos; el viernes 4, bloqueado.
    expect(f).toEqual(["2026-12-08", "2026-12-11"]);
  });
});

describe("horasLibres", () => {
  const base = { franja: MARTES, visitas: [], ocupados: [], duracion: 30, paso: 15, margen: 5, viaje: fijo(20) };

  it("en una franja vacía, todas las horas en las que cabe la visita", () => {
    expect(horasLibres(base).map(aHora)).toEqual(["08:00", "08:15", "08:30", "08:45", "09:00", "09:15", "09:30"]);
  });

  it("deja tiempo para llegar desde la anterior e ir a la siguiente", () => {
    const visitas = [{ id: "a", inicio: aMinutos("08:00"), duracion: 30 }];
    // 8:00-8:30 + 20 min de viaje + 5 de margen → a partir de las 8:55 → 9:00.
    expect(horasLibres({ ...base, visitas }).map(aHora)).toEqual(["09:00", "09:15", "09:30"]);
    const despues = [{ id: "b", inicio: aMinutos("09:30"), duracion: 30 }];
    // Tiene que acabar como tarde a las 9:05 (9:30 − 20 − 5).
    expect(horasLibres({ ...base, visitas: despues }).map(aHora)).toEqual(["08:00", "08:15", "08:30"]);
  });

  it("tope de km: no ofrece horas junto a una visita de la franja que queda lejos", () => {
    const visitas = [{ id: "v1", inicio: 8 * 60, duracion: 30 }];
    const lejos = (a: string, b: string) => (a === b ? 0 : 25);
    const cerca = (a: string, b: string) => (a === b ? 0 : 8);
    const con = { ...base, visitas, viaje: fijo(5), kmMax: 15 };
    expect(horasLibres({ ...con, km: lejos })).toEqual([]);
    expect(horasLibres({ ...con, km: cerca }).map(aHora)).toEqual(["08:45", "09:00", "09:15", "09:30"]);
    // Sin tope (0) o sin km de alguno de los dos, no se limita.
    expect(horasLibres({ ...con, km: lejos, kmMax: 0 }).length).toBe(4);
    expect(horasLibres({ ...con, km: () => null }).length).toBe(4);
  });

  it("tope de km: una visita de otra franja del día no cuenta", () => {
    const visitas = [{ id: "tarde", inicio: 17 * 60, duracion: 30 }];
    expect(horasLibres({ ...base, visitas, km: () => 50, kmMax: 15 }).length).toBe(7);
  });

  it("con visitas cerca entre sí, el viaje es menor y caben más", () => {
    const visitas = [{ id: "a", inicio: aMinutos("08:00"), duracion: 30 }];
    expect(horasLibres({ ...base, visitas, viaje: fijo(5) }).map(aHora)).toEqual(["08:45", "09:00", "09:15", "09:30"]);
  });

  it("respeta lo ocupado en Google Calendar y el «desde» de hoy", () => {
    expect(horasLibres({ ...base, ocupados: [{ inicio: aMinutos("08:20"), fin: aMinutos("09:10") }] }).map(aHora)).toEqual(["09:15", "09:30"]);
    expect(horasLibres({ ...base, desde: aMinutos("09:01") }).map(aHora)).toEqual(["09:15", "09:30"]);
  });

  it("una visita larga que no cabe no tiene horas", () => {
    expect(horasLibres({ ...base, duracion: 150 })).toEqual([]);
  });
});

describe("optimizarFranja", () => {
  // Tiempos aproximados (min) entre el taller (Crevillente), Elche, Santa Pola y Alicante.
  const T: Record<string, number> = {
    "origen-elche": 15, "origen-santapola": 30, "origen-alicante": 30,
    "elche-santapola": 20, "elche-alicante": 25, "santapola-alicante": 25,
  };
  const viaje: Viaje = (a, b) => (a === b ? 0 : T[`${a}-${b}`] ?? T[`${b}-${a}`]);

  it("reordena para hacer la ruta más corta y propone las horas nuevas", () => {
    // Reservaron Alicante 9:00, Elche 10:00 y Santa Pola 11:00 en una franja de 9 a 13.
    const franja: Franja = { dia: 2, inicio: "09:00", fin: "13:00" };
    const visitas = [
      { id: "alicante", inicio: aMinutos("09:00"), duracion: 30 },
      { id: "elche", inicio: aMinutos("10:00"), duracion: 30 },
      { id: "santapola", inicio: aMinutos("11:00"), duracion: 30 },
    ];
    // Ida y vuelta: 30 + 25 + 20 + 30 = 105 frente a 15 + 20 + 25 + 30 = 90 (o el inverso).
    expect(costeRuta(["alicante", "elche", "santapola"], viaje)).toBe(105);
    const o = optimizarFranja({ franja, visitas, ocupados: [], margen: 5, viaje });
    expect(o).not.toBeNull();
    expect(o!.viajeNuevo).toBe(90);
    expect(o!.viajeActual).toBe(105);
    expect([["elche", "santapola", "alicante"], ["alicante", "santapola", "elche"]]).toContainEqual(o!.orden);
    expect(mereceLaPena(o, 10)).toBe(true);
    expect(mereceLaPena(o, 20)).toBe(false);
    // Las horas encadenan duración + viaje + margen y caben en la franja.
    const horas = o!.orden.map((id) => o!.horas[id]);
    for (let i = 1; i < horas.length; i++) {
      expect(horas[i]).toBeGreaterThanOrEqual(horas[i - 1] + 30 + viaje(o!.orden[i - 1], o!.orden[i]) + 5);
    }
    expect(horas.at(-1)! + 30).toBeLessThanOrEqual(aMinutos("13:00"));
  });

  it("entre rutas igual de cortas, la que cambia menos horas", () => {
    const franja: Franja = { dia: 2, inicio: "08:00", fin: "12:00" };
    const visitas = [
      { id: "elche", inicio: aMinutos("08:30"), duracion: 30 },
      { id: "santapola", inicio: aMinutos("09:30"), duracion: 30 },
      { id: "alicante", inicio: aMinutos("10:30"), duracion: 30 },
    ];
    const o = optimizarFranja({ franja, visitas, ocupados: [], margen: 5, viaje })!;
    expect(o.viajeNuevo).toBe(o.viajeActual);
    expect(o.cambios).toEqual([]);
    expect(mereceLaPena(o, 1)).toBe(false);
  });

  it("no propone horas que pisen el calendario ni que se salgan de la franja", () => {
    const franja: Franja = { dia: 2, inicio: "09:00", fin: "11:00" };
    const visitas = [
      { id: "alicante", inicio: aMinutos("09:00"), duracion: 30 },
      { id: "elche", inicio: aMinutos("10:00"), duracion: 30 },
    ];
    const o = optimizarFranja({ franja, visitas, ocupados: [{ inicio: aMinutos("09:00"), fin: aMinutos("09:30") }], margen: 5, viaje });
    for (const id of o?.orden ?? []) {
      expect(o!.horas[id] >= aMinutos("09:30") || o!.horas[id] + 30 <= aMinutos("09:00")).toBe(true);
      expect(o!.horas[id] + 30).toBeLessThanOrEqual(aMinutos("11:00"));
    }
  });

  it("con menos de 2 visitas no hay nada que optimizar", () => {
    expect(optimizarFranja({ franja: MARTES, visitas: [{ id: "elche", inicio: 480, duracion: 30 }], ocupados: [], margen: 5, viaje })).toBeNull();
  });
});
