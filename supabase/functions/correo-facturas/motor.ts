// ============================================================================
//  correo-facturas/motor.ts · Revisar los buzones y llevar a Drive lo leído
// ----------------------------------------------------------------------------
//  Dos pasos en cada vuelta (cada 5 minutos o con «Revisar ahora»):
//
//   1. DRIVE: los adjuntos cuyo OCR ya ha terminado se suben a Drive, a
//      FACTURAS / <Proveedor> / AAAA-MM Mes / <archivo>. Proveedor y fecha
//      salen de la factura guardada; si el OCR no pudo leerla (fallida) o era
//      repetida, va a «Sin proveedor» / mes del correo (o al proveedor de la
//      factura que ya existía).
//   2. CORREO: por cada cuenta activa, los correos nuevos desde el último UID
//      visto (la primera vez, los de los últimos DIAS_PRIMERA_VEZ días), como mucho una vez por hora. Si el
//      asunto o el texto dicen «adjunto», «adjuntado» o «factura», cada
//      adjunto PDF o imagen se sube al cubo de Facturas y se crea su trabajo
//      de OCR a nombre de quien dio de alta la cuenta (lo verá en Cargar).
//      Un fichero idéntico (mismo sha256) que ya llegó antes no se vuelve a
//      leer: queda como «repetido».
//
//  Sin Deno ni Supabase: todo llega por `Dependencias` (las pruebas lo simulan).
// ============================================================================

import { esPromocion, evaluarAdjunto, remitenteExcluido, fechaImap, nombreArchivo, palabraClave, rutaDrive, CARPETA_RAIZ, type TipoAdjunto, textoDeHtml } from "./filtro.ts";
import type { ClienteImap } from "./imap.ts";

export const DIAS_PRIMERA_VEZ = 7;
export const MAX_CORREOS_VUELTA = 40;
/** El correo se lee cada hora (el cron pasa cada 5 minutos por Drive y las importaciones). */
export const MINUTOS_ENTRE_LECTURAS = 60;
export const MAX_BYTES_CORREO = 30 * 1024 * 1024;
export const MAX_INTENTOS_DRIVE = 5;
/** Adjuntos leídos que se copian a Drive como mucho en una vuelta, y cuántos a la vez. */
export const MAX_DRIVE_VUELTA = 120;
export const DRIVE_EN_PARALELO = 2;
/** Tiempo máximo de la copia a Drive dentro de una vuelta. */
export const MS_DRIVE_VUELTA = 45_000;
/** Un trabajo de OCR que lleva más de esto sin terminar se da por perdido y el original va igual a Drive. */
export const HORAS_TRABAJO_PERDIDO = 6;

export interface Cuenta {
  id: string;
  nombre: string;
  email: string;
  servidor: string;
  puerto: number;
  usuario: string;
  carpeta: string;
  creado_por: string | null;
  uid_validity: number | null;
  ultimo_uid: number | null;
  correos_revisados: number;
  adjuntos_leidos: number;
  /** Última vez que se miró (para leer el correo cada hora aunque el cron pase cada 5 minutos). */
  revisado_at?: string | null;
}

export interface AdjuntoParseado {
  nombre: string | null;
  mime: string | null;
  disposicion: string | null;
  contenido: Uint8Array;
}

export interface CorreoParseado {
  asunto: string | null;
  remitente: string | null;
  messageId: string | null;
  fecha: Date | null;
  texto: string | null;
  html: string | null;
  adjuntos: AdjuntoParseado[];
}

export interface NuevoAdjunto {
  /** «correo» (por defecto) o «drive» (importar-drive.ts). */
  origen?: "correo" | "drive";
  importacion_id?: string | null;
  drive_origen_id?: string | null;
  cuenta_id: string | null;
  uid_validity: number | null;
  uid: number | null;
  message_id: string | null;
  remitente: string | null;
  asunto: string | null;
  recibido_at: string;
  palabra: string | null;
  nombre: string;
  mime: TipoAdjunto;
  bytes: number;
  sha256: string;
  estado: "leyendo" | "repetido" | "error";
  error?: string | null;
}

