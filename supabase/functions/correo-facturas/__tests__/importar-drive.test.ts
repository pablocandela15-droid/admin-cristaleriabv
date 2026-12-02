import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  FICHEROS_EN_PARALELO,
  AYUDA_PERMISO,
  avanzarImportacion,
  comprobarCarpeta,
  type DependenciasImportar,
  type DriveLector,
  type FicheroListado,
  idCarpetaDeEnlace,
  type Importacion,
  MAX_FICHEROS_VUELTA,
  puedeLeerTodo,
  repartirHijos,
  TIPO_CARPETA,
  vueltaImportaciones,
} from "../importar-drive.ts";
import { descripcionCopia, DRIVE_EN_PARALELO, MS_DRIVE_VUELTA, type NuevoAdjunto, pasarADrive, type Dependencias } from "../motor.ts";

const ID = "1AbCdEfGhIjKlMnOpQrStUv";
const LECTURA = "https://www.googleapis.com/auth/drive.readonly";

describe("idCarpetaDeEnlace", () => {
  it("saca el id de los enlaces de carpeta de Drive", () => {
    expect(idCarpetaDeEnlace(`https://drive.google.com/drive/folders/${ID}?usp=sharing`)).toBe(ID);
    expect(idCarpetaDeEnlace(`https://drive.google.com/drive/u/0/folders/${ID}`)).toBe(ID);
    expect(idCarpetaDeEnlace(`https://drive.google.com/open?id=${ID}`)).toBe(ID);
    expect(idCarpetaDeEnlace(`  ${ID}  `)).toBe(ID);
  });
  it("rechaza lo que no es de Google o no trae id", () => {
    expect(idCarpetaDeEnlace("")).toBeNull();
    expect(idCarpetaDeEnlace(`https://evil.example.com/drive/folders/${ID}`)).toBeNull();
    expect(idCarpetaDeEnlace("https://drive.google.com/drive/my-drive")).toBeNull();
    expect(idCarpetaDeEnlace("carpeta de facturas")).toBeNull();
  });
});

describe("permisos y carpeta", () => {
  it("drive.file no basta; drive.readonly o drive sí", () => {
    expect(puedeLeerTodo(["https://www.googleapis.com/auth/drive.file"])).toBe(false);
    expect(puedeLeerTodo([LECTURA])).toBe(true);
    expect(puedeLeerTodo(["https://www.googleapis.com/auth/drive"])).toBe(true);
  });

  const lector = (alcances: string[], meta: FicheroListado | null): DriveLector => ({
    alcances: async () => alcances,
    metadatos: async () => meta,
    hijos: async () => [],
    descargar: async () => new Uint8Array(),
  });

  it("explica qué falta antes de crear la importación", async () => {
    expect(await comprobarCarpeta(null, ID)).toMatchObject({ ok: false, error: expect.stringContaining("GOOGLE_REFRESH_TOKEN") });
    expect(await comprobarCarpeta(lector(["https://www.googleapis.com/auth/drive.file"], null), ID)).toEqual({ ok: false, error: AYUDA_PERMISO });
    expect(await comprobarCarpeta(lector([LECTURA], null), ID)).toMatchObject({ ok: false, error: expect.stringContaining("No encuentro") });
    expect(await comprobarCarpeta(lector([LECTURA], { id: ID, name: "a.pdf", mimeType: "application/pdf" }), ID))
      .toMatchObject({ ok: false, error: expect.stringContaining("no es de una carpeta") });
    expect(await comprobarCarpeta(lector([LECTURA], { id: ID, name: "Facturas 2025", mimeType: TIPO_CARPETA }), ID))
      .toEqual({ ok: true, nombre: "Facturas 2025" });
  });
});

