import { describe, expect, it, vi } from "vitest";
import { ErrorDeEnvio } from "@/lib/importarPorTandas";
import { nombreSeries, quitarSeriesPorTandas, textosDeQuitar, type TandaQuitar } from "../quitarSeries";

describe("textos de quitar series", () => {
  it("nombra una serie o varias", () => {
    expect(nombreSeries(["1"])).toBe("la serie 1");
    expect(nombreSeries(["1", "8"])).toBe("las series 1 y 8");
    expect(nombreSeries(["1", "2", "8"])).toBe("las series 1, 2 y 8");
  });
  it("la ventana de confirmación dice exactamente qué se borra, qué no y que no hay vuelta atrás", () => {
    const t = textosDeQuitar({ series: ["1", "8"], documentos: 4437, presupuestos: 1840, albaranes: 653, facturas: 1944, lineas: 34399, cobros: 2177, bloqueados: 0 });
    expect(t.titulo).toBe("Quitar las series 1 y 8 de FactuGlass");
    expect(t.accion).toBe("Borrar 4.437 documentos");
    expect(t.descripcion).toContain("4.437 documentos importados de Factusol (1.840 presupuestos, 653 albaranes y 1.944 facturas), con sus 34.399 líneas y 2.177 cobros.");
    expect(t.descripcion).toContain("No se tocan los clientes, los artículos, lo hecho en el panel ni ContaGlass.");
    expect(t.descripcion).toMatch(/No se guarda copia y desde el panel no se puede deshacer/);
    expect(t.descripcion).toContain("deja de traer las series 1 y 8");
    expect(t.descripcion).not.toMatch(/no se quita/);
  });
  it("con uno solo, en singular, y avisa de los que no se pueden quitar", () => {
    const t = textosDeQuitar({ series: ["8"], documentos: 1, presupuestos: 1, albaranes: 0, facturas: 0, lineas: 1, cobros: 0, bloqueados: 2 });
    expect(t.accion).toBe("Borrar 1 documento");
    expect(t.descripcion).toContain("Se va a borrar de FactuGlass 1 documento importado de Factusol (1 presupuesto), con sus 1 línea.");
    expect(t.descripcion).toContain("2 documentos no se quitan porque de ellos cuelga algo hecho en el panel");
  });
});

describe("quitar series por tandas", () => {
  const sinEspera = async () => {};
  it("pide tandas hasta que no queda nada y va diciendo por dónde va", async () => {
    const respuestas: TandaQuitar[] = [{ borrados: 300, quedan: 500, bloqueados: 2 }, { borrados: 300, quedan: 200, bloqueados: 2 }, { borrados: 200, quedan: 0, bloqueados: 2 }];
    const tanda = vi.fn(async () => respuestas.shift()!);
    const avance: { hecho: number; total: number }[] = [];
    const r = await quitarSeriesPorTandas(["1"], { tanda, alAvanzar: (a) => avance.push(a), esperar: sinEspera });
    expect(r).toEqual({ borrados: 800, bloqueados: 2 });
    expect(tanda).toHaveBeenCalledTimes(3);
    expect(tanda).toHaveBeenCalledWith(["1"], 300);
    expect(avance).toEqual([{ hecho: 300, total: 800 }, { hecho: 600, total: 800 }, { hecho: 800, total: 800 }]);
  });
  it("si una tanda se corta por tiempo, la repite más pequeña y sigue", async () => {
    let n = 0;
    const tanda = vi.fn(async (_s: string[], limite: number): Promise<TandaQuitar> => {
      n += 1;
      if (n === 1) throw new ErrorDeEnvio("El servidor ha tardado demasiado en guardar un bloque.", true);
      return { borrados: limite, quedan: 0, bloqueados: 0 };
    });
    const esperar = vi.fn(sinEspera);
    expect(await quitarSeriesPorTandas(["1"], { tanda, esperar })).toEqual({ borrados: 150, bloqueados: 0 });
    expect(tanda.mock.calls.map((c) => c[1])).toEqual([300, 150]);
    expect(esperar).toHaveBeenCalledTimes(1);
  });
  it("si no para de cortarse, lo deja y dice por qué", async () => {
    const tanda = vi.fn(async (): Promise<TandaQuitar> => { throw new ErrorDeEnvio("Sin conexión.", true); });
    await expect(quitarSeriesPorTandas(["1"], { tanda, esperar: sinEspera, intentos: 2 })).rejects.toThrow("Sin conexión.");
    expect(tanda).toHaveBeenCalledTimes(3);
  });
  it("un fallo que no es pasajero (permisos) no se repite", async () => {
    const tanda = vi.fn(async (): Promise<TandaQuitar> => { throw new ErrorDeEnvio("Solo un super admin puede quitar series importadas.", false); });
    await expect(quitarSeriesPorTandas(["1"], { tanda, esperar: sinEspera })).rejects.toThrow(/super admin/);
    expect(tanda).toHaveBeenCalledTimes(1);
  });
  it("no se queda dando vueltas si el servidor dice que quedan pero no borra", async () => {
    const tanda = vi.fn(async (): Promise<TandaQuitar> => ({ borrados: 0, quedan: 7, bloqueados: 0 }));
    await expect(quitarSeriesPorTandas(["1"], { tanda, esperar: sinEspera })).rejects.toThrow(/Quedan 7 documentos/);
    expect(tanda).toHaveBeenCalledTimes(1);
  });
});
