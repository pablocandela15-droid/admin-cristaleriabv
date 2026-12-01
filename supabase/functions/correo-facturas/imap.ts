// ============================================================================
//  correo-facturas/imap.ts · Cliente IMAP mínimo (solo lectura)
// ----------------------------------------------------------------------------
//  Lo justo para leer un buzón: LOGIN, SELECT (EXAMINE: solo lectura, no marca
//  nada como leído), UID SEARCH, UID FETCH BODY.PEEK[] y LOGOUT, sobre TLS
//  (puerto 993). Vale para Gmail (con «contraseña de aplicación») y para el
//  correo de dominio propio. No usa librerías: el transporte (Deno.connectTls)
//  llega por parámetro, así que las pruebas lo simulan.
//
//  · LectorImap separa las respuestas del servidor, también las que llevan
//    literales «{n}\r\n<n bytes>» (el cuerpo del correo llega así).
//  · NUNCA se registra la contraseña: el comando LOGIN no sale en los errores.
// ============================================================================

export interface TransporteImap {
  leer(): Promise<Uint8Array | null>;
  escribir(datos: Uint8Array): Promise<void>;
  cerrar(): void;
}

export interface RespuestaImap {
  /** La respuesta como texto; cada literal se sustituye por «{n}» (su tamaño). */
  texto: string;
  /** Los literales, en orden. */
  literales: Uint8Array[];
}

export class ErrorImap extends Error {
  constructor(mensaje: string, readonly motivo: "login" | "red" | "protocolo" | "tiempo" | "carpeta") {
    super(mensaje);
    this.name = "ErrorImap";
  }
}

const CRLF = [13, 10];
const dec = new TextDecoder("latin1");
const enc = new TextEncoder();

function unir(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  const r = new Uint8Array(a.length + b.length);
  r.set(a, 0);
  r.set(b, a.length);
  return r;
}

function buscarCrlf(b: Uint8Array, desde: number): number {
  for (let i = desde; i < b.length - 1; i++) if (b[i] === CRLF[0] && b[i + 1] === CRLF[1]) return i;
  return -1;
}

/** Junta los trozos que llegan por la red y devuelve respuestas completas. */
export class LectorImap {
  private buf: Uint8Array = new Uint8Array(0);

  anadir(trozo: Uint8Array): void {
    this.buf = unir(this.buf, trozo);
  }

  /** La siguiente respuesta completa o null si aún falta por llegar. */
  siguiente(): RespuestaImap | null {
    let pos = 0;
    let texto = "";
    const literales: Uint8Array[] = [];
    for (;;) {
      const fin = buscarCrlf(this.buf, pos);
      if (fin < 0) return null;
      const linea = dec.decode(this.buf.subarray(pos, fin));
      const lit = /\{(\d+)\+?\}$/.exec(linea);
      if (!lit) {
        texto += linea;
        this.buf = this.buf.slice(fin + 2);
        return { texto, literales };
      }
      const n = Number(lit[1]);
      const inicio = fin + 2;
      if (this.buf.length < inicio + n) return null;
      texto += linea;
      literales.push(this.buf.slice(inicio, inicio + n));
      pos = inicio + n;
    }
  }
}

