// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { jsPDF as JsPDF } from "jspdf";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { crearPdfConta } from "../pdfInformes";

// Con el tipo de letra incrustado el archivo no guarda el texto legible: se anota todo lo que se escribe.
const escrito = vi.hoisted(() => [] as string[]);
vi.mock("jspdf", async (original) => {
  const m = await original<typeof import("jspdf")>();
  class Anotado extends m.jsPDF {
    constructor(...a: ConstructorParameters<typeof m.jsPDF>) {
      super(...a);
      const text = this.text.bind(this) as (...x: unknown[]) => JsPDF;
      (this as unknown as { text: (...x: unknown[]) => JsPDF }).text = (...x) => { escrito.push([x[0]].flat().join(" ")); return text(...x); };
    }
  }
  return { ...m, jsPDF: Anotado };
});

beforeAll(() => {
  vi.stubGlobal("fetch", async (ruta: string) => new Response(readFileSync(resolve("public", ruta.replace(/^\//, "")))));
  vi.stubGlobal("FileReader", class {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(b: Blob) {
      b.arrayBuffer().then((a) => { this.result = `data:;base64,${Buffer.from(a).toString("base64")}`; this.onload?.(); });
    }
  });
});

describe("PDF de los informes de ContaGlass", () => {
  it("cabecera, títulos de columna repetidos en cada página, filas y número de páginas", async () => {
    escrito.length = 0;
    const filas = Array.from({ length: 120 }, (_, i) => ({ celdas: [`4300${String(i).padStart(4, "0")}`, `Cliente ${i}`, "10,00", ""] }));
    const doc = await crearPdfConta({
      titulo: "Balance de sumas y saldos", filtro: "todas las cuentas, todo el ejercicio 2026", empresa: "Cristalería Ejemplo SL",
      columnas: [{ titulo: "Cuenta", ancho: 20 }, { titulo: "Descripción", ancho: 60 }, { titulo: "Debe", ancho: 20, derecha: true }, { titulo: "Haber", ancho: 20, derecha: true }],
      filas: [{ titulo: "Grupo 4" }, ...filas, { celdas: ["", "Totales", "1.200,00", ""], negrita: true, raya: true }],
      ahora: new Date("2026-12-16T10:00:00Z"),
    });
    const paginas = doc.getNumberOfPages();
    expect(paginas).toBeGreaterThan(1);
    expect(escrito).toContain("Cristalería Ejemplo SL");
    expect(escrito).toContain("Balance de sumas y saldos");
    expect(escrito.filter((t) => t === "Descripción")).toHaveLength(paginas);
    expect(escrito).toContain("43000119");
    expect(escrito).toContain("Totales");
    expect(escrito).toContain(`Pág. ${paginas} de ${paginas}`);
  });
});
