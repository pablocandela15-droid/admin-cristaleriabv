import { describe, expect, it } from "vitest";
import { grupoDeFecha, tituloConversacion } from "../conversaciones";

describe("tituloConversacion", () => {
  it("una línea, sin espacios de más y como mucho 80 caracteres", () => {
    expect(tituloConversacion("  ¿Manillas\n con   llave?  ")).toBe("¿Manillas con llave?");
    expect(tituloConversacion("")).toBe("Conversación");
    const largo = tituloConversacion("a".repeat(200));
    expect(largo.length).toBe(80);
    expect(largo.endsWith("…")).toBe(true);
  });
});

describe("grupoDeFecha", () => {
  it("reparte el historial en Hoy, Ayer, Esta semana, Este mes y Anteriores", () => {
    const ahora = new Date(2026, 11, 6, 13, 0, 0);
    const hace = (dias: number, hora = 10) => new Date(2026, 11, 6 - dias, hora, 0, 0).toISOString();
    expect(grupoDeFecha(hace(0, 0), ahora)).toBe("Hoy");
    expect(grupoDeFecha(hace(1, 23), ahora)).toBe("Ayer");
    expect(grupoDeFecha(hace(2), ahora)).toBe("Esta semana");
    expect(grupoDeFecha(hace(6), ahora)).toBe("Esta semana");
    expect(grupoDeFecha(hace(7), ahora)).toBe("Este mes");
    expect(grupoDeFecha(hace(30), ahora)).toBe("Este mes");
    expect(grupoDeFecha(hace(31), ahora)).toBe("Anteriores");
    expect(grupoDeFecha("no es una fecha", ahora)).toBe("Anteriores");
  });
});
