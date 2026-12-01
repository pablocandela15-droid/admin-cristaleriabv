import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { TextoFormateado } from "../TextoFormateado";

describe("TextoFormateado (respuestas del chat)", () => {
  it("negritas, listas con continuación sangrada y párrafos, sin asteriscos a la vista", () => {
    const texto = [
      "He encontrado estos catálogos:",
      "",
      "- **Manillons — “Espejos baño 2024/2025”**",
      "  Va de espejos de baño.",
      "  Referencia: **Manillons, pág. 42**.",
      "",
      "- **Aramar — “Catálogo 6.0”**",
      "  Va de herrajes.",
      "",
      "Si quieres, por *categorías*: **ventana / puerta**.",
    ].join("\n");
    const { container } = render(<TextoFormateado texto={texto} />);
    expect(container.textContent).not.toContain("**");
    const items = container.querySelectorAll("ul > li");
    expect(items).toHaveLength(2);
    expect(items[0].querySelector("strong")?.textContent).toBe("Manillons — “Espejos baño 2024/2025”");
    expect(items[0].textContent).toContain("Va de espejos de baño.");
    expect(items[0].querySelectorAll("strong")).toHaveLength(2);
    expect(container.querySelector("em")?.textContent).toBe("categorías");
    expect(container.querySelectorAll("p")).toHaveLength(2);
  });

  it("títulos, listas numeradas y código; el HTML se queda como texto", () => {
    const { container } = render(<TextoFormateado texto={"## Resumen\n1. Uno\n2. Dos con `V1`\n<b>no</b> 2*3*4"} />);
    expect(container.querySelector("p.font-semibold")?.textContent).toBe("Resumen");
    expect(container.querySelectorAll("ol > li")).toHaveLength(2);
    expect(container.querySelector("code")?.textContent).toBe("V1");
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toContain("<b>no</b> 2*3*4");
  });
});
