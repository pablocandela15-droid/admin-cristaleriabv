import { describe, expect, it } from "vitest";
import { ClienteImap, type TransporteImap } from "../imap.ts";
import { criterioBusqueda, type CorreoParseado, type Cuenta, type Dependencias, type EstadoLectura, type NuevoAdjunto, vuelta } from "../motor.ts";

const enc = new TextEncoder();

function imapFalso(uids: number[], uidNext: number): ClienteImap {
  const cola: Uint8Array[] = [];
  const t: TransporteImap = {
    async leer() {
      return cola.shift() ?? null;
    },
    async escribir(d) {
      const [tag, ...r] = new TextDecoder().decode(d).trim().split(" ");
      const cmd = r.join(" ");
      let out = `${tag} OK\r\n`;
      if (cmd.startsWith("EXAMINE")) out = `* OK [UIDVALIDITY 5]\r\n* OK [UIDNEXT ${uidNext}]\r\n${tag} OK\r\n`;
      else if (cmd.startsWith("UID SEARCH")) out = `* SEARCH ${uids.join(" ")}\r\n${tag} OK\r\n`;
      else if (cmd.includes("RFC822.SIZE")) out = uids.map((u, i) => `* ${i + 1} FETCH (UID ${u} RFC822.SIZE 50)\r\n`).join("") + `${tag} OK\r\n`;
      else if (cmd.includes("BODY.PEEK[]")) {
        const uid = Number(/UID FETCH (\d+)/.exec(cmd)![1]);
        const cuerpo = `uid-${uid}`;
        out = `* 1 FETCH (UID ${uid} BODY[] {${cuerpo.length}}\r\n${cuerpo})\r\n${tag} OK\r\n`;
      }
      cola.push(enc.encode(out));
    },
    cerrar() {},
  };
  return new ClienteImap(t, 1000);
}

const PDF = (n: number) => new Uint8Array(2000).fill(n);

function montar(correos: Record<string, CorreoParseado>, opciones: { estados?: Record<string, EstadoLectura>; drive?: boolean } = {}) {
  const cuenta: Cuenta = {
    id: "c1", nombre: "Info", email: "info@cristaleria.es", servidor: "imap.cristaleria.es", puerto: 993, usuario: "info",
    carpeta: "INBOX", creado_por: "u1", uid_validity: 5, ultimo_uid: 9, correos_revisados: 0, adjuntos_leidos: 0,
  };
  const adjuntos: Array<NuevoAdjunto & { id: number; trabajo_id?: string; copia_path?: string | null; intentos: number; created_at: string; drive_ruta?: string }> = [];
  const cambiosCuenta: Record<string, unknown>[] = [];
  const subidosDrive: string[] = [];
  const ocr: string[] = [];
  let n = 0;
  const d: Dependencias = {
    repo: {
      cuentasActivas: async () => [cuenta],
      reclamar: async () => cuenta,
      soltar: async (_id, c) => void cambiosCuenta.push(c),
      contrasena: async () => "v1.x.y",
      shaYaLeido: async (sha) => adjuntos.some((a) => a.sha256 === sha && a.estado !== "repetido"),
      insertarAdjunto: async (a) => {
        adjuntos.push({ ...a, id: ++n, intentos: 0, created_at: new Date().toISOString() });
        return n;
      },
      actualizarAdjunto: async (id, c) => void Object.assign(adjuntos.find((a) => a.id === id)!, c),
      adjuntosPendientes: async () =>
        adjuntos.filter((a) => a.estado === "leyendo").map((a) => ({
          id: a.id, nombre: a.nombre, mime: a.mime, recibido_at: a.recibido_at, trabajo_id: a.trabajo_id ?? null,
          copia_path: a.copia_path ?? null, intentos: a.intentos, created_at: a.created_at,
        })),
      estadoLectura: async (t) => opciones.estados?.[t] ?? { estado: "paginas", facturaId: null, proveedor: null, fecha: null },
      descargar: async () => PDF(1),
      guardarCopia: async (id) => `correo/2026/12/${id}.pdf`,
      borrarCopia: async () => {},
      iniciarOcr: async ({ nombre }) => {
        ocr.push(nombre);
        return `t${ocr.length}`;
      },
    },
    drive: opciones.drive === false ? null : {
      asegurarCarpeta: async (nombre, padre) => (padre === "root" ? `id-${nombre}` : `${padre}/${nombre}`),
      asegurarRuta: async (raiz, tramos) => [raiz, ...tramos].join("/"),
      subir: async (carpeta, nombre) => {
        subidosDrive.push(`${carpeta}/${nombre}`);
        return { id: "driveFile1234" };
      },
    },
    abrirImap: async () => imapFalso([9, 10, 11, 12], 13),
    descifrar: async () => "clave",
    parsear: async (b) => correos[new TextDecoder().decode(b)] ?? { asunto: null, remitente: null, messageId: null, fecha: null, texto: null, html: null, adjuntos: [] },
    sha256: async (b) => String(b[0]).padStart(64, "0"),
    ahora: () => new Date("2026-12-01T12:00:00Z"),
  };
  return { d, adjuntos, cambiosCuenta, subidosDrive, ocr };
}

const correo = (asunto: string, adjuntos: CorreoParseado["adjuntos"], texto = ""): CorreoParseado => ({
  asunto, remitente: "Proveedor <p@p.es>", messageId: "<m>", fecha: new Date("2026-11-30T10:00:00Z"), texto, html: null, adjuntos,
});

