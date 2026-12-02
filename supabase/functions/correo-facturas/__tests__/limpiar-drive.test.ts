import { describe, expect, it } from "vitest";
import { type Apartado, type DriveMovedor, type RepoLimpieza, vueltaLimpieza } from "../limpiar-drive.ts";

const RAIZ = "raizFacturas0001";
const PADRE_RAIZ = "miUnidad00000001";

function montar(filas: Apartado[], opciones: { falla?: (id: string) => unknown } = {}) {
  const carpetas = new Map<string, string>();
  const creadas: Array<{ nombre: string; padre: string; id: string }> = [];
  const movimientos: Array<{ id: string; hacia: string; desde: readonly string[] }> = [];
  const estado = new Map<string, Record<string, unknown>>();
  let n = 0;
  const repo: RepoLimpieza = {
    pendientes: async (max) => filas.filter((f) => !estado.has(f.id)).slice(0, max),
    nombreCarpeta: async (id) => (id === "correoOferta0001" ? "Ofertas de enero" : id === "correoFactura001" ? "Factura enero" : null),
    carpeta: async (clave) => carpetas.get(clave) ?? null,
    guardarCarpeta: async (clave, id) => void carpetas.set(clave, id),
    movido: async (id, hacia) => void estado.set(id, { movido_a: hacia }),
    devuelto: async (id) => void estado.set(id, { devuelto: true }),
    fallo: async (id, error) => void estado.set(id, { error }),
  };
  const crear = async (nombre: string, padre: string) => {
    const id = `carpetaNueva${String(++n).padStart(4, "0")}`;
    creadas.push({ nombre, padre, id });
    return id;
  };
  const drive: DriveMovedor = {
    padres: async (id) => (id === RAIZ ? [PADRE_RAIZ] : null),
    crearCarpeta: crear,
    asegurarCarpeta: async (nombre, padre) => creadas.find((c) => c.nombre === nombre && c.padre === padre)?.id ?? crear(nombre, padre),
    mover: async (id, hacia, desde) => {
      const e = opciones.falla?.(id);
      if (e) throw e;
      movimientos.push({ id, hacia, desde });
    },
  };
  return { repo, drive, carpetas, creadas, movimientos, estado };
}

const fila = (id: string, padre: string, destino: string | null = "_NO_FACTURAS", extra: Partial<Apartado> = {}): Apartado => ({
  id, nombre: `${id}.pdf`, padre, destino, clase: null, movido_a: null, raiz: RAIZ, ...extra,
});

describe("vueltaLimpieza", () => {
  it("sin Drive no hace nada", async () => {
    const m = montar([fila("fichero00000001", RAIZ)]);
    expect(await vueltaLimpieza({ repo: m.repo, drive: null })).toEqual({ movidos: 0, devueltos: 0, errores: 0 });
  });

  it("crea el destino junto a la carpeta inventariada y una carpeta espejo por subcarpeta de origen", async () => {
    const m = montar([
      fila("correoOferta0001", RAIZ),
      fila("pagina000000001", "correoFactura001"),
      fila("foto00000000001", "correoFactura001"),
      fila("catalogo0000001", "correoFactura001", "_CATALOGOS_Y_TARIFAS"),
    ]);
    const r = await vueltaLimpieza({ repo: m.repo, drive: m.drive });
    expect(r).toEqual({ movidos: 4, devueltos: 0, errores: 0 });
    const noFacturas = m.creadas.find((c) => c.nombre === "_NO_FACTURAS")!;
    const catalogos = m.creadas.find((c) => c.nombre === "_CATALOGOS_Y_TARIFAS")!;
    expect(noFacturas.padre).toBe(PADRE_RAIZ);
    expect(catalogos.padre).toBe(PADRE_RAIZ);
    // Una sola carpeta espejo «Factura enero» en _NO_FACTURAS, aunque vayan dos ficheros a la vez.
    const espejos = m.creadas.filter((c) => c.nombre === "Factura enero");
    expect(espejos.map((e) => e.padre).sort()).toEqual([catalogos.id, noFacturas.id].sort());
    const espejoNo = espejos.find((e) => e.padre === noFacturas.id)!;
    expect(m.movimientos).toEqual(expect.arrayContaining([
      { id: "correoOferta0001", hacia: noFacturas.id, desde: [RAIZ] },
      { id: "pagina000000001", hacia: espejoNo.id, desde: ["correoFactura001"] },
      { id: "foto00000000001", hacia: espejoNo.id, desde: ["correoFactura001"] },
    ]));
    expect(m.carpetas.get(`${RAIZ}:_NO_FACTURAS`)).toBe(noFacturas.id);
    expect(m.carpetas.get(`${RAIZ}:_NO_FACTURAS:correoFactura001`)).toBe(espejoNo.id);
  });

  it("reutiliza las carpetas destino de vueltas anteriores", async () => {
    const m = montar([fila("pagina000000002", "correoFactura001")]);
    m.carpetas.set(`${RAIZ}:_NO_FACTURAS`, "destinoViejo0001");
    m.carpetas.set(`${RAIZ}:_NO_FACTURAS:correoFactura001`, "espejoViejo00001");
    await vueltaLimpieza({ repo: m.repo, drive: m.drive });
    expect(m.creadas).toEqual([]);
    expect(m.movimientos).toEqual([{ id: "pagina000000002", hacia: "espejoViejo00001", desde: ["correoFactura001"] }]);
  });

  it("devuelve a su carpeta original lo marcado como «devolver»", async () => {
    const m = montar([fila("pagina000000003", "correoFactura001", "_NO_FACTURAS", { clase: "devolver", movido_a: "espejoViejo00001" })]);
    const r = await vueltaLimpieza({ repo: m.repo, drive: m.drive });
    expect(r.devueltos).toBe(1);
    expect(m.movimientos).toEqual([{ id: "pagina000000003", hacia: "correoFactura001", desde: ["espejoViejo00001"] }]);
    expect(m.estado.get("pagina000000003")).toEqual({ devuelto: true });
  });

  it("apunta lo que ya no está y rechaza destinos raros; un límite de Google para la vuelta sin marcar nada", async () => {
    const m = montar([
      fila("borrado00000001", RAIZ),
      fila("raro00000000001", RAIZ, "Papelera"),
      fila("fichero00000009", RAIZ),
    ], { falla: (id) => (id === "borrado00000001" ? Object.assign(new Error("404"), { motivo: "no_encontrado" }) : null) });
    const r = await vueltaLimpieza({ repo: m.repo, drive: m.drive });
    expect(r).toEqual({ movidos: 1, devueltos: 0, errores: 2 });
    expect(m.estado.get("borrado00000001")).toEqual({ error: "Ya no está en Drive" });
    expect(String(m.estado.get("raro00000000001")?.error)).toMatch(/Destino no válido/);

    const l = montar([fila("fichero00000010", RAIZ)], { falla: () => Object.assign(new Error("429"), { motivo: "limite" }) });
    expect(await vueltaLimpieza({ repo: l.repo, drive: l.drive })).toEqual({ movidos: 0, devueltos: 0, errores: 0 });
    expect(l.estado.size).toBe(0);
  });
});
