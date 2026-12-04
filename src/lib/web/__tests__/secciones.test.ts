import { describe, expect, it } from "vitest";
import { leerSecciones } from "@/lib/web/secciones";

describe("leerSecciones", () => {
  it("sin bloque o con un valor raro, todo encendido", () => {
    expect(leerSecciones(undefined)).toEqual({ chat: true, presupuestos: true });
    expect(leerSecciones(null)).toEqual({ chat: true, presupuestos: true });
    expect(leerSecciones([])).toEqual({ chat: true, presupuestos: true });
    expect(leerSecciones({ chat: "no", presupuestos: 0 })).toEqual({ chat: true, presupuestos: true });
  });

  it("solo un false explícito apaga la sección", () => {
    expect(leerSecciones({ chat: false })).toEqual({ chat: false, presupuestos: true });
    expect(leerSecciones({ chat: true, presupuestos: false })).toEqual({ chat: true, presupuestos: false });
  });
});
