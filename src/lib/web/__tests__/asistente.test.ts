import { describe, expect, it } from "vitest";
import { vistaMensajeLimite, MODELOS_ASISTENTE, MODELO_RECOMENDADO, costePorMil, errorAjustes, formatoDolares, leerResumen, mismosAjustes, type AjustesAsistente } from "@/lib/web/asistente";

const BASE: AjustesAsistente = { activo: true, modelo: "gpt-5.4-mini", instrucciones: "Habla de tú.", mensaje_limite: "Dudas: {whatsapp}", max_mensajes_dia: 200, max_mensajes_ip_hora: 20, gasto_max_mes_usd: 5 };

describe("lib/web/asistente", () => {
  it("el recomendado es el mini más reciente y todos son baratos", () => {
    expect(MODELO_RECOMENDADO).toBe("gpt-5.4-mini");
    for (const m of MODELOS_ASISTENTE) expect(costePorMil(m)).toBeLessThan(3);
  });

  it("valida como los CHECK de la base", () => {
    expect(errorAjustes(BASE)).toBeNull();
    expect(errorAjustes({ ...BASE, modelo: "" })).toMatch(/modelo/);
    expect(errorAjustes({ ...BASE, instrucciones: "x".repeat(4001) })).toMatch(/4000/);
    expect(errorAjustes({ ...BASE, max_mensajes_dia: 0 })).toMatch(/al día/);
    expect(errorAjustes({ ...BASE, mensaje_limite: " " })).toMatch(/no pueda responder/);
    expect(errorAjustes({ ...BASE, max_mensajes_ip_hora: 1.5 })).toMatch(/hora/);
    expect(errorAjustes({ ...BASE, gasto_max_mes_usd: 0 })).toMatch(/Gasto/);
  });

  it("compara ajustes y lee el resumen con ceros", () => {
    expect(mismosAjustes(BASE, { ...BASE })).toBe(true);
    expect(mismosAjustes(BASE, { ...BASE, activo: false })).toBe(false);
    expect(leerResumen({ hoy_ia: 3, gasto_mes_usd: "0.0123" })).toMatchObject({ hoy_ia: 3, mes_ia: 0, gasto_mes_usd: 0.0123 });
    expect(leerResumen(null).hoy_ia).toBe(0);
  });

  it("formatea dólares con decimales para cantidades pequeñas", () => {
    expect(formatoDolares(0.0123)).toBe("0,0123 $");
    expect(formatoDolares(5)).toBe("5,00 $");
  });

  it("el mensaje si no puede responder, como lo verá el cliente", () => {
    const negocio = { whatsapp: "34650066323", phones: [{ label: "Jose", display: "649 99 40 07" }, { label: "Oficina", display: "650 06 63 23" }] };
    expect(vistaMensajeLimite("Dudas: {whatsapp}", negocio)).toBe("Dudas: 650 06 63 23 (https://wa.me/34650066323)");
    expect(vistaMensajeLimite("", {})).toBe("Si tienes más dudas, pregúntanos por WhatsApp a la oficina: el botón de WhatsApp de la web");
  });
});