describe("repartirHijos", () => {
  it("subcarpetas a la cola; solo PDF a leer; fotos, promociones y lo demás fuera", () => {
    const r = repartirHijos([
      { id: "carpetaA0001", name: "Enero", mimeType: TIPO_CARPETA },
      { id: "raizFACT0001", name: "FACTURAS", mimeType: TIPO_CARPETA },
      { id: "pdf000000001", name: "R1865.pdf", mimeType: "application/pdf", size: "120000", createdTime: "2026-01-10T10:00:00Z" },
      { id: "foto00000001", name: "ticket.jpg", mimeType: "image/jpeg", size: "300000" },
      { id: "logo00000001", name: "logo.png", mimeType: "image/png", size: "2000" },
      { id: "gdoc00000001", name: "Notas", mimeType: "application/vnd.google-apps.document" },
      { id: "xlsx00000001", name: "cuentas.xlsx", mimeType: "application/vnd.ms-excel", size: "9000" },
      { id: "copia0000001", name: "R1.pdf", mimeType: "application/pdf", size: "9000", description: descripcionCopia("correo") },
      { id: "enorme000001", name: "escaneo.pdf", mimeType: "application/pdf", size: String(40 * 1024 * 1024) },
      { id: "promo0000001", name: "Ofertas_diciembre.pdf", mimeType: "application/pdf", size: "90000" },
      { id: "promoCarp001", name: "Promociones", mimeType: TIPO_CARPETA },
    ], "raizFACT0001");
    expect(r.carpetas).toEqual(["carpetaA0001"]);
    expect(r.ficheros.map((f) => f.id)).toEqual(["pdf000000001"]);
    expect(r.ficheros[0]).toMatchObject({ nombre: "R1865.pdf", mime: "application/pdf", bytes: 120000, creado: "2026-01-10T10:00:00Z" });
    expect(r.saltados).toBe(4); // la foto, la imagen pequeña, el PDF enorme y la promoción
  });
});

// ─── Importación completa con dobles ────────────────────────────────────────

function montar(arbol: Record<string, FicheroListado[]>, opciones: { creado_por?: string | null } = {}) {
  const adjuntos: Array<NuevoAdjunto & { id: number; trabajo_id?: string; copia_path?: string | null; intentos: number; created_at: string }> = [];
  const ocr: Array<{ usuario: string; nombre: string }> = [];
  const descargados: string[] = [];
  const consultas: string[][] = [];
  const inventario: string[] = [];
  let n = 0;
  const imp: Importacion = {
    id: "imp-1", carpeta_id: "raiz00000001", nombre: "Facturas viejas", creado_por: opciones.creado_por === undefined ? "u1" : opciones.creado_por,
    carpetas: ["raiz00000001"], ficheros: [], carpetas_vistas: 0, encontrados: 0, leidos: 0, repetidos: 0, saltados: 0, errores: 0,
  };
  const guardados: Record<string, unknown>[] = [];
  // Los que acaban en «dup» son el mismo fichero (mismo contenido).
  const contenido = (id: string) => {
    const b = new Uint8Array(30_000);
    b.set(new TextEncoder().encode(id.endsWith("dup") ? "dup" : id));
    return b;
  };
  const d: DependenciasImportar = {
    repo: {
      cuentasActivas: async () => [],
      reclamar: async () => null,
      soltar: async () => {},
      contrasena: async () => null,
      shaYaLeido: async (sha) => adjuntos.some((a) => a.sha256 === sha && a.estado !== "repetido"),
      insertarAdjunto: async (a) => {
        if (a.drive_origen_id && adjuntos.some((x) => x.drive_origen_id === a.drive_origen_id)) return null;
        adjuntos.push({ ...a, id: ++n, intentos: 0, created_at: new Date().toISOString() });
        return n;
      },
      actualizarAdjunto: async (id, c) => void Object.assign(adjuntos.find((a) => a.id === id)!, c),
      adjuntosPendientes: async () =>
        adjuntos.filter((a) => a.estado === "leyendo").map((a) => ({
          id: a.id, origen: a.origen, nombre: a.nombre, mime: a.mime, recibido_at: a.recibido_at, trabajo_id: a.trabajo_id ?? null,
          copia_path: a.copia_path ?? null, intentos: a.intentos, created_at: a.created_at,
        })),
      estadoLectura: async () => ({ estado: "completado", facturaId: 5, proveedor: "Vidrios Levante", fecha: "2025-03-02" }),
      descargar: async () => new Uint8Array(30_000),
      guardarCopia: async (id) => `correo/2026/12/${id}.pdf`,
      borrarCopia: async () => {},
      iniciarOcr: async ({ usuario, nombre }) => {
        ocr.push({ usuario, nombre });
        return `t${ocr.length}`;
      },
    },
    imp: {
      activas: async () => [{ id: imp.id }],
      reclamar: async () => ({ ...imp, carpetas: [...imp.carpetas], ficheros: [...imp.ficheros] }),
      guardar: async (_id, c) => {
        guardados.push(c);
        Object.assign(imp, c);
      },
      yaImportado: async (id) => adjuntos.some((a) => a.drive_origen_id === id),
      inventariar: async (_id, hs) => void inventario.push(...hs.map((h) => h.id)),
    },
    lector: {
      alcances: async () => [LECTURA],
      metadatos: async () => null,
      hijos: async (cs) => {
        consultas.push([...cs]);
        return cs.flatMap((c) => arbol[c] ?? []);
      },
      descargar: async (id) => {
        descargados.push(id);
        return contenido(id);
      },
    },
    sha256: async (b) => createHash("sha256").update(b).digest("hex"),
    ahora: () => new Date("2026-12-01T10:00:00Z"),
  };
  return { d, imp, adjuntos, ocr, descargados, guardados, consultas, inventario };
}

