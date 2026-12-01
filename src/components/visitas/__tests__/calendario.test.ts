import { describe, expect, it } from "vitest";
import type { Visita } from "@/hooks/useVisitas";
import { colocarDia, diaIso, rangoHoras, semanasDelMes, sumarMeses } from "../calendario";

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
