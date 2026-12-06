import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

  it("las tablas con barras salen como tabla: cabecera, números a la derecha y la fila del total destacada", () => {
    const texto = [
      "Gasto por mes:",
      "",
      "| Mes | Facturas | Base imponible |",
      "|---|---|---|",
      "| Enero | 2 | 1.240,00 € |",
      "| Febrero | 1 | 612,35 € |",
      "| **Total** | **3** | **1.852,35 €** |",
      "",
      "Eso es todo.",
    ].join("\n");
    const { container } = render(<TextoFormateado texto={texto} />);
    expect(container.textContent).not.toContain("|");
    expect(container.textContent).not.toContain("---");
    const tabla = screen.getByRole("table");
    expect(within(tabla).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Mes", "Facturas", "Base imponible"]);
    const filas = within(tabla).getAllByRole("row");
    expect(filas).toHaveLength(4);
    expect(within(filas[1]).getAllByRole("cell").map((c) => c.textContent)).toEqual(["Enero", "2", "1.240,00 €"]);
    // Los importes, a la derecha y con cifras de ancho fijo; el nombre, a la izquierda.
    expect(within(filas[1]).getAllByRole("cell")[2].className).toMatch(/text-right/);
    expect(within(filas[1]).getAllByRole("cell")[2].className).toMatch(/tabular-nums/);
    expect(within(filas[1]).getAllByRole("cell")[0].className).toMatch(/text-left/);
    expect(filas[3].className).toMatch(/font-semibold/);
    expect(filas[3].querySelector("strong")?.textContent).toBe("Total");
    expect(container.querySelectorAll("p")).toHaveLength(2);
  });

  it("respeta la alineación que pide la tabla, admite barras escapadas y filas sin línea de guiones", () => {
    const { container, unmount } = render(<TextoFormateado texto={"Producto | Precio | Nota\n:--|--:|:-:\nA \\| B | 3 | ok\nSolo uno"} />);
    const celdas = within(screen.getByRole("table")).getAllByRole("cell");
    expect(celdas.map((c) => c.textContent)).toEqual(["A | B", "3", "ok"]);
    expect(celdas[1].className).toMatch(/text-right/);
    expect(celdas[2].className).toMatch(/text-center/);
    expect(container.querySelector("p")?.textContent).toBe("Solo uno");
    unmount();
    render(<TextoFormateado texto={"| a | b |\n| 1 | 2 |\n| 3 | 4 |"} />);
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(3);
  });

  it("una barra suelta en una frase no se convierte en tabla", () => {
    const { container } = render(<TextoFormateado texto={"Vidrio 4|4 o 5|5, según el hueco.\nOtra línea."} />);
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).toContain("Vidrio 4|4 o 5|5");
  });

  it("«Copiar tabla» la deja lista para pegar en Excel (con tabuladores y sin asteriscos)", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      render(<TextoFormateado texto={"| Mes | Total |\n|---|---|\n| Enero | **1.240,00 €** [c1] |"} />);
      fireEvent.click(screen.getByRole("button", { name: "Copiar tabla" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith("Mes\tTotal\nEnero\t1.240,00 €"));
      expect(await screen.findByText("Copiada")).toBeTruthy();
    } finally {
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    }
  });

  it("sublistas, citas, separadores, bloques de código, tachado y enlaces (solo http y mailto)", () => {
    const texto = [
      "1. Vidrios",
      "   - Laminado",
      "   - Templado",
      "2. Herrajes",
      "",
      "> Nota del proveedor",
      "> en dos líneas",
      "",
      "---",
      "",
      "```",
      "REF | 4+4 **tal cual**",
      "```",
      "",
      "Mira [la tarifa](https://vbh.example/tarifa.pdf), https://aramar.example/cat. y ~~lo viejo~~. [malo](javascript:alert(1))",
    ].join("\n");
    const { container } = render(<TextoFormateado texto={texto} />);
    expect(container.querySelectorAll("ol > li")).toHaveLength(2);
    expect([...container.querySelectorAll("ol > li:first-child ul > li")].map((l) => l.textContent)).toEqual(["Laminado", "Templado"]);
    expect(container.querySelector("blockquote")?.textContent).toBe("Nota del proveedoren dos líneas");
    expect(container.querySelector("hr")).not.toBeNull();
    expect(container.querySelector("pre")?.textContent).toBe("REF | 4+4 **tal cual**");
    expect(container.querySelector("del")?.textContent).toBe("lo viejo");
    const enlaces = [...container.querySelectorAll("a")];
    expect(enlaces.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["la tarifa", "https://vbh.example/tarifa.pdf"], ["aramar.example/cat", "https://aramar.example/cat"]]);
    expect(enlaces.every((a) => a.getAttribute("target") === "_blank" && /noopener/.test(a.getAttribute("rel") ?? ""))).toBe(true);
    expect(container.textContent).toContain("[malo](javascript:alert(1))");
  });

  it("las referencias [c1] de una tabla se quitan del texto y se pasan a «debajo»", () => {
    const debajo = vi.fn((refs: string[]) => <span data-testid="refs">{refs.join(",")}</span>);
    const { container } = render(<TextoFormateado texto={"| Ref | Página |\n|---|---|\n| Secustik [c1] | 12 |\n| Cremona [c2] | 14 |"} debajo={debajo} />);
    expect(container.querySelector("table")?.textContent).not.toContain("[c");
    expect(screen.getByTestId("refs").textContent).toBe("c1,c2");
  });
});