export interface AdjuntoPendiente {
  id: number;
  origen?: string | null;
  nombre: string;
  mime: string;
  recibido_at: string;
  trabajo_id: string | null;
  copia_path: string | null;
  intentos: number;
  created_at: string;
}

/** Lo que hace falta saber del trabajo de OCR de un adjunto para llevarlo a Drive. */
export interface EstadoLectura {
  estado: string;
  /** El OCR dijo que no es una factura de proveedor (publicidad, albarán, presupuesto…): no va a FACTURAS. */
  noEsFactura?: boolean;
  facturaId: number | null;
  proveedor: string | null;
  fecha: string | null;
}

export interface Repositorio {
  cuentasActivas(): Promise<Cuenta[]>;
  reclamar(id: string): Promise<Cuenta | null>;
  soltar(id: string, cambios: Partial<Record<string, unknown>>): Promise<void>;
  contrasena(id: string): Promise<string | null>;
  shaYaLeido(sha: string): Promise<boolean>;
  /** null si ya estaba (mismo correo y mismo fichero). */
  insertarAdjunto(a: NuevoAdjunto): Promise<number | null>;
  actualizarAdjunto(id: number, cambios: Partial<Record<string, unknown>>): Promise<void>;
  adjuntosPendientes(maximo: number): Promise<AdjuntoPendiente[]>;
  estadoLectura(trabajoId: string): Promise<EstadoLectura | null>;
  descargar(ruta: string): Promise<Uint8Array>;
  /** Copia del adjunto en el cubo (correo/…): de ahí sale hacia Drive aunque el OCR falle y borre sus piezas. */
  guardarCopia(id: number, nombre: string, tipo: TipoAdjunto, bytes: Uint8Array): Promise<string>;
  borrarCopia(ruta: string): Promise<void>;
  /** Sube el adjunto al cubo y crea su trabajo de OCR. Devuelve el id del trabajo. */
  iniciarOcr(o: { usuario: string; nombre: string; tipo: TipoAdjunto; bytes: Uint8Array }): Promise<string>;
  /** Remitentes que no se leen (tabla correo_remitentes_excluidos). */
  remitentesExcluidos?(): Promise<string[]>;
}

export interface DriveMin {
  asegurarRuta(raiz: string, tramos: readonly string[]): Promise<string>;
  asegurarCarpeta(nombre: string, padre: string): Promise<string>;
  subir(carpeta: string, nombre: string, tipo: string, bytes: Uint8Array, descripcion?: string): Promise<{ id: string }>;
}

export interface Dependencias {
  repo: Repositorio;
  /** null: este entorno no tiene Google Drive configurado (los adjuntos esperan). */
  drive: DriveMin | null;
  /** Carpeta raíz de Drive (secreto FACTURAS_DRIVE_CARPETA_ID); si no, se crea «FACTURAS» en Mi unidad. */
  carpetaRaiz?: string | null;
  abrirImap(c: Cuenta, contrasena: string): Promise<ClienteImap>;
  descifrar(cifrado: string): Promise<string>;
  parsear(bruto: Uint8Array): Promise<CorreoParseado>;
  sha256(b: Uint8Array): Promise<string>;
  ahora?: () => Date;
  /** Hora límite (ms epoch): no se empieza nada nuevo después. */
  limite?: number;
  log?: (m: string) => void;
  /** Remitentes que no se leen (Google, ChatGPT…): ver remitenteExcluido. Se cargan al empezar la vuelta. */
  excluidos?: readonly string[];
}

export interface ResumenCuenta {
  cuenta: string;
  correos: number;
  conPalabra: number;
  adjuntos: number;
  repetidos: number;
  error: string | null;
}

export interface ResumenVuelta {
  drive: { subidos: number; esperando: number; errores: number; descartados: number; sinDrive: boolean };
  cuentas: ResumenCuenta[];
}

const recorta = (s: string | null | undefined, n: number) => (s == null ? null : String(s).slice(0, n));
const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 480);

// ─── 1. Drive ────────────────────────────────────────────────────────────────

/** Descripción de la copia en FACTURAS. Lleva «Cristalería BV»: importar-drive.ts no vuelve a importar esas copias. */
export function descripcionCopia(origen: string | null | undefined): string {
  return origen === "drive" ? "Importada de Drive · Cristalería BV" : "Llegó por correo · Cristalería BV";
}

