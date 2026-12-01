import { describe, expect, it } from "vitest";
import { ClienteImap, entrecomillar, ErrorImap, LectorImap, type TransporteImap } from "../imap.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Servidor IMAP de mentira: responde a cada comando con lo que diga `guion`. */
function servidor(guion: (cmd: string, tag: string) => string, saludo = "* OK IMAP listo\r\n") {
  const enviados: string[] = [];
  const cola: Uint8Array[] = [enc.encode(saludo)];
  let cerrado = false;
  const t: TransporteImap = {
    async leer() {
      if (cerrado) return null;
      return cola.shift() ?? null;
    },
    async escribir(d) {
      const linea = dec.decode(d).replace(/\r\n$/, "");
      enviados.push(linea);
      const [tag, ...resto] = linea.split(" ");
      const r = guion(resto.join(" "), tag);
      // Llega en trozos pequeños para probar el lector.
      const b = enc.encode(r);
      for (let i = 0; i < b.length; i += 7) cola.push(b.slice(i, i + 7));
    },
    cerrar() {
      cerrado = true;
    },
  };
  return { t, enviados };
}

describe("LectorImap", () => {
  it("separa respuestas con literales", () => {
    const l = new LectorImap();
    l.anadir(enc.encode("* 1 FETCH (UID 7 BODY[] {5}\r\nHo"));
    expect(l.siguiente()).toBeNull();
    l.anadir(enc.encode("la!)\r\nA1 OK hecho\r\n"));
    const r = l.siguiente()!;
    expect(r.texto).toBe("* 1 FETCH (UID 7 BODY[] {5})");
    expect(dec.decode(r.literales[0])).toBe("Hola!");
    expect(l.siguiente()!.texto).toBe("A1 OK hecho");
    expect(l.siguiente()).toBeNull();
  });
});

describe("ClienteImap", () => {
  it("entra, abre en solo lectura, busca y descarga sin marcar como leído", async () => {
    const correo = "Subject: Factura\r\n\r\nAdjunto factura";
    const { t, enviados } = servidor((cmd, tag) => {
      if (cmd.startsWith("LOGIN")) return `${tag} OK dentro\r\n`;
      if (cmd.startsWith("EXAMINE")) return `* 3 EXISTS\r\n* OK [UIDVALIDITY 99] v\r\n* OK [UIDNEXT 13] n\r\n${tag} OK [READ-ONLY] ok\r\n`;
      if (cmd.startsWith("UID SEARCH")) return `* SEARCH 12 10 11\r\n${tag} OK\r\n`;
      if (cmd.startsWith("UID FETCH 10:12 (UID RFC822.SIZE)")) return `* 1 FETCH (UID 10 RFC822.SIZE 100)\r\n* 2 FETCH (RFC822.SIZE 200 UID 11)\r\n${tag} OK\r\n`;
      if (cmd.startsWith("UID FETCH 11 (UID BODY.PEEK[])")) return `* 2 FETCH (UID 11 BODY[] {${correo.length}}\r\n${correo})\r\n${tag} OK\r\n`;
      if (cmd === "LOGOUT") return `* BYE\r\n${tag} OK\r\n`;
      return `${tag} BAD ?\r\n`;
    });
    const c = new ClienteImap(t, 2000);
    await c.saludo();
    await c.login("info@cristaleria.es", 'cla"ve\\x');
    expect(enviados[0]).toBe('A1 LOGIN "info@cristaleria.es" "cla\\"ve\\\\x"');
    expect(await c.abrir("INBOX")).toEqual({ uidValidity: 99, uidNext: 13, existentes: 3 });
    expect(enviados[1]).toBe('A2 EXAMINE "INBOX"');
    expect(await c.buscar("UID 10:*")).toEqual([10, 11, 12]);
    expect([...(await c.tamanos("10:12")).entries()]).toEqual([[10, 100], [11, 200]]);
    expect(dec.decode((await c.correo(11))!)).toBe(correo);
    await c.salir();
  });

  it("un login rechazado da un error claro y sin la contraseña", async () => {
    const { t } = servidor((cmd, tag) => `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
    const c = new ClienteImap(t, 2000);
    await c.saludo();
    const e = await c.login("a@b.es", "secreta123").catch((x) => x);
    expect(e).toBeInstanceOf(ErrorImap);
    expect(e.motivo).toBe("login");
    expect(e.message).not.toContain("secreta123");
  });

  it("entrecomillar rechaza saltos de línea", () => {
    expect(() => entrecomillar("a\r\nb")).toThrow(ErrorImap);
  });
});
