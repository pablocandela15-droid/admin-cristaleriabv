import { describe, expect, it, vi } from "vitest";
import { construirMensajes, ESQUEMA_PROPUESTAS, proponerCuentas, validarPropuestas, type CuentaPlan, type FacturaIA } from "./propuestas";

const CFG = { raiz_proveedores: "400", raiz_acreedores: "410" };
const PLAN: CuentaPlan[] = [
  { codigo: "600", descripcion: "Compras de mercaderías" },
  { codigo: "623", descripcion: "Servicios de profesionales independientes" },
  { codigo: "628", descripcion: "Suministros" },
  { codigo: "62800001", descripcion: "Electricidad" },
  { codigo: "217", descripcion: "Equipos para procesos de información" },
];
const FACTURA: FacturaIA = {
  id: "7", fecha: "2026-03-02", numero: "L-7", tercero: "Eléctrica Levante SA", nif: "A22222222", base: 200, iva: 42, total: 242, retencion: 0,
  lineas: ["Consumo eléctrico marzo"], notas: null,
};

describe("construirMensajes", () => {
  it("las recibidas: gasto o inmovilizado, proveedor o acreedor, con el plan y las facturas", () => {
    const [sistema, usuario] = construirMensajes("recibida", [FACTURA], PLAN, CFG);
    expect(sistema.content).toMatch(/RECIBIDAS/);
    expect(sistema.content).toMatch(/628 suministros/);
    expect(sistema.content).toMatch(/cuenta 410/);
    expect(usuario.content).toContain("62800001 Electricidad");
    expect(usuario.content).toContain('"id":"7"');
    expect(usuario.content).toContain("Consumo eléctrico marzo");
  });
  it("las emitidas: ingresos del grupo 7", () => {
    const [sistema] = construirMensajes("emitida", [FACTURA], [{ codigo: "705", descripcion: "Prestaciones de servicios" }], CFG);
    expect(sistema.content).toMatch(/EMITIDAS/);
    expect(sistema.content).toMatch(/705 prestación de servicios/);
  });
  it("el esquema pide id, cuenta, tercero y motivo", () => {
    expect(ESQUEMA_PROPUESTAS.schema.properties.propuestas.items.required).toEqual(["id", "cuenta", "tercero", "motivo"]);
  });
});

describe("validarPropuestas", () => {
  it("se queda con las válidas: subcuenta existente o grupo de 3 que existe, del grupo que toca", () => {
    const r = validarPropuestas("recibida", {
      propuestas: [
        { id: "7", cuenta: "628.00001", tercero: "acreedor", motivo: "Factura de la luz" },
        { id: "7", cuenta: "600", tercero: "proveedor", motivo: "repetida" },
        { id: "8", cuenta: "62300009", tercero: "acreedor", motivo: "Gestoría" },
        { id: "9", cuenta: "70500000", tercero: "proveedor", motivo: "grupo que no toca" },
        { id: "10", cuenta: "64000000", tercero: "proveedor", motivo: "grupo 640 que no está en el plan" },
        { id: "99", cuenta: "600", tercero: "proveedor", motivo: "no pedida" },
        { id: "11", cuenta: "21700000", tercero: "raro", motivo: "" },
      ],
    }, ["7", "8", "9", "10", "11"], PLAN, CFG);
    expect(r).toEqual([
      { id: "7", cuenta: "62800001", raiz_tercero: "410", motivo: "Factura de la luz" },
      { id: "8", cuenta: "62300009", raiz_tercero: "410", motivo: "Gestoría" },
      { id: "11", cuenta: "21700000", raiz_tercero: null, motivo: "Propuesta de la IA." },
    ]);
  });
  it("una respuesta sin lista no propone nada", () => {
    expect(validarPropuestas("emitida", null, ["a"], PLAN, CFG)).toEqual([]);
  });
  it("en las emitidas solo el grupo 7 y sin tercero", () => {
    const plan = [{ codigo: "705", descripcion: "Prestaciones de servicios" }];
    expect(validarPropuestas("emitida", { propuestas: [{ id: "a", cuenta: "705", tercero: "proveedor", motivo: "Instalación" }, { id: "b", cuenta: "600", tercero: "ninguno", motivo: "x" }] },
      ["a", "b"], plan, CFG)).toEqual([{ id: "a", cuenta: "705", raiz_tercero: null, motivo: "Instalación" }]);
  });
});

describe("proponerCuentas", () => {
  // Supabase simulado: cada tabla devuelve sus filas; upsert se apunta.
  function supabaseFalso(tablas: Record<string, unknown[]>) {
    const guardado: unknown[] = [];
    const from = (t: string) => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "in", "order", "limit", "or", "eq"]) b[m] = () => b;
      b.maybeSingle = async () => ({ data: (tablas[t] ?? [])[0] ?? null, error: null });
      b.upsert = async (filas: unknown[]) => { guardado.push(...filas); return { error: null }; };
      b.then = (ok: (v: unknown) => unknown) => ok({ data: tablas[t] ?? [], error: null });
      return b;
    };
    return { cliente: { from }, guardado };
  }

  it("lee las pendientes, pregunta una vez y guarda lo válido", async () => {
    const { cliente, guardado } = supabaseFalso({
      facturas: [{ id: 7, fecha: "2026-03-02", numero_documento: "L-7", proveedor: "Eléctrica Levante SA", cif: "A22222222", subtotal: 200, iva: 42, total: 242, retencion_irpf: null, proveedor_id: 3 },
        { id: 8, fecha: "2026-03-03", numero_documento: "V-1", proveedor: "Vidrios", cif: null, subtotal: 10, iva: 2.1, total: 12.1, retencion_irpf: null, proveedor_id: null }],
      conta_asientos: [{ factura_id: 8 }],
      productos_factura: [{ factura_id: 7, nombre: "Consumo  eléctrico" }],
      proveedores: [{ id: 3, categoria: "Suministros", notas_ia: null }],
      conta_cuentas: PLAN,
      conta_config: [{ raiz_proveedores: "400", raiz_acreedores: "410" }],
    });
    const llamar = vi.fn(async () => ({ propuestas: [{ id: "7", cuenta: "62800001", tercero: "acreedor", motivo: "Luz" }, { id: "8", cuenta: "600", tercero: "proveedor", motivo: "ya hecha" }] }));
    const r = await proponerCuentas({ supabase: cliente, modelo: "claude-sonnet-5-5", llamarModelo: llamar }, "recibida", ["7", "8", "7"]);
    expect(llamar).toHaveBeenCalledTimes(1);
    const usuario = (llamar.mock.calls[0] as unknown as [Array<{ content: string }>])[0][1].content;
    expect(usuario).toContain("Consumo eléctrico");
    expect(usuario).toContain("Suministros");
    expect(usuario).not.toContain('"id":"8"');
    expect(r).toEqual({ pedidas: 1, propuestas: [{ id: "7", cuenta: "62800001", raiz_tercero: "410", motivo: "Luz" }] });
    expect(guardado).toMatchObject([{ tipo: "recibida", documento: "7", cuenta: "62800001", raiz_tercero: "410", motivo: "Luz", modelo: "claude-sonnet-5-5" }]);
  });

  it("si no queda ninguna pendiente, no llama a la IA", async () => {
    const { cliente } = supabaseFalso({ facturas: [], conta_asientos: [] });
    const llamar = vi.fn();
    expect(await proponerCuentas({ supabase: cliente, modelo: "m", llamarModelo: llamar }, "recibida", ["5"])).toEqual({ pedidas: 0, propuestas: [] });
    expect(llamar).not.toHaveBeenCalled();
  });
});