const pdf = (id: string, nombre = `${id}.pdf`): FicheroListado => ({ id, name: nombre, mimeType: "application/pdf", size: "30000", createdTime: "2025-03-01T09:00:00Z" });

describe("avanzarImportacion", () => {
  it("recorre la carpeta y sus subcarpetas, pasa cada PDF por el OCR a nombre de quien la pidió y termina", async () => {
    const { d, imp, adjuntos, ocr } = montar({
      raiz00000001: [pdf("fA000000001"), { id: "sub000000001", name: "2025", mimeType: TIPO_CARPETA }],
      sub000000001: [pdf("fB000000001"), pdf("fC00000dup"), pdf("fD00000dup")],
    });
    const r = await avanzarImportacion(d, { ...imp, carpetas: [...imp.carpetas] });
    expect(r).toMatchObject({ leidos: 3, repetidos: 1, errores: 0, terminada: true, error: null });
    expect(ocr.every((o) => o.usuario === "u1")).toBe(true);
    expect(ocr.map((o) => o.nombre)).toEqual(["fA000000001.pdf", "fB000000001.pdf", "fC00000dup.pdf"]);
    expect(adjuntos.map((a) => [a.drive_origen_id, a.estado])).toEqual([
      ["fA000000001", "leyendo"], ["fB000000001", "leyendo"], ["fC00000dup", "leyendo"], ["fD00000dup", "repetido"],
    ]);
    expect(adjuntos[0]).toMatchObject({ origen: "drive", importacion_id: "imp-1", cuenta_id: null, uid: null, asunto: "Drive · Facturas viejas",
      recibido_at: "2025-03-01T09:00:00.000Z" });
    expect(imp).toMatchObject({ estado: "terminada", carpetas: [], ficheros: [], carpetas_vistas: 2, encontrados: 4, leidos: 3, repetidos: 1, lease_hasta: null });
  });

  it("en tandas: como mucho MAX_FICHEROS_VUELTA ficheros por vuelta, y sigue donde lo dejó", async () => {
    const muchos = Array.from({ length: MAX_FICHEROS_VUELTA + 3 }, (_, i) => pdf(`f${String(i).padStart(10, "0")}`));
    const { d, imp, ocr } = montar({ raiz00000001: muchos });
    const r1 = await avanzarImportacion(d, { ...imp, carpetas: [...imp.carpetas] });
    expect(r1).toMatchObject({ leidos: MAX_FICHEROS_VUELTA, terminada: false });
    expect(imp).toMatchObject({ estado: "leyendo", encontrados: MAX_FICHEROS_VUELTA + 3 });
    expect((imp as Importacion).ficheros).toHaveLength(3);
    const r2 = await avanzarImportacion(d, { ...imp, carpetas: [...imp.carpetas], ficheros: [...imp.ficheros] });
    expect(r2).toMatchObject({ leidos: 3, terminada: true });
    expect(new Set(ocr.map((o) => o.nombre)).size).toBe(MAX_FICHEROS_VUELTA + 3);
  });

  it("lee varios a la vez (FICHEROS_EN_PARALELO) y no pasa dos veces por el OCR copias iguales de la misma tanda", async () => {
    const { d, imp, ocr, adjuntos } = montar({
      raiz00000001: [pdf("fA000000001"), pdf("fB00000dup"), pdf("fC00000dup"), pdf("fD000000001"), pdf("fE000000001"), pdf("fF000000001")],
    });
    let aLaVez = 0;
    let maximo = 0;
    const descargar = d.lector!.descargar;
    d.lector!.descargar = async (id) => {
      maximo = Math.max(maximo, ++aLaVez);
      await new Promise((r) => setTimeout(r, 5));
      aLaVez--;
      return descargar(id);
    };
    const r = await avanzarImportacion(d, { ...imp, carpetas: [...imp.carpetas] });
    expect(maximo).toBe(FICHEROS_EN_PARALELO);
    expect(r).toMatchObject({ leidos: 5, repetidos: 1, terminada: true });
    expect(ocr).toHaveLength(5);
    expect(adjuntos.filter((a) => a.estado === "repetido")).toHaveLength(1);
  });

  it("un fichero ya importado no se vuelve a leer", async () => {
    const { d, imp, descargados } = montar({ raiz00000001: [pdf("fA000000001")] });
    await avanzarImportacion(d, { ...imp, carpetas: ["raiz00000001"] });
    const r = await avanzarImportacion(d, { ...imp, carpetas: ["raiz00000001"], ficheros: [], estado: "leyendo" } as Importacion);
    expect(r).toMatchObject({ leidos: 0, saltados: 1 });
    expect(descargados).toEqual(["fA000000001"]);
  });

  it("si falla un fichero, apunta el error y sigue con los demás", async () => {
    const { d, imp, adjuntos } = montar({ raiz00000001: [pdf("fA000000001"), pdf("fB000000001")] });
    const orig = d.repo.iniciarOcr;
    d.repo.iniciarOcr = async (o) => (o.nombre.startsWith("fA") ? Promise.reject(new Error("cubo lleno")) : orig(o));
    const r = await avanzarImportacion(d, { ...imp, carpetas: [...imp.carpetas] });
    expect(r).toMatchObject({ leidos: 1, errores: 1, terminada: true });
    expect(adjuntos[0]).toMatchObject({ estado: "error", error: "OCR: cubo lleno" });
    expect(imp).toMatchObject({ errores: 1, ultimo_error: expect.stringContaining("cubo lleno") });
  });

  it("sin Drive o sin quien la pidió, se para con un error claro", async () => {
    const a = montar({}, { creado_por: null });
    expect((await avanzarImportacion(a.d, a.imp)).error).toMatch(/vuelve a pegar el enlace/);
    expect(a.imp).toMatchObject({ estado: "error" });
    const b = montar({});
    b.d.lector = null;
    expect((await avanzarImportacion(b.d, b.imp)).error).toMatch(/Falta conectar Google Drive/);
    expect(b.imp).toMatchObject({ estado: "error" });
  });

  it("un fallo de red al listar no la para: se reintenta en la siguiente vuelta", async () => {
    const { d, imp } = montar({});
    d.lector!.hijos = async () => Promise.reject(new Error("Sin conexión con Google Drive: timeout"));
    const r = await avanzarImportacion(d, { ...imp, carpetas: [...imp.carpetas] });
    expect(r.error).toMatch(/Sin conexión/);
    expect((imp as Importacion & { estado?: string }).estado).toBeUndefined();
    expect(imp.carpetas).toEqual(["raiz00000001"]);
  });

  it("mira las carpetas de 25 en 25 (una consulta a Drive por lote)", async () => {
    const subs = Array.from({ length: 60 }, (_, i) => `sub${String(i).padStart(9, "0")}`);
    const arbol: Record<string, FicheroListado[]> = { raiz00000001: subs.map((id) => ({ id, name: id, mimeType: TIPO_CARPETA })) };
    for (const s of subs) arbol[s] = [pdf(`f${s}`)];
    const { d, imp, consultas } = montar(arbol);
    // Primera vuelta: lista la raíz y luego las subcarpetas de 25 en 25 mientras quepan ficheros en la tanda.
    await avanzarImportacion(d, { ...imp, carpetas: [...imp.carpetas] });
    expect(consultas[0]).toHaveLength(1);
    expect(consultas.slice(1).every((c) => c.length <= 25)).toBe(true);
    let vueltas = 0;
    while ((imp as Importacion & { estado?: string }).estado !== "terminada" && vueltas++ < 20) {
      await avanzarImportacion(d, { ...imp, carpetas: [...imp.carpetas], ficheros: [...imp.ficheros] });
    }
    expect(imp).toMatchObject({ estado: "terminada", carpetas_vistas: 61, encontrados: 60, leidos: 60 });
    expect(consultas.map((c) => c.length)).toEqual([1, 25, 25, 10]);
  });

  it("inventario: apunta todo lo que hay, sin descargar ni pasar nada por el OCR", async () => {
    const { d, imp, inventario, ocr, descargados } = montar({
      raiz00000001: [pdf("fA000000001"), { id: "sub000000001", name: "2025", mimeType: TIPO_CARPETA },
        { id: "foto00000001", name: "ticket.jpg", mimeType: "image/jpeg", size: "300000" }],
      sub000000001: [pdf("fB000000001")],
    }, { creado_por: null });
    const r = await avanzarImportacion(d, { ...imp, modo: "inventario", carpetas: [...imp.carpetas] });
    expect(r).toMatchObject({ terminada: true, error: null, leidos: 0 });
    expect(inventario.sort()).toEqual(["fA000000001", "fB000000001", "foto00000001", "sub000000001"]);
    expect(ocr).toEqual([]);
    expect(descargados).toEqual([]);
    expect(imp).toMatchObject({ estado: "terminada", carpetas_vistas: 2, encontrados: 3 });
  });

  it("vueltaImportaciones salta las que ya lee otro", async () => {
    const { d } = montar({ raiz00000001: [pdf("fA000000001")] });
    d.imp.reclamar = async () => null;
    expect(await vueltaImportaciones(d)).toEqual([]);
  });
});

