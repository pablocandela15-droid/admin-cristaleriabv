import { describe, expect, it } from "vitest";
import { costeMedioImagen, errorAjustesSimulador, esHeic, leerResumenSimulador, mismosAjustesSimulador, tamanoReducido, type AjustesSimulador } from "@/lib/web/simulador";

const A: AjustesSimulador = { activo: true, modelo: "gpt-image-2.6-sunburst", calidad: "high", catalogos: ["a", "b"], max_imagenes_dia: 40, max_imagenes_ip_dia: 4, gasto_max_mes_usd: 20 };

describe("simulador (panel)", () => {
  it("valida los ajustes", () => {
    expect(errorAjustesSimulador(A)).toBeNull();
    expect(errorAjustesSimulador({ ...A, modelo: "x" })).toMatch(/modelo/);
    expect(errorAjustesSimulador({ ...A, max_imagenes_dia: 0 })).toMatch(/al día/);
    expect(errorAjustesSimulador({ ...A, max_imagenes_ip_dia: 2.5 })).toMatch(/visitante/);
    expect(errorAjustesSimulador({ ...A, gasto_max_mes_usd: 0.5 })).toMatch(/Gasto/);
  });
  it("compara sin importar el orden de los catálogos", () => {
    expect(mismosAjustesSimulador(A, { ...A, catalogos: ["b", "a"] })).toBe(true);
    expect(mismosAjustesSimulador(A, { ...A, calidad: "max" })).toBe(false);
  });
  it("lee el resumen a la defensiva y calcula el coste medio", () => {
    const r = leerResumenSimulador({ mes_ok: "3", mes_pruebas: 1, gasto_mes_usd: 0.8, raro: "x" });
    expect(r.mes_ok).toBe(3);
    expect(r.hoy_ok).toBe(0);
    expect(costeMedioImagen(r)).toBe("0,20 $");
    expect(costeMedioImagen(leerResumenSimulador(null))).toBeNull();
  });
  it("reconoce las fotos HEIC del iPhone por tipo o por extensión", () => {
    expect(esHeic({ type: "image/heic", name: "a" })).toBe(true);
    expect(esHeic({ type: "image/heif-sequence", name: "a" })).toBe(true);
    expect(esHeic({ type: "", name: "IMG_0001.HEIC" })).toBe(true);
    expect(esHeic({ type: "image/jpeg", name: "foto.jpg" })).toBe(false);
  });

  it("reduce la foto sin cambiar la proporción ni agrandarla", () => {
    expect(tamanoReducido(4032, 3024)).toEqual({ ancho: 2048, alto: 1536 });
    expect(tamanoReducido(1000, 800)).toEqual({ ancho: 1000, alto: 800 });
  });
});
