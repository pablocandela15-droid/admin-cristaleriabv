// ============================================================================
//  correo-facturas/importar-drive.ts · Importar las facturas de una carpeta de Drive
// ----------------------------------------------------------------------------
//  En el panel se pega el enlace de una carpeta. Cada importación guarda su
//  cola en drive_importaciones: `carpetas` (por mirar) y `ficheros` (por
//  leer). En cada vuelta (cada 5 minutos o al pulsar «Importar»):
//
//   · Si hay ficheros en cola, se leen hasta MAX_FICHEROS_VUELTA (de
//     FICHEROS_EN_PARALELO en FICHEROS_EN_PARALELO a la vez): se descarga
//     cada PDF (solo PDF; las fotos y las promociones se saltan), se guarda una copia en el cubo y se crea su trabajo de
//     OCR a nombre de quien pidió la importación. Al terminar el OCR, el paso
//     de Drive del motor (pasarADrive) deja una COPIA en
//     FACTURAS / <Proveedor> / AAAA-MM Mes, igual que los del correo.
//   · Si no, se mira la siguiente carpeta: sus subcarpetas pasan a la cola de
//     carpetas (salvo las de promociones) y sus PDF a la de ficheros.
//   · Sin nada en cola: terminada.
//
//  La carpeta original NO se toca (ni se mueve ni se borra nada). Cada fichero
//  de Drive se importa una sola vez y un fichero idéntico (mismo sha256) a uno
//  ya leído queda como «repetido». Se saltan las subcarpetas FACTURAS que
//  hemos creado nosotros y los ficheros que subimos (su descripción lo dice).
//
//  Sin Deno ni Supabase: todo llega por parámetro (las pruebas lo simulan).
// ============================================================================

import { esPromocion, evaluarAdjunto, nombreArchivo, type TipoAdjunto } from "./filtro.ts";
import type { NuevoAdjunto, Repositorio } from "./motor.ts";

export const MAX_FICHEROS_VUELTA = 80;
/** Ficheros que se leen a la vez dentro de una vuelta. */
export const FICHEROS_EN_PARALELO = 5;
export const MAX_CARPETAS = 30000;
export const MAX_FICHEROS = 100000;
/** Carpetas que se miran a la vez (una sola consulta a Drive: 'a' in parents or 'b' in parents…). */
export const CARPETAS_POR_CONSULTA = 25;
export const TIPO_CARPETA = "application/vnd.google-apps.folder";
/** Descripción con la que subimos las copias a FACTURAS: esos ficheros no se vuelven a importar. */
export const MARCA_COPIA = "Cristalería BV";
export const ALCANCES_LECTURA = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/drive.readonly",
];

export interface FicheroCola {
  id: string;
  nombre: string;
  mime: string;
  bytes: number;
  creado: string | null;
}

export interface Importacion {
  id: string;
  carpeta_id: string;
  nombre: string;
  creado_por: string | null;
  /** «importar» (por defecto) o «inventario»: solo apunta lo que hay, sin OCR. */
  modo?: "importar" | "inventario";
  carpetas: string[];
  ficheros: FicheroCola[];
  carpetas_vistas: number;
  encontrados: number;
  leidos: number;
  repetidos: number;
  saltados: number;
  errores: number;
}

export interface FicheroListado {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  description?: string;
  trashed?: boolean;
  parents?: string[];
  md5Checksum?: string;
}

/** Lo que se usa de Google Drive para leer (con permiso de lectura de todo Drive). */
export interface DriveLector {
  alcances(): Promise<string[]>;
  metadatos(id: string): Promise<FicheroListado | null>;
  /** Todos los hijos directos (no en la papelera) de varias carpetas a la vez. */
  hijos(carpetas: readonly string[]): Promise<FicheroListado[]>;
  descargar(id: string): Promise<Uint8Array>;
}

export interface RepoImportaciones {
  activas(): Promise<Array<{ id: string }>>;
  reclamar(id: string): Promise<Importacion | null>;
  guardar(id: string, cambios: Partial<Record<string, unknown>>): Promise<void>;
  yaImportado(driveId: string): Promise<boolean>;
  /** Inventario: apunta las carpetas y ficheros listados (upsert por id). */
  inventariar(importacionId: string, hijos: readonly FicheroListado[]): Promise<void>;
}