describe("después del OCR, la copia va a FACTURAS / Proveedor / Mes", () => {
  it("como los del correo, con su propia descripción", async () => {
    const { d, adjuntos } = montar({ raiz00000001: [pdf("fA000000001", "Factura marzo.pdf")] });
    await avanzarImportacion(d, { ...(await d.imp.reclamar("imp-1"))! });
    const subidas: Array<{ ruta: string; descripcion?: string }> = [];
    const dm: Dependencias = {
      repo: d.repo,
      drive: {
        asegurarCarpeta: async (nombre, padre) => (padre === "root" ? `id-${nombre}` : `${padre}/${nombre}`),
        asegurarRuta: async (raiz, tramos) => [raiz, ...tramos].join("/"),
        subir: async (carpeta, nombre, _t, _b, descripcion) => {
          subidas.push({ ruta: `${carpeta}/${nombre}`, descripcion });
          return { id: "driveFile1234" };
        },
      },
      abrirImap: async () => Promise.reject(new Error("no")),
      descifrar: async () => "",
      parsear: async () => Promise.reject(new Error("no")),
      sha256: d.sha256,
    };
    const r = await pasarADrive(dm);
    expect(r.subidos).toBe(1);
    expect(subidas).toEqual([{ ruta: "id-FACTURAS/Vidrios Levante/2025-03 Marzo/Factura marzo.pdf", descripcion: "Importada de Drive · Cristalería BV" }]);
    expect(adjuntos[0]).toMatchObject({ estado: "guardado", drive_ruta: "FACTURAS / Vidrios Levante / 2025-03 Marzo / Factura marzo.pdf" });
  });

  it("sube varios a la vez sin crear dos veces la misma carpeta de proveedor o mes", async () => {
    const pdfs = Array.from({ length: 7 }, (_, i) => pdf(`f${String(i).padStart(10, "0")}`));
    const { d, adjuntos } = montar({ raiz00000001: pdfs });
    await avanzarImportacion(d, { ...(await d.imp.reclamar("imp-1"))! });
    const creadas: string[] = [];
    let aLaVez = 0;
    let maximo = 0;
    const dm: Dependencias = {
      repo: d.repo,
      drive: {
        asegurarCarpeta: async (nombre, padre) => {
          creadas.push(`${padre}/${nombre}`);
          await new Promise((r) => setTimeout(r, 5));
          return padre === "root" ? `id-${nombre}` : `${padre}/${nombre}`;
        },
        asegurarRuta: async () => Promise.reject(new Error("no se usa")),
        subir: async () => {
          maximo = Math.max(maximo, ++aLaVez);
          await new Promise((r) => setTimeout(r, 5));
          aLaVez--;
          return { id: "driveFile1234" };
        },
      },
      abrirImap: async () => Promise.reject(new Error("no")),
      descifrar: async () => "",
      parsear: async () => Promise.reject(new Error("no")),
      sha256: d.sha256,
    };
    const r = await pasarADrive(dm);
    expect(r.subidos).toBe(7);
    expect(maximo).toBe(DRIVE_EN_PARALELO);
    expect(creadas).toEqual(["root/FACTURAS", "id-FACTURAS/Vidrios Levante", "id-FACTURAS/Vidrios Levante/2025-03 Marzo"]);
    expect(adjuntos.every((a) => a.estado === "guardado")).toBe(true);
  });

  it("la copia a Drive no pasa de MS_DRIVE_VUELTA: deja tiempo a las importaciones", async () => {
    const pdfs = Array.from({ length: 12 }, (_, i) => pdf(`f${String(i).padStart(10, "0")}`));
    const { d } = montar({ raiz00000001: pdfs });
    await avanzarImportacion(d, { ...(await d.imp.reclamar("imp-1"))! });
    let reloj = 1_000_000;
    const ahora = vi.spyOn(Date, "now").mockImplementation(() => reloj);
    try {
      const dm: Dependencias = {
        repo: d.repo,
        drive: {
          asegurarCarpeta: async (nombre, padre) => `${padre}/${nombre}`,
          asegurarRuta: async () => Promise.reject(new Error("no se usa")),
          subir: async () => {
            reloj += MS_DRIVE_VUELTA / 2;
            return { id: "driveFile1234" };
          },
        },
        abrirImap: async () => Promise.reject(new Error("no")),
        descifrar: async () => "",
        parsear: async () => Promise.reject(new Error("no")),
        sha256: d.sha256,
        limite: reloj + 10 * MS_DRIVE_VUELTA,
      };
      const r = await pasarADrive(dm);
      // Primera tanda (5) dentro del tope; tras ella el reloj ya lo ha pasado.
      expect(r.subidos).toBe(DRIVE_EN_PARALELO);
    } finally {
      ahora.mockRestore();
    }
  });
});

