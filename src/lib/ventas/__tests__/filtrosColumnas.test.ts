import { describe, expect, it } from "vitest";
import {
  aplicarFiltrosColumnas, columnasFiltradas, columnasOrden, hayFiltrosColumnas, numeroFiltro, ORDEN_POR_DEFECTO, rangoArrastre, seleccionTrasArrastre, SIN_FILTROS,
} from "../filtrosColumnas";

/** Consulta de mentira que apunta los filtros que recibe. */
function consulta() {
  const llamadas: [string, string, unknown][] = [];
  const q = {
    llamadas,
    gte: (c: string, v: unknown) => { llamadas.push(["gte", c, v]); return q; },
    lte: (c: string, v: unknown) => { llamadas.push(["lte", c, v]); return q; },
    ilike: (c: string, v: string) => { llamadas.push(["ilike", c, v]); return q; },
  };
  return q;
}

describe("filtros de los títulos", () => {
  it("sin nada escrito no filtra", () => {
    expect(aplicarFiltrosColumnas(consulta(), SIN_FILTROS).llamadas).toEqual([]);
    expect(hayFiltrosColumnas(SIN_FILTROS)).toBe(false);
  });

  it("número, fecha, cliente y total por rangos", () => {
    const f = { numeroDesde: "10", numeroHasta: "20", fechaDesde: "2026-01-01", fechaHasta: "2026-03-31", cliente: "García", totalDesde: "1.000,50", totalHasta: "2000" };
    expect(aplicarFiltrosColumnas(consulta(), f).llamadas).toEqual([
      ["gte", "numero", 10], ["lte", "numero", 20],
      ["gte", "fecha", "2026-01-01"], ["lte", "fecha", "2026-03-31"],
      ["ilike", "cliente_nombre", "%García%"],
      ["gte", "total", 1000.5], ["lte", "total", 2000],
    ]);
    expect(columnasFiltradas(f)).toEqual({ numero: true, fecha: true, cliente: true, total: true });
  });

  it("solo un extremo, y lo mal escrito no filtra", () => {
    const f = { ...SIN_FILTROS, fechaDesde: "2026-05-01", totalHasta: "abc", numeroDesde: " ", cliente: "%_" };
    expect(aplicarFiltrosColumnas(consulta(), f).llamadas).toEqual([["gte", "fecha", "2026-05-01"]]);
    expect(columnasFiltradas(f)).toEqual({ numero: false, fecha: true, cliente: false, total: false });
  });

  it("lee importes en formato español", () => {
    expect(numeroFiltro("1.234,56 €")).toBe(1234.56);
    expect(numeroFiltro("1234.5")).toBe(1234.5);
    expect(numeroFiltro("-20")).toBe(-20);
    expect(numeroFiltro("")).toBeNull();
  });
});

describe("orden", () => {
  it("por defecto, como antes: lo más reciente arriba y los borradores primero en su día", () => {
    expect(columnasOrden(ORDEN_POR_DEFECTO)).toEqual([
      { columna: "fecha", asc: false }, { columna: "numero", asc: false, nullsFirst: true }, { columna: "id", asc: true },
    ]);
  });
  it("por número, con su año; y por total con la fecha de desempate", () => {
    expect(columnasOrden({ campo: "numero", asc: true }).map((o) => o.columna)).toEqual(["ejercicio", "numero", "id"]);
    expect(columnasOrden({ campo: "total", asc: false })).toEqual([{ columna: "total", asc: false }, { columna: "fecha", asc: false }, { columna: "id", asc: true }]);
  });
});

describe("elegir arrastrando", () => {
  const filas = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
  it("el tramo va de la fila pulsada a la del ratón, hacia arriba o hacia abajo", () => {
    expect(rangoArrastre(filas, 1, 3).map((f) => f.id)).toEqual(["b", "c", "d"]);
    expect(rangoArrastre(filas, 3, 1).map((f) => f.id)).toEqual(["b", "c", "d"]);
  });
  it("sin Ctrl sustituye; con Ctrl suma o, empezando en una elegida, quita", () => {
    const antes = [{ id: "a" }, { id: "e" }];
    const tramo = rangoArrastre(filas, 1, 2);
    expect(seleccionTrasArrastre(antes, tramo, { sumar: false, quitar: false }).map((f) => f.id)).toEqual(["b", "c"]);
    expect(seleccionTrasArrastre(antes, tramo, { sumar: true, quitar: false }).map((f) => f.id)).toEqual(["a", "e", "b", "c"]);
    expect(seleccionTrasArrastre([...antes, { id: "b" }, { id: "c" }], tramo, { sumar: true, quitar: true }).map((f) => f.id)).toEqual(["a", "e"]);
  });
});