export interface DependenciasImportar {
  repo: Repositorio;
  imp: RepoImportaciones;
  lector: DriveLector | null;
  /** Carpeta raíz donde dejamos las copias (para no recorrerla). */
  carpetaRaiz?: string | null;
  sha256(b: Uint8Array): Promise<string>;
  ahora?: () => Date;
  limite?: number;
  log?: (m: string) => void;
}

export interface ResumenImportacion {
  id: string;
  nombre: string;
  leidos: number;
  repetidos: number;
  saltados: number;
  errores: number;
  terminada: boolean;
  error: string | null;
}

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 480);

/**
 * Id de la carpeta a partir de lo que se pegue: el enlace de la carpeta
 * (…/drive/folders/<id>, …/drive/u/0/folders/<id>?usp=…, …open?id=<id>) o el id solo.
 */
export function idCarpetaDeEnlace(texto: string | null | undefined): string | null {
  const t = String(texto ?? "").trim();
  if (!t) return null;
  if (/^[A-Za-z0-9_-]{10,200}$/.test(t)) return t;
  let url: URL;
  try {
    url = new URL(t);
  } catch {
    return null;
  }
  if (!/(^|\.)google\.com$/i.test(url.hostname)) return null;
  const m = /\/folders\/([A-Za-z0-9_-]{10,200})/.exec(url.pathname);
  if (m) return m[1];
  const id = url.searchParams.get("id");
  return id && /^[A-Za-z0-9_-]{10,200}$/.test(id) ? id : null;
}

/** ¿El token puede leer carpetas que no ha creado el panel? (drive o drive.readonly; drive.file no basta). */
export function puedeLeerTodo(alcances: readonly string[]): boolean {
  return alcances.some((a) => ALCANCES_LECTURA.includes(a));
}

export const AYUDA_PERMISO =
  "La cuenta de Google conectada solo deja ver lo que ha creado el panel. Para importar una carpeta, el token de Google " +
  "(GOOGLE_REFRESH_TOKEN) tiene que tener permiso de lectura de todo Drive (drive.readonly o drive). Mira docs/CORREO-FACTURAS.md.";

/** Reparte los hijos de una carpeta: subcarpetas a mirar, ficheros a leer y cuántos se saltan. */
export function repartirHijos(
  hijos: readonly FicheroListado[],
  carpetaRaiz: string | null | undefined,
): { carpetas: string[]; ficheros: FicheroCola[]; saltados: number } {
  const carpetas: string[] = [];
  const ficheros: FicheroCola[] = [];
  let saltados = 0;
  for (const h of hijos) {
    if (h.trashed) continue;
    if (h.mimeType === TIPO_CARPETA) {
      // No recorrer la carpeta donde dejamos las copias (si se conoce su id; si no, sus ficheros llevan la marca).
      if (carpetaRaiz && h.id === carpetaRaiz) continue;
      if (esPromocion(h.name)) continue; // «Promociones», «Ofertas», «Catálogos»…
      carpetas.push(h.id);
      continue;
    }
    if ((h.description ?? "").includes(MARCA_COPIA)) continue;
    const bytes = Number(h.size ?? 0);
    const ev = evaluarAdjunto({ nombre: h.name, mime: h.mimeType, bytes, disposicion: "attachment" });
    if (!ev.ok) {
      // Documentos de Google, hojas, etc. no cuentan como «saltados»; fotos, promociones y PDF enormes, sí.
      if (ev.motivo !== "tipo") saltados++;
      continue;
    }
    ficheros.push({ id: h.id, nombre: h.name, mime: ev.tipo, bytes, creado: h.createdTime ?? null });
  }
  return { carpetas, ficheros, saltados };
}