/** Cadena IMAP entre comillas. Rechaza saltos de línea (no caben en un quoted). */
export function entrecomillar(v: string): string {
  if (/[\r\n\0]/.test(v)) throw new ErrorImap("El usuario, la contraseña o la carpeta tienen caracteres no válidos", "protocolo");
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** UIDVALIDITY, UIDNEXT y EXISTS de las respuestas de SELECT/EXAMINE. */
export function datosCarpeta(respuestas: RespuestaImap[]): { uidValidity: number | null; uidNext: number | null; existentes: number } {
  let uidValidity: number | null = null;
  let uidNext: number | null = null;
  let existentes = 0;
  for (const r of respuestas) {
    const v = /\[UIDVALIDITY (\d+)\]/i.exec(r.texto);
    if (v) uidValidity = Number(v[1]);
    const n = /\[UIDNEXT (\d+)\]/i.exec(r.texto);
    if (n) uidNext = Number(n[1]);
    const e = /^\* (\d+) EXISTS/i.exec(r.texto);
    if (e) existentes = Number(e[1]);
  }
  return { uidValidity, uidNext, existentes };
}

/** UIDs de las respuestas «* SEARCH 1 2 3», de menor a mayor y sin repetir. */
export function uidsDeBusqueda(respuestas: RespuestaImap[]): number[] {
  const s = new Set<number>();
  for (const r of respuestas) {
    const m = /^\* SEARCH\b(.*)$/i.exec(r.texto);
    if (!m) continue;
    for (const x of m[1].trim().split(/\s+/)) if (/^\d+$/.test(x)) s.add(Number(x));
  }
  return [...s].sort((a, b) => a - b);
}

/** De una respuesta FETCH: UID, tamaño y el cuerpo (primer literal de BODY[]). */
export function datosFetch(r: RespuestaImap): { uid: number | null; tamano: number | null; cuerpo: Uint8Array | null } {
  if (!/^\* \d+ FETCH/i.test(r.texto)) return { uid: null, tamano: null, cuerpo: null };
  const uid = /\bUID (\d+)/i.exec(r.texto);
  const tam = /\bRFC822\.SIZE (\d+)/i.exec(r.texto);
  const cuerpo = /BODY\[\]\s*\{\d+\}/i.test(r.texto) ? r.literales[0] ?? null : null;
  return { uid: uid ? Number(uid[1]) : null, tamano: tam ? Number(tam[1]) : null, cuerpo };
}

export interface ResultadoComando {
  estado: "OK" | "NO" | "BAD";
  texto: string;
  respuestas: RespuestaImap[];
}

export class ClienteImap {
  private lector = new LectorImap();
  private n = 0;

  constructor(private readonly t: TransporteImap, private readonly msTiempo = 60_000) {}

  private async leerRespuesta(): Promise<RespuestaImap> {
    const limite = Date.now() + this.msTiempo;
    for (;;) {
      const r = this.lector.siguiente();
      if (r) return r;
      if (Date.now() > limite) throw new ErrorImap("El servidor de correo no responde", "tiempo");
      const trozo = await this.t.leer();
      if (trozo === null) throw new ErrorImap("El servidor de correo cerró la conexión", "red");
      this.lector.anadir(trozo);
    }
  }

  /** Saludo inicial del servidor («* OK …»). */
  async saludo(): Promise<string> {
    const r = await this.leerRespuesta();
    if (!/^\* (OK|PREAUTH)/i.test(r.texto)) throw new ErrorImap(`Saludo inesperado del servidor: ${r.texto.slice(0, 120)}`, "protocolo");
    return r.texto;
  }

  /** Envía un comando y espera su respuesta etiquetada. `oculto`: el texto del comando no sale en errores. */
  async comando(cmd: string, oculto = false): Promise<ResultadoComando> {
    const tag = `A${++this.n}`;
    await this.t.escribir(enc.encode(`${tag} ${cmd}\r\n`));
    const respuestas: RespuestaImap[] = [];
    for (;;) {
      const r = await this.leerRespuesta();
      if (r.texto.startsWith(`${tag} `)) {
        const m = /^\S+ (OK|NO|BAD)\b ?(.*)$/i.exec(r.texto);
        if (!m) throw new ErrorImap(`Respuesta no válida${oculto ? "" : ` a ${cmd.split(" ")[0]}`}`, "protocolo");
        return { estado: m[1].toUpperCase() as ResultadoComando["estado"], texto: m[2], respuestas };
      }
      if (r.texto.startsWith("+")) throw new ErrorImap("El servidor pidió datos que no se esperaban", "protocolo");
      respuestas.push(r);
    }
  }

  async login(usuario: string, contrasena: string): Promise<void> {
    const r = await this.comando(`LOGIN ${entrecomillar(usuario)} ${entrecomillar(contrasena)}`, true);
    if (r.estado !== "OK") {
      throw new ErrorImap(`El servidor no acepta el usuario o la contraseña${r.texto ? ` (${r.texto.slice(0, 160)})` : ""}`, "login");
    }
  }

  /** EXAMINE: abre la carpeta en solo lectura (no marca nada como leído). */
  async abrir(carpeta: string): Promise<ReturnType<typeof datosCarpeta>> {
    const r = await this.comando(`EXAMINE ${entrecomillar(carpeta)}`);
    if (r.estado !== "OK") throw new ErrorImap(`No se puede abrir la carpeta «${carpeta}»: ${r.texto.slice(0, 160)}`, "carpeta");
    return datosCarpeta(r.respuestas);
  }

  async buscar(criterio: string): Promise<number[]> {
    const r = await this.comando(`UID SEARCH ${criterio}`);
    if (r.estado !== "OK") throw new ErrorImap(`La búsqueda falló: ${r.texto.slice(0, 160)}`, "protocolo");
    return uidsDeBusqueda(r.respuestas);
  }

  /** Tamaño de cada UID del conjunto («10:20» o «10,12»). */
  async tamanos(conjunto: string): Promise<Map<number, number>> {
    const r = await this.comando(`UID FETCH ${conjunto} (UID RFC822.SIZE)`);
    if (r.estado !== "OK") throw new ErrorImap(`No se pudo leer el tamaño de los correos: ${r.texto.slice(0, 160)}`, "protocolo");
    const m = new Map<number, number>();
    for (const x of r.respuestas) {
      const d = datosFetch(x);
      if (d.uid !== null && d.tamano !== null) m.set(d.uid, d.tamano);
    }
    return m;
  }

  /** El correo entero (RFC 822) sin marcarlo como leído. */
  async correo(uid: number): Promise<Uint8Array | null> {
    const r = await this.comando(`UID FETCH ${uid} (UID BODY.PEEK[])`);
    if (r.estado !== "OK") throw new ErrorImap(`No se pudo descargar el correo ${uid}: ${r.texto.slice(0, 160)}`, "protocolo");
    for (const x of r.respuestas) {
      const d = datosFetch(x);
      if (d.cuerpo && (d.uid === null || d.uid === uid)) return d.cuerpo;
    }
    return null;
  }

  async salir(): Promise<void> {
    try {
      await this.comando("LOGOUT");
    } catch {
      // da igual: se cierra igual
    } finally {
      this.t.cerrar();
    }
  }
}
