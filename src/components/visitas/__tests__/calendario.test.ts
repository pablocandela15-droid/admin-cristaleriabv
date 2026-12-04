import { describe, expect, it } from "vitest";
import type { Visita } from "@/hooks/useVisitas";
import { COLORES_DIA, colocarDia, colorDia, diaIso, nombreMes, rangoHoras, semanasDelMes, sumarMeses, tramoDeLlegada } from "../calendario";

const v = (id: string, hora: string, min: number): Visita => ({ id, hora_inicio: `${hora}:00`, duracion_min: min } as Visita);

describe("vista de calendario de Visitas técnicas", () => {
  it("rangoHoras: de la primera hora en punto a la última, mínimo 8:00–14:00", () => {
    expect(rangoHoras([], [])).toEqual({ desde: 480, hasta: 840 });
    expect(rangoHoras([{ dia: 2, inicio: "07:30", fin: "10:00" }], [v("a", "15:10", 45)])).toEqual({ desde: 420, hasta: 960 });
  });

  it("colocarDia: las que se solapan van lado a lado; las demás, a todo el ancho", () => {
    const r = colocarDia([v("b", "09:15", 30), v("a", "09:00", 30), v("c", "10:00", 30)]);
    const de = (id: string) => r.find((x) => x.visita.id === id)!;
    expect([de("a").columna, de("a").columnas]).toEqual([0, 2]);
    expect([de("b").columna, de("b").columnas]).toEqual([1, 2]);
    expect([de("c").columna, de("c").columnas]).toEqual([0, 1]);
  });

  it("semanasDelMes: de lunes a domingo, cubriendo el mes entero", () => {
    const s = semanasDelMes("2026-12-15");
    expect(s[0][0]).toBe("2026-11-30");
    expect(s[s.length - 1][6]).toBe("2027-01-03");
    expect(s.every((sem) => sem.length === 7 && diaIso(sem[0]) === 1)).toBe(true);
    expect(semanasDelMes("2027-02-01")).toHaveLength(4); // febrero de 2027 empieza en lunes
  });

  it("sumarMeses: primer día del mes, también al cambiar de año", () => {
    expect(sumarMeses("2026-12-31", 1)).toBe("2027-01-01");
    expect(sumarMeses("2026-01-31", -1)).toBe("2025-12-01");
  });
});

describe("mapa y ruta", () => {
  it("nombre del mes con solo la primera en mayúscula", () => {
    expect(nombreMes("2026-12-15")).toBe("Diciembre de 2026");
  });

  it("un color por día de la semana, distinto cada día", () => {
    expect(colorDia("2026-11-30")).toBe(COLORES_DIA[0]); // lunes
    expect(colorDia("2026-12-06")).toBe(COLORES_DIA[6]); // domingo
    expect(new Set(COLORES_DIA).size).toBe(7);
  });

  it("tramo de llegada a cada visita (sin la vuelta al taller)", () => {
    const m = tramoDeLlegada({
      fecha: "2026-12-01", visitas: ["a", "b"], km: 30, minutos: 45, trazado: null,
      tramos: [{ hasta: "a", km: 10, minutos: 15 }, { hasta: "b", km: 8, minutos: 12 }, { hasta: "origen", km: 12, minutos: 18 }],
    });
    expect([...m.keys()]).toEqual(["a", "b"]);
    expect(m.get("b")).toEqual({ hasta: "b", km: 8, minutos: 12 });
    expect(tramoDeLlegada(undefined).size).toBe(0);
  });
});