describe("vuelta", () => {
  it("solo lee los correos que dicen adjunto/factura, solo sus PDF/imágenes, y no repite ficheros", async () => {
    const pdf = (n: number, nombre = `f${n}.pdf`) => ({ nombre, mime: "application/pdf", disposicion: "attachment", contenido: PDF(n) });
    const { d, adjuntos, cambiosCuenta, ocr } = montar({
      "uid-10": correo("Factura noviembre", [pdf(2), { nombre: "logo.png", mime: "image/png", disposicion: "inline", contenido: new Uint8Array(500) }]),
      "uid-11": correo("Hola", [pdf(3)], "nada que ver"),
      "uid-12": correo("Reenvío", [pdf(2, "otra.pdf")], "Te lo he adjuntado"),
    });
    const r = await vuelta(d);
    expect(ocr).toEqual(["f2.pdf"]);
    expect(adjuntos.map((a) => [a.uid, a.nombre, a.estado])).toEqual([[10, "f2.pdf", "leyendo"], [12, "otra.pdf", "repetido"]]);
    expect(adjuntos[0].trabajo_id).toBe("t1");
    expect(adjuntos[0].copia_path).toBe("correo/2026/12/1.pdf");
    expect(r.cuentas[0]).toMatchObject({ correos: 3, conPalabra: 2, adjuntos: 1, repetidos: 1, error: null });
    expect(cambiosCuenta.at(-1)).toMatchObject({ ultimo_uid: 12, uid_validity: 5, ultimo_error: null, lease_hasta: null });
  });

  it("lleva a Drive lo terminado, en Proveedor / AAAA-MM Mes, y espera lo que sigue leyéndose", async () => {
    const { d, adjuntos, subidosDrive } = montar(
      { "uid-10": correo("Factura", [{ nombre: "R1865.pdf", mime: "application/pdf", disposicion: "attachment", contenido: PDF(7) }]) },
      { estados: { t1: { estado: "completado", facturaId: 44, proveedor: "CASH ELCHE", fecha: "2026-11-27" } } },
    );
    await vuelta(d); // lee el correo y crea el trabajo t1
    expect(adjuntos[0].estado).toBe("leyendo");
    await vuelta(d); // t1 ya está completado → Drive
    expect(subidosDrive).toEqual(["id-FACTURAS/CASH ELCHE/2026-11 Noviembre/R1865.pdf"]);
    expect(adjuntos[0]).toMatchObject({ estado: "guardado", factura_id: 44, drive_ruta: "FACTURAS / CASH ELCHE / 2026-11 Noviembre / R1865.pdf", copia_path: null });
  });

  it("sin Drive configurado, los adjuntos esperan", async () => {
    const { d, adjuntos } = montar(
      { "uid-10": correo("Factura", [{ nombre: "a.pdf", mime: "application/pdf", disposicion: null, contenido: PDF(8) }]) },
      { drive: false, estados: { t1: { estado: "completado", facturaId: 1, proveedor: "X", fecha: "2026-11-01" } } },
    );
    await vuelta(d);
    const r = await vuelta(d);
    expect(r.drive).toMatchObject({ sinDrive: true, esperando: 1 });
    expect(adjuntos[0].estado).toBe("leyendo");
  });
});

describe("cada hora", () => {
  it("el cron no vuelve a leer una cuenta mirada hace menos de una hora; «Revisar ahora» sí", async () => {
    const pdf = (n: number) => ({ nombre: `f${n}.pdf`, mime: "application/pdf", disposicion: "attachment", contenido: PDF(n) });
    const { d, ocr } = montar({ "uid-10": correo("Factura", [pdf(2)]) });
    const cuenta = await d.repo.reclamar("c1");
    d.repo.cuentasActivas = async () => [{ ...cuenta!, revisado_at: "2026-12-01T11:30:00Z" }];
    expect((await vuelta(d)).cuentas).toEqual([]);
    expect(ocr).toEqual([]);
    await vuelta(d, undefined, true);
    expect(ocr).toEqual(["f2.pdf"]);
    d.repo.cuentasActivas = async () => [{ ...cuenta!, revisado_at: "2026-12-01T10:59:00Z" }];
    expect((await vuelta(d)).cuentas).toHaveLength(1);
  });
});

describe("remitentes excluidos", () => {
  it("no lee los correos de Google, ChatGPT… aunque digan factura", async () => {
    const pdf = (n: number) => ({ nombre: `f${n}.pdf`, mime: "application/pdf", disposicion: "attachment", contenido: PDF(n) });
    const { d, ocr } = montar({
      "uid-10": { ...correo("Tu factura de Google Workspace", [pdf(2)]), remitente: "Google Payments <payments-noreply@google.com>" },
      "uid-11": { ...correo("Factura ChatGPT Plus", [pdf(3)]), remitente: "OpenAI <billing@tm.openai.com>" },
      "uid-12": correo("Factura", [pdf(4)]),
    });
    d.repo.remitentesExcluidos = async () => ["google.com", "openai.com"];
    await vuelta(d);
    expect(ocr).toEqual(["f4.pdf"]);
  });
});

describe("criterioBusqueda", () => {
  it("desde el último UID o, la primera vez, los últimos 7 días", () => {
    const ahora = new Date("2026-12-01T12:00:00Z");
    expect(criterioBusqueda({ ultimo_uid: 9 }, ahora, true)).toBe("UID 10:*");
    expect(criterioBusqueda({ ultimo_uid: null }, ahora, true)).toBe("SINCE 24-Nov-2026");
    expect(criterioBusqueda({ ultimo_uid: 9 }, ahora, false)).toBe("SINCE 24-Nov-2026");
  });
});
