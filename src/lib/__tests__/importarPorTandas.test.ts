import { describe, expect, it } from "vitest";
import { ErrorDeEnvio, MENSAJE_PARADA, cola, enviarPorTandas, errorDeEnvio, esFalloPasajero, mensajeErrorImportacion, pesoTotal, type Avance, type Cola } from "../importarPorTandas";

/** Reloj de mentira: cada envío «tarda» lo que diga `tarda(n.º de elementos)`. */
function banco(tarda: (n: number) => number, falla?: (n: number, envio: number) => Error | null) {
  let reloj = 0;
  const envios: number[] = [];
  const cargas: Record<string, unknown>[] = [];
  const avances: Avance[] = [];
  const esperas: number[] = [];
  return {
    envios, cargas, avances, esperas,
    opciones: {
      enviar: async (carga: Record<string, unknown>) => {
        const n = ((carga.filas as unknown[]) ?? []).length;
        cargas.push(carga);
        envios.push(n);
        const e = falla?.(n, envios.length);
        reloj += tarda(n);
        if (e) throw e;
        return n;
      },
      alRecibir: () => {},
      alAvanzar: (a: Avance) => { avances.push(a); },
      ahora: () => reloj,
      esperar: async (ms: number) => { esperas.push(ms); },
    },
  };
}
const filas = (n: number, extra: Partial<Cola<number>> = {}): Cola =>
  cola<number>({ etiqueta: "Filas", elementos: Array.from({ length: n }, (_, i) => i), inicial: 10, maximo: 80, carga: (t) => ({ filas: t }), ...extra });
const corte = () => errorDeEnvio({ code: "57014", message: "canceling statement due to statement timeout" }, "El servidor ha tardado demasiado en guardar un bloque.");

describe("qué fallos se repiten solos", () => {
  it("los cortes por tiempo, la base saturada y la conexión, sí", () => {
    expect(esFalloPasajero({ code: "57014", message: "canceling statement due to statement timeout" })).toBe(true);
    expect(esFalloPasajero({ message: "TypeError: Failed to fetch" })).toBe(true);
    expect(esFalloPasajero({ code: "PGRST003", message: "Timed out acquiring connection from connection pool." })).toBe(true);
    expect(esFalloPasajero({ status: 504, message: "" })).toBe(true);
    expect(esFalloPasajero({ code: "08006", message: "connection failure" })).toBe(true);
  });
  it("los de permisos o de datos, no", () => {
    expect(esFalloPasajero({ code: "42501", message: "ventas_sin_permiso: hace falta «Editar» en Ventas" })).toBe(false);
    expect(esFalloPasajero({ code: "P0001", message: "ventas_importacion_no_valida" })).toBe(false);
    expect(esFalloPasajero({ code: "PGRST301", message: "JWT expired", status: 401 })).toBe(false);
    expect(esFalloPasajero(null)).toBe(false);
    expect(errorDeEnvio({ code: "42501" }, "Sin permiso").reintentable).toBe(false);
  });
  it("y se explican en cristiano", () => {
    expect(mensajeErrorImportacion({ code: "57014", message: "canceling statement due to statement timeout" }, "x")).toBe("El servidor ha tardado demasiado en guardar un bloque.");
    expect(mensajeErrorImportacion({ message: "TypeError: Failed to fetch" }, "x")).toMatch(/No se ha podido hablar con el servidor/);
    expect(mensajeErrorImportacion({ code: "42501", message: "permission denied" }, "No tienes permiso.")).toBe("No tienes permiso.");
  });
});

