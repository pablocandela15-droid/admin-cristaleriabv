// ============================================================================
//  correo-facturas/limpiar-drive.ts · Apartar lo que no es factura (sin IA)
// ----------------------------------------------------------------------------
//  Tras inventariar una carpeta (drive_importaciones.modo = 'inventario'), se
//  decide con SQL qué apartar: en drive_inventario, `destino` = el nombre de
//  la carpeta a la que va («_NO_FACTURAS», «_CATALOGOS_Y_TARIFAS»…). En cada
//  vuelta se mueven hasta MAX_MOVER_VUELTA:
//
//   · La carpeta destino se crea junto a la inventariada (mismo padre).
//   · Lo que estaba directamente en la inventariada va a la raíz del destino;
//     lo que estaba dentro de una subcarpeta va a una carpeta con el mismo
//     nombre dentro del destino (una por cada subcarpeta de origen).
//   · NADA se borra: se mueve (el id no cambia) y se apunta movido_a. Para
//     devolverlo, `clase` = 'devolver': vuelve a su carpeta (padre) original.
//
//  Sin Deno ni Supabase: todo llega por parámetro (las pruebas lo simulan).
// ============================================================================

export const MAX_MOVER_VUELTA = 600;
/** Movimientos a la vez contra Drive. */
export const EN_PARALELO = 4;
/** Nombres de carpeta destino válidos: «_NO_FACTURAS», «_CATALOGOS_Y_TARIFAS»… */
export const RE_DESTINO = /^_[A-Z0-9_]{3,60}$/;

export interface Apartado {
  id: string;
  nombre: string;
  /** Carpeta donde estaba (la original). */
  padre: string | null;
  destino: string | null;
  /** «devolver» para deshacer el movimiento. */
  clase: string | null;
  movido_a: string | null;
  /** Carpeta inventariada (drive_importaciones.carpeta_id). */
  raiz: string;
}

export interface RepoLimpieza {
  /** Lo que falta por mover (destino sin movido_at) y por devolver (clase devolver con movido_at). */
  pendientes(max: number): Promise<Apartado[]>;
  /** Nombre de una carpeta inventariada (para crear su espejo en el destino). */
  nombreCarpeta(id: string): Promise<string | null>;
  carpeta(clave: string): Promise<string | null>;
  guardarCarpeta(clave: string, id: string): Promise<void>;
  movido(id: string, hacia: string): Promise<void>;
  devuelto(id: string): Promise<void>;
  fallo(id: string, error: string): Promise<void>;
}

export interface DriveMovedor {
  padres(id: string): Promise<string[] | null>;
  crearCarpeta(nombre: string, padre: string): Promise<string>;
  asegurarCarpeta(nombre: string, padre: string): Promise<string>;
  mover(id: string, hacia: string, desde: readonly string[]): Promise<void>;
}

export interface DependenciasLimpieza {
  repo: RepoLimpieza;
  drive: DriveMovedor | null;
  limite?: number;
  log?: (m: string) => void;
}

export interface ResumenLimpieza {
  movidos: number;
  devueltos: number;
  errores: number;
}

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 480);
/** Error de Drive de «no existe» (ya borrado o sin acceso): no se reintenta. */
const noExiste = (e: unknown) => (e as { motivo?: string })?.motivo === "no_encontrado" || (e as { estado?: number })?.estado === 404;
/** Límite de Google o fallo de red: se para la vuelta y se reintenta en la siguiente. */
const pasajero = (e: unknown) => ["limite", "red", "token"].includes((e as { motivo?: string })?.motivo ?? "");

/** Carpeta destino (raíz o espejo de una subcarpeta), creada una sola vez y apuntada en el repositorio. */
async function carpetaDestino(d: DependenciasLimpieza & { drive: DriveMovedor }, a: Apartado, cache: Map<string, Promise<string>>): Promise<string> {
  const destino = a.destino!;
  const claveRaiz = `${a.raiz}:${destino}`;
  const raizDestino = () => memo(cache, claveRaiz, async () => {
    const guardada = await d.repo.carpeta(claveRaiz);
    if (guardada) return guardada;
    const padres = await d.drive.padres(a.raiz);
    if (!padres?.length) throw new Error("No encuentro la carpeta inventariada en Drive");
    const id = await d.drive.asegurarCarpeta(destino, padres[0]);
    await d.repo.guardarCarpeta(claveRaiz, id);
    return id;
  });
  if (!a.padre || a.padre === a.raiz) return await raizDestino();
  const claveEspejo = `${claveRaiz}:${a.padre}`;
  return await memo(cache, claveEspejo, async () => {
    const guardada = await d.repo.carpeta(claveEspejo);
    if (guardada) return guardada;
    const raiz = await raizDestino();
    const nombre = (await d.repo.nombreCarpeta(a.padre!)) ?? "Sin nombre";
    const id = await d.drive.crearCarpeta(nombre, raiz);
    await d.repo.guardarCarpeta(claveEspejo, id);
    return id;
  });
}

function memo(cache: Map<string, Promise<string>>, clave: string, crear: () => Promise<string>): Promise<string> {
  let p = cache.get(clave);
  if (!p) {
    p = crear();
    cache.set(clave, p);
    p.catch(() => cache.delete(clave));
  }
  return p;
}

/** Una vuelta: mueve (o devuelve) lo pendiente hasta el límite de tiempo. */
export async function vueltaLimpieza(d: DependenciasLimpieza): Promise<ResumenLimpieza> {
  const r: ResumenLimpieza = { movidos: 0, devueltos: 0, errores: 0 };
  if (!d.drive) return r;
  const dd = d as DependenciasLimpieza & { drive: DriveMovedor };
  const cola = await d.repo.pendientes(MAX_MOVER_VUELTA);
  if (!cola.length) return r;
  const cache = new Map<string, Promise<string>>();
  let parar = false;

  const uno = async (a: Apartado) => {
    try {
      if (a.clase === "devolver") {
        if (!a.padre || !a.movido_a) throw new Error("No se sabe de dónde venía");
        await dd.drive.mover(a.id, a.padre, [a.movido_a]);
        await d.repo.devuelto(a.id);
        r.devueltos++;
        return;
      }
      if (!a.destino || !RE_DESTINO.test(a.destino)) throw new Error(`Destino no válido: ${a.destino}`);
      const hacia = await carpetaDestino(dd, a, cache);
      await dd.drive.mover(a.id, hacia, a.padre ? [a.padre] : []);
      await d.repo.movido(a.id, hacia);
      r.movidos++;
    } catch (e) {
      if (pasajero(e)) {
        parar = true;
        d.log?.(`[limpieza] se para la vuelta: ${mensaje(e)}`);
        return;
      }
      r.errores++;
      await d.repo.fallo(a.id, noExiste(e) ? "Ya no está en Drive" : mensaje(e));
    }
  };

  for (let i = 0; i < cola.length && !parar; i += EN_PARALELO) {
    if (d.limite && Date.now() > d.limite) break;
    await Promise.all(cola.slice(i, i + EN_PARALELO).map(uno));
  }
  return r;
}