const TERMINADOS = new Set(["completado", "duplicado", "fallido", "cancelado"]);

export async function pasarADrive(d: Dependencias): Promise<ResumenVuelta["drive"]> {
  const r = { subidos: 0, esperando: 0, errores: 0, descartados: 0, sinDrive: !d.drive };
  const pendientes = await d.repo.adjuntosPendientes(MAX_DRIVE_VUELTA);
  if (!pendientes.length) return r;
  if (!d.drive) {
    r.esperando = pendientes.length;
    return r;
  }
  const drive = d.drive;
  const ahora = (d.ahora ?? (() => new Date()))();
  // Carpetas ya vistas en esta vuelta (cada tramo una sola vez, aunque se suban varios a la vez:
  // así no se crean dos carpetas iguales para el mismo proveedor o mes).
  const carpetas = new Map<string, Promise<string>>();
  const carpeta = (clave: string, crear: () => Promise<string>) => {
    let p = carpetas.get(clave);
    if (!p) {
      p = crear();
      carpetas.set(clave, p);
      p.catch(() => carpetas.delete(clave));
    }
    return p;
  };
  const raiz = () => carpeta("", async () => d.carpetaRaiz || (await drive.asegurarCarpeta(CARPETA_RAIZ, "root")));
  const ruta = async (tramos: readonly string[]) => {
    let actual = await raiz();
    for (let i = 0; i < tramos.length; i++) {
      const padre = actual;
      actual = await carpeta(tramos.slice(0, i + 1).join("\u0000"), () => drive.asegurarCarpeta(tramos[i], padre));
    }
    return actual;
  };

  const uno = async (a: AdjuntoPendiente) => {
    try {
      if (!a.trabajo_id) throw new Error("El adjunto no tiene trabajo de OCR");
      const l = await d.repo.estadoLectura(a.trabajo_id);
      const perdido = ahora.getTime() - new Date(a.created_at).getTime() > HORAS_TRABAJO_PERDIDO * 3600_000;
      if (!l) throw new Error("El trabajo de OCR ya no existe");
      if (!TERMINADOS.has(l.estado) && !perdido) {
        r.esperando++;
        return;
      }
      if (l.noEsFactura) {
        await d.repo.actualizarAdjunto(a.id, { estado: "descartado", copia_path: null, error: "No es una factura: no se guarda en Drive" });
        if (a.copia_path) await d.repo.borrarCopia(a.copia_path).catch((e) => d.log?.(`[drive] copia ${a.copia_path}: ${mensaje(e)}`));
        r.descartados++;
        return;
      }
      if (!a.copia_path) throw new Error("No se guardó la copia del adjunto");
      const bytes = await d.repo.descargar(a.copia_path);
      const recibido = new Date(a.recibido_at);
      const tramos = rutaDrive(l.proveedor, l.fecha, recibido);
      const destino = await ruta(tramos);
      const f = await drive.subir(destino, a.nombre, a.mime, bytes, descripcionCopia(a.origen));
      await d.repo.actualizarAdjunto(a.id, {
        estado: "guardado",
        drive_id: f.id,
        drive_ruta: [CARPETA_RAIZ, ...tramos, a.nombre].join(" / ").slice(0, 600),
        factura_id: l.facturaId,
        copia_path: null,
        error: null,
      });
      await d.repo.borrarCopia(a.copia_path).catch((e) => d.log?.(`[drive] copia ${a.copia_path}: ${mensaje(e)}`));
      r.subidos++;
    } catch (e) {
      r.errores++;
      const intentos = a.intentos + 1;
      d.log?.(`[drive] adjunto ${a.id}: ${mensaje(e)}`);
      await d.repo.actualizarAdjunto(a.id, {
        intentos,
        error: `Drive: ${mensaje(e)}`,
        ...(intentos >= MAX_INTENTOS_DRIVE ? { estado: "error" } : {}),
      });
    }
  };

  // Como mucho MS_DRIVE_VUELTA: el resto de la vuelta es para el correo y las importaciones.
  const tope = Math.min(d.limite ?? Infinity, Date.now() + MS_DRIVE_VUELTA);
  for (let i = 0; i < pendientes.length; i += DRIVE_EN_PARALELO) {
    if (Date.now() > tope) break;
    await Promise.all(pendientes.slice(i, i + DRIVE_EN_PARALELO).map(uno));
  }
  return r;
}