describe("envío por tandas", () => {
  it("lo manda todo, en orden y sin repetir, y avisa del avance hasta el 100 %", async () => {
    const b = banco(() => 2000);
    const recibidos: number[] = [];
    await enviarPorTandas([filas(35)], { ...b.opciones, alRecibir: (n: number) => { recibidos.push(n); } });
    expect(b.cargas.flatMap((c) => c.filas as number[])).toEqual(Array.from({ length: 35 }, (_, i) => i));
    expect(b.envios).toEqual([10, 10, 10, 5]);
    expect(recibidos).toEqual([10, 10, 10, 5]);
    expect(b.avances[0]).toMatchObject({ etiqueta: "Filas", hecho: 0, total: 35 });
    expect(b.avances[b.avances.length - 1]).toMatchObject({ hecho: 35, total: 35 });
  });
  it("si el servidor va sobrado, las tandas crecen hasta el máximo", async () => {
    const b = banco(() => 300);
    await enviarPorTandas([filas(400)], b.opciones);
    expect(b.envios.slice(0, 7)).toEqual([10, 15, 23, 35, 53, 80, 80]);
    expect(Math.max(...b.envios)).toBe(80);
  });
  it("si tarda más de la cuenta, la siguiente tanda encoge en proporción", async () => {
    const b = banco((n) => n * 1000);
    await enviarPorTandas([filas(20)], b.opciones);
    // 10 filas en 10 s con 2,5 s de objetivo: la siguiente, de 2.
    expect(b.envios.slice(0, 3)).toEqual([10, 2, 2]);
  });
  it("una tanda que se corta por tiempo se parte por la mitad y se repite sola", async () => {
    const b = banco(() => 2000, (n) => (n > 3 ? corte() : null));
    await enviarPorTandas([filas(12)], b.opciones);
    expect(b.envios.slice(0, 3)).toEqual([10, 5, 2]);
    expect(b.cargas.filter((_, i) => b.envios[i] <= 3).flatMap((c) => c.filas as number[])).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect(b.esperas.length).toBe(2);
    expect(b.avances.some((a) => /bloques más pequeños/.test(a.aviso ?? ""))).toBe(true);
    expect(b.avances[b.avances.length - 1].aviso).toBeUndefined();
  });
  it("un solo elemento que no entra se repite unas veces y después se rinde diciendo qué hacer", async () => {
    const b = banco(() => 2000, () => corte());
    await expect(enviarPorTandas([filas(1)], { ...b.opciones, intentos: 3 })).rejects.toThrow(/tardado demasiado.*repetido 3 veces.*vuelve a pulsar «Importar»/s);
    expect(b.envios).toEqual([1, 1, 1, 1]);
  });
  it("un fallo de permisos o de datos no se repite", async () => {
    const b = banco(() => 100, () => new ErrorDeEnvio("No tienes permiso para cambiar Ventas (hace falta «Editar»).", false));
    await expect(enviarPorTandas([filas(30)], b.opciones)).rejects.toThrow(/No tienes permiso/);
    expect(b.envios).toEqual([10]);
  });
  it("el peso de cada elemento manda: un elemento gordo va solo aunque pase del tamaño", async () => {
    const b = banco(() => 2000);
    const c = cola<number>({ etiqueta: "Docs", elementos: [3, 3, 30, 3, 3], peso: (x) => x, inicial: 8, maximo: 8, carga: (t) => ({ filas: t }) });
    await enviarPorTandas([c], b.opciones);
    expect(b.cargas.map((x) => x.filas)).toEqual([[3, 3], [30], [3, 3]]);
    expect(pesoTotal([c])).toBe(42);
  });
  it("la cabecera va una sola vez, con la primera tanda; y sola si la lista está vacía", async () => {
    const b = banco(() => 2000);
    await enviarPorTandas([filas(15, { cabecera: { digitos: 8 } }), cola<number>({ etiqueta: "Maestros", elementos: [], inicial: 1, maximo: 1, carga: () => ({}), cabecera: { formas_pago: ["CON"] } })], b.opciones);
    expect(b.cargas.map((c) => Object.keys(c).join())).toEqual(["digitos,filas", "filas", "formas_pago"]);
    expect(b.avances[b.avances.length - 1]).toMatchObject({ hecho: 17, total: 17 });
  });
  it("una cabecera cuya tanda falla se vuelve a mandar con la repetición", async () => {
    const b = banco(() => 2000, (_n, envio) => (envio === 1 ? corte() : null));
    await enviarPorTandas([filas(10, { cabecera: { digitos: 8 } })], b.opciones);
    expect(b.cargas.map((c) => Object.keys(c).join())).toEqual(["digitos,filas", "digitos,filas", "filas"]);
  });
  it("se puede parar entre tandas", async () => {
    const b = banco(() => 2000);
    let n = 0;
    await expect(enviarPorTandas([filas(50)], { ...b.opciones, parar: () => ++n > 2 })).rejects.toThrow(MENSAJE_PARADA);
    expect(b.envios).toEqual([10, 10]);
  });
});
