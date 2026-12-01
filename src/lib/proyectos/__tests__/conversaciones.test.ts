import { describe, expect, it } from "vitest";
import { tituloConversacion } from "../conversaciones";

describe("tituloConversacion", () => {
  it("una línea, sin espacios de más y como mucho 80 caracteres", () => {
    expect(tituloConversacion("  ¿Manillas\n con   llave?  ")).toBe("¿Manillas con llave?");
    expect(tituloConversacion("")).toBe("Conversación");
    const largo = tituloConversacion("a".repeat(200));
    expect(largo.length).toBe(80);
    expect(largo.endsWith("…")).toBe(true);
  });
});