// ─── 2. Correo ──────────────────────────────────────────────────────────────

/** Criterio de UID SEARCH: desde el último UID visto o, la primera vez, los últimos días. */
export function criterioBusqueda(c: Pick<Cuenta, "ultimo_uid">, ahora: Date, mismaValidez: boolean): string {
  if (c.ultimo_uid != null && mismaValidez) return `UID ${c.ultimo_uid + 1}:*`;
  return `SINCE ${fechaImap(new Date(ahora.getTime() - DIAS_PRIMERA_VEZ * 86400_000))}`;
}

export async function revisarCuenta(d: Dependencias, c: Cuenta): Promise<ResumenCuenta> {
  const res: ResumenCuenta = { cuenta: c.email, correos: 0, conPalabra: 0, adjuntos: 0, repetidos: 0, error: null };
  const ahora = (d.ahora ?? (() => new Date()))();
  const cambios: Record<string, unknown> = { revisado_at: ahora.toISOString(), lease_hasta: null };
  let imap: ClienteImap | null = null;
  try {
    if (!c.creado_por) throw new Error("Quien dio de alta esta cuenta ya no existe: guárdala de nuevo desde el panel.");
    const cifrada = await d.repo.contrasena(c.id);
    if (!cifrada) throw new Error("Falta la contraseña: guárdala de nuevo desde el panel.");
    imap = await d.abrirImap(c, await d.descifrar(cifrada));
    const info = await imap.abrir(c.carpeta);
    const mismaValidez = info.uidValidity == null || c.uid_validity == null || info.uidValidity === c.uid_validity;
    const desde = mismaValidez && c.ultimo_uid != null ? c.ultimo_uid : 0;
    let uids = (await imap.buscar(criterioBusqueda(c, ahora, mismaValidez))).filter((u) => u > desde);
    // Primera vez sin correos recientes: se apunta dónde va el buzón para no leer lo antiguo.
    let ultimo = desde;
    if (!uids.length && info.uidNext && (!mismaValidez || c.ultimo_uid == null)) ultimo = info.uidNext - 1;
    uids = uids.slice(0, MAX_CORREOS_VUELTA);
    const tamanos = uids.length ? await imap.tamanos(uids.length === 1 ? String(uids[0]) : `${uids[0]}:${uids[uids.length - 1]}`) : new Map();
    for (const uid of uids) {
      if (d.limite && Date.now() > d.limite) break;
      const tam = tamanos.get(uid) ?? 0;
      if (tam <= MAX_BYTES_CORREO) {
        const bruto = await imap.correo(uid);
        if (bruto) await tratarCorreo(d, c, info.uidValidity, uid, bruto, res);
      } else {
        d.log?.(`[correo] ${c.email} · uid ${uid}: ${tam} bytes, demasiado grande`);
      }
      res.correos++;
      ultimo = Math.max(ultimo, uid);
      // Se apunta correo a correo: si la función se corta, no se repite lo hecho.
      await d.repo.soltar(c.id, { ultimo_uid: ultimo, uid_validity: info.uidValidity, lease_hasta: new Date(Date.now() + 240_000).toISOString() });
    }
    Object.assign(cambios, {
      ultimo_uid: ultimo || null,
      uid_validity: info.uidValidity,
      ultimo_ok_at: ahora.toISOString(),
      ultimo_error: null,
      correos_revisados: c.correos_revisados + res.correos,
      adjuntos_leidos: c.adjuntos_leidos + res.adjuntos,
    });
  } catch (e) {
    res.error = mensaje(e);
    cambios.ultimo_error = res.error;
    if (res.correos) {
      cambios.correos_revisados = c.correos_revisados + res.correos;
      cambios.adjuntos_leidos = c.adjuntos_leidos + res.adjuntos;
    }
    d.log?.(`[correo] ${c.email}: ${res.error}`);
  } finally {
    if (imap) await imap.salir();
    await d.repo.soltar(c.id, cambios);
  }
  return res;
}