/** Lee un fichero de la cola: copia en el cubo + trabajo de OCR. */
async function leerFichero(
  d: DependenciasImportar,
  imp: Importacion,
  f: FicheroCola,
  enFila: <T>(paso: () => Promise<T>) => Promise<T> = (paso) => paso(),
): Promise<"leido" | "repetido" | "saltado"> {
  if (await d.imp.yaImportado(f.id)) return "saltado";
  const bytes = await d.lector!.descargar(f.id);
  const tipo = f.mime as TipoAdjunto;
  const ev = evaluarAdjunto({ nombre: f.nombre, mime: tipo, bytes: bytes.byteLength, disposicion: "attachment" });
  if (!ev.ok) return "saltado";
  const creado = f.creado ? new Date(f.creado) : null;
  const recibido = creado && !Number.isNaN(creado.getTime()) ? creado : (d.ahora ?? (() => new Date()))();
  const sha = await d.sha256(bytes);
  const nombre = nombreArchivo(f.nombre, ev.tipo, recibido);
  const base: NuevoAdjunto = {
    origen: "drive",
    importacion_id: imp.id,
    drive_origen_id: f.id,
    cuenta_id: null,
    uid_validity: null,
    uid: null,
    message_id: null,
    remitente: null,
    asunto: `Drive · ${imp.nombre}`.slice(0, 500),
    recibido_at: recibido.toISOString(),
    palabra: null,
    nombre,
    mime: ev.tipo,
    bytes: bytes.byteLength,
    sha256: sha,
    estado: "leyendo",
  };
  // De uno en uno (aunque se lean varios a la vez): dos copias iguales en la misma tanda no se leen dos veces.
  const id = await enFila(async () => {
    if (await d.repo.shaYaLeido(sha)) {
      await d.repo.insertarAdjunto({ ...base, estado: "repetido" });
      return "repetido" as const;
    }
    return await d.repo.insertarAdjunto(base);
  });
  if (id === "repetido") return "repetido";
  if (id === null) return "saltado"; // ya estaba (vuelta anterior cortada)
  try {
    const copia = await d.repo.guardarCopia(id, nombre, ev.tipo, bytes);
    await d.repo.actualizarAdjunto(id, { copia_path: copia });
    const trabajo = await d.repo.iniciarOcr({ usuario: imp.creado_por!, nombre, tipo: ev.tipo, bytes });
    await d.repo.actualizarAdjunto(id, { trabajo_id: trabajo });
    return "leido";
  } catch (e) {
    await d.repo.actualizarAdjunto(id, { estado: "error", error: `OCR: ${mensaje(e)}` });
    throw e;
  }
}

