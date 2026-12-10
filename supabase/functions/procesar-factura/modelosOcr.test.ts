// Modelos del OCR con el reparto de Claude: qué lee cada camino según las claves que existan.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { vaciarCacheModelos } from "../_shared/modelo-funcion.ts";
import { configuracionesOcr } from "./modelosOcr.ts";

const env = (valores: Record<string, string>) => (n: string) => valores[n];
function cliente(filas: Record<string, { modelo: string | null; modelo_respaldo: string | null }> = {}) {
  return {
    from: () => ({ select: () => ({ eq: (_c: string, funcion: string) => ({ maybeSingle: async () => ({ data: filas[funcion] ?? null, error: null }) }) }) }),
  };
}

beforeEach(() => {
  vaciarCacheModelos();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("configuracionesOcr", () => {
  it("sin clave de Claude: como antes (secretos OCR_MODELO* o gpt-5.6-luna), sin respaldo", async () => {
    const c = await configuracionesOcr({ OCR_MODELO_PIEZAS: "gpt-5.4-mini" }, { cliente: cliente(), env: env({ OPENAI_API_KEY: "k" }) });
    expect(c.unico).toMatchObject({ modelo: "gpt-5.6-luna", detalle: "original", respaldo: null });
    expect(c.piezas).toMatchObject({ modelo: "gpt-5.4-mini", respaldo: null });
  });

  it("con las dos claves: Haiku lee y el modelo de OpenAI de cada camino queda de respaldo", async () => {
    const c = await configuracionesOcr({ OCR_MODELO_PIEZAS: "gpt-5.4-mini" }, { cliente: cliente(), env: env({ OPENAI_API_KEY: "k", ANTHROPIC_API_KEY: "a" }) });
    expect(c.unico).toMatchObject({ modelo: "claude-haiku-5-5", respaldo: "gpt-5.6-luna", maxTokensExtraccion: 32000 });
    expect(c.unico.precio).toEqual({ entrada: 0.1, cacheada: 0.01, salida: 0.5 });
    expect(c.piezas).toMatchObject({ modelo: "claude-haiku-5-5", respaldo: "gpt-5.4-mini" });
  });

  it("lo elegido en Super Admin › Servicios › Modelos manda", async () => {
    const filas = { "procesar-factura": { modelo: "claude-sonnet-5-5", modelo_respaldo: null }, "ocr-trabajo": { modelo: "gpt-5.6-luna", modelo_respaldo: null } };
    const c = await configuracionesOcr({}, { cliente: cliente(filas), env: env({ OPENAI_API_KEY: "k", ANTHROPIC_API_KEY: "a" }) });
    expect(c.unico).toMatchObject({ modelo: "claude-sonnet-5-5", respaldo: "gpt-5.6-luna" });
    expect(c.piezas).toMatchObject({ modelo: "gpt-5.6-luna", respaldo: "claude-haiku-5-5" });
  });

  it("solo con la clave de Claude: Haiku y sin respaldo", async () => {
    const c = await configuracionesOcr({}, { cliente: cliente(), env: env({ ANTHROPIC_API_KEY: "a" }) });
    expect(c.unico).toMatchObject({ modelo: "claude-haiku-5-5", respaldo: null });
  });
});