async function tratarCorreo(
  d: Dependencias,
  c: Cuenta,
  uidValidity: number | null,
  uid: number,
  bruto: Uint8Array,
  res: ResumenCuenta,
): Promise<void> {
  const m = await d.parsear(bruto);
  // Avisos de Google, ChatGPT… (lista editable en el panel): no son proveedores.
  if (remitenteExcluido(m.remitente, d.excluidos ?? [])) return;
  const palabra = palabraClave(m.asunto, m.texto, textoDeHtml(m.html));
  if (!palabra) return;
  // Una promoción («Ofertas de diciembre», «Newsletter»…) no es una factura aunque diga «adjunto».
  if (esPromocion(m.asunto)) return;
  res.conPalabra++;
  const recibido = m.fecha && !Number.isNaN(m.fecha.getTime()) ? m.fecha : (d.ahora ?? (() => new Date()))();
  for (const adj of m.adjuntos) {
    const ev = evaluarAdjunto({ nombre: adj.nombre, mime: adj.mime, bytes: adj.contenido.byteLength, disposicion: adj.disposicion });
    if (!ev.ok) continue;
    const sha = await d.sha256(adj.contenido);
    const base: NuevoAdjunto = {
      cuenta_id: c.id,
      uid_validity: uidValidity,
      uid,
      message_id: recorta(m.messageId, 500),
      remitente: recorta(m.remitente, 300),
      asunto: recorta(m.asunto, 500),
      recibido_at: recibido.toISOString(),
      palabra: recorta(palabra, 40),
      nombre: nombreArchivo(adj.nombre, ev.tipo, recibido),
      mime: ev.tipo,
      bytes: adj.contenido.byteLength,
      sha256: sha,
      estado: "leyendo",
    };
    if (await d.repo.shaYaLeido(sha)) {
      await d.repo.insertarAdjunto({ ...base, estado: "repetido" });
      res.repetidos++;
      continue;
    }
    const id = await d.repo.insertarAdjunto(base);
    if (id === null) continue; // ya estaba (vuelta anterior cortada)
    try {
      const copia = await d.repo.guardarCopia(id, base.nombre, ev.tipo, adj.contenido);
      await d.repo.actualizarAdjunto(id, { copia_path: copia });
      const trabajo = await d.repo.iniciarOcr({ usuario: c.creado_por!, nombre: base.nombre, tipo: ev.tipo, bytes: adj.contenido });
      await d.repo.actualizarAdjunto(id, { trabajo_id: trabajo });
      res.adjuntos++;
    } catch (e) {
      await d.repo.actualizarAdjunto(id, { estado: "error", error: `OCR: ${mensaje(e)}` });
      d.log?.(`[correo] ${c.email} · uid ${uid} · ${base.nombre}: ${mensaje(e)}`);
    }
  }
}

/** Una vuelta completa: primero Drive (rápido), luego cada cuenta activa que nadie esté revisando. */
export async function vuelta(d: Dependencias, soloCuenta?: string, forzar = false): Promise<ResumenVuelta> {
  const drive = await pasarADrive(d);
  const cuentas: ResumenCuenta[] = [];
  if (!d.excluidos) d = { ...d, excluidos: (await d.repo.remitentesExcluidos?.().catch(() => null)) ?? [] };
  for (const c0 of await d.repo.cuentasActivas()) {
    if (soloCuenta && c0.id !== soloCuenta) continue;
    if (d.limite && Date.now() > d.limite) break;
    // Cada hora, salvo «Revisar ahora» (forzar). Margen de 2 minutos para no saltarse la vuelta en punto.
    const ahora = (d.ahora ?? (() => new Date()))().getTime();
    if (!forzar && c0.revisado_at && ahora - new Date(c0.revisado_at).getTime() < (MINUTOS_ENTRE_LECTURAS - 2) * 60_000) continue;
    const c = await d.repo.reclamar(c0.id);
    if (!c) continue;
    cuentas.push(await revisarCuenta(d, c));
  }
  return { drive, cuentas };
}