/** Una tanda de una importación (ya reclamada). */
export async function avanzarImportacion(d: DependenciasImportar, imp: Importacion): Promise<ResumenImportacion> {
  const res: ResumenImportacion = { id: imp.id, nombre: imp.nombre, leidos: 0, repetidos: 0, saltados: 0, errores: 0, terminada: false, error: null };
  const estado = { ...imp, carpetas: [...imp.carpetas], ficheros: [...imp.ficheros] };
  const guardar = (extra: Record<string, unknown> = {}) =>
    d.imp.guardar(imp.id, {
      carpetas: estado.carpetas,
      ficheros: estado.ficheros,
      carpetas_vistas: estado.carpetas_vistas,
      encontrados: estado.encontrados,
      leidos: estado.leidos,
      repetidos: estado.repetidos,
      saltados: estado.saltados,
      errores: estado.errores,
      ...extra,
    });
  try {
    const inventario = imp.modo === "inventario";
    if (!imp.creado_por && !inventario) throw new Error("Quien pidió esta importación ya no existe: vuelve a pegar el enlace.");
    if (!d.lector) throw new Error("Falta conectar Google Drive (secretos GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET y GOOGLE_REFRESH_TOKEN).");
    let leidosVuelta = 0;
    while (leidosVuelta < MAX_FICHEROS_VUELTA) {
      if (d.limite && Date.now() > d.limite) break;
      const tanda = estado.ficheros.slice(0, Math.min(FICHEROS_EN_PARALELO, MAX_FICHEROS_VUELTA - leidosVuelta));
      if (tanda.length) {
        // Varios a la vez: casi todo el tiempo es esperar a Drive y al cubo.
        let cola: Promise<unknown> = Promise.resolve();
        const enFila = <T>(paso: () => Promise<T>): Promise<T> => {
          const p = cola.then(paso);
          cola = p.catch(() => {});
          return p;
        };
        const resultados = await Promise.allSettled(tanda.map((f) => leerFichero(d, estado, f, enFila)));
        for (const [i, r] of resultados.entries()) {
          if (r.status === "fulfilled") {
            if (r.value === "leido") {
              estado.leidos++;
              res.leidos++;
            } else if (r.value === "repetido") {
              estado.repetidos++;
              res.repetidos++;
            } else {
              estado.saltados++;
              res.saltados++;
            }
          } else {
            const f = tanda[i];
            estado.errores++;
            res.errores++;
            d.log?.(`[drive-importar] ${imp.nombre} · ${f.nombre}: ${mensaje(r.reason)}`);
            await d.imp.guardar(imp.id, { ultimo_error: `${f.nombre}: ${mensaje(r.reason)}`.slice(0, 500) }).catch(() => {});
          }
        }
        estado.ficheros.splice(0, tanda.length);
        leidosVuelta += tanda.length;
        // Se apunta tanda a tanda: si la función se corta, no se repite lo hecho.
        await guardar({ lease_hasta: new Date(Date.now() + 240_000).toISOString() });
        continue;
      }
      const lote = estado.carpetas.slice(0, CARPETAS_POR_CONSULTA);
      if (!lote.length) break;
      const hijos = await d.lector.hijos(lote);
      if (inventario) {
        // Sin OCR: se apunta todo lo que hay y se sigue por las subcarpetas.
        const vivos = hijos.filter((h) => !h.trashed);
        await d.imp.inventariar(imp.id, vivos);
        const subcarpetas = vivos.filter((h) => h.mimeType === TIPO_CARPETA).map((h) => h.id);
        estado.carpetas.splice(0, lote.length);
        estado.carpetas_vistas += lote.length;
        estado.carpetas.push(...subcarpetas.slice(0, Math.max(0, MAX_CARPETAS - estado.carpetas_vistas - estado.carpetas.length)));
        estado.encontrados += vivos.length - subcarpetas.length;
        await guardar({ lease_hasta: new Date(Date.now() + 240_000).toISOString() });
        continue;
      }
      const r = repartirHijos(hijos, d.carpetaRaiz);
      estado.carpetas.splice(0, lote.length);
      estado.carpetas_vistas += lote.length;
      const hueco = Math.max(0, MAX_CARPETAS - estado.carpetas_vistas - estado.carpetas.length);
      estado.carpetas.push(...r.carpetas.slice(0, hueco));
      const sitio = Math.max(0, MAX_FICHEROS - estado.encontrados);
      estado.ficheros.push(...r.ficheros.slice(0, sitio));
      estado.encontrados += Math.min(r.ficheros.length, sitio);
      estado.saltados += r.saltados;
      res.saltados += r.saltados;
      await guardar();
    }
    res.terminada = !estado.ficheros.length && !estado.carpetas.length;
    await guardar({
      lease_hasta: null,
      estado: res.terminada ? "terminada" : "leyendo",
      ...(res.terminada ? { terminada_at: new Date().toISOString() } : {}),
    });
  } catch (e) {
    res.error = mensaje(e);
    d.log?.(`[drive-importar] ${imp.nombre}: ${res.error}`);
    // Sin Drive, sin quien la pidió o sin la carpeta: se para. Otros fallos (red, límite de Google): se reintenta en la siguiente vuelta.
    const definitivo = /ya no existe|Falta conectar|\b404\b/i.test(res.error);
    await guardar({ lease_hasta: null, ultimo_error: res.error, ...(definitivo ? { estado: "error" } : {}) }).catch(() => {});
  }
  return res;
}

/** Todas las importaciones en marcha, una tras otra, mientras quede tiempo. */
export async function vueltaImportaciones(d: DependenciasImportar): Promise<ResumenImportacion[]> {
  const salida: ResumenImportacion[] = [];
  for (const i0 of await d.imp.activas()) {
    if (d.limite && Date.now() > d.limite) break;
    const imp = await d.imp.reclamar(i0.id);
    if (!imp) continue;
    salida.push(await avanzarImportacion(d, imp));
  }
  return salida;
}

/** Comprueba la carpeta antes de crear la importación. Devuelve su nombre o un error para el panel. */
export async function comprobarCarpeta(lector: DriveLector | null, carpetaId: string): Promise<{ ok: true; nombre: string } | { ok: false; error: string }> {
  if (!lector) {
    return { ok: false, error: "Falta conectar Google Drive: hay que poner los secretos GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET y GOOGLE_REFRESH_TOKEN en Supabase." };
  }
  const alcances = await lector.alcances();
  if (!puedeLeerTodo(alcances)) return { ok: false, error: AYUDA_PERMISO };
  const m = await lector.metadatos(carpetaId);
  if (!m || m.trashed) return { ok: false, error: "No encuentro esa carpeta: revisa el enlace y que la cuenta de Google conectada pueda verla (compártela con ella si es de otra cuenta)." };
  if (m.mimeType !== TIPO_CARPETA) return { ok: false, error: "Ese enlace no es de una carpeta: abre la carpeta en Drive y copia su enlace." };
  return { ok: true, nombre: m.name || "Carpeta de Drive" };
}
