// ============================================================================
//  correo-facturas/repositorio.ts · El Repositorio del motor sobre Supabase
// ----------------------------------------------------------------------------
//  Service role. El OCR se arranca con el MISMO código que usa el panel
//  (procesar-factura/trabajos.ts → iniciarTrabajo): el adjunto se sube como
//  pieza única a facturas-originales/pendientes/{usuario}/{trabajo}/ y
//  ocr-trabajo lo lee en segundo plano.
// ============================================================================

import { iniciarTrabajo, validarInicio } from "../procesar-factura/trabajos.ts";
import { STORAGE_BUCKET } from "../procesar-factura/archivo.ts";
import { extension, type TipoAdjunto } from "./filtro.ts";
import type { AdjuntoPendiente, Cuenta, EstadoLectura, NuevoAdjunto, Repositorio } from "./motor.ts";
import type { Importacion, RepoImportaciones } from "./importar-drive.ts";
import type { Apartado, RepoLimpieza } from "./limpiar-drive.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = any;

const COLUMNAS_CUENTA =
  "id, nombre, email, servidor, puerto, usuario, carpeta, creado_por, uid_validity, ultimo_uid, correos_revisados, adjuntos_leidos, revisado_at";

function falla(contexto: string, error: { message?: string } | null | undefined): never {
  throw new Error(`${contexto}: ${error?.message ?? "error desconocido"}`);
}

export function crearRepositorio(supabase: Supa, modeloOcr: () => Promise<string>): Repositorio {
  return {
    async remitentesExcluidos(): Promise<string[]> {
      const { data, error } = await supabase.from("correo_remitentes_excluidos").select("patron");
      if (error) falla("remitentes excluidos", error);
      return (data ?? []).map((r: { patron: string }) => r.patron);
    },

    async cuentasActivas(): Promise<Cuenta[]> {
      const { data, error } = await supabase.from("correo_cuentas").select(COLUMNAS_CUENTA).eq("activa", true).order("created_at");
      if (error) falla("cuentas", error);
      return data ?? [];
    },

    async reclamar(id: string): Promise<Cuenta | null> {
      const { data, error } = await supabase.rpc("correo_reclamar_cuenta", { p_id: id, p_seg: 240 });
      if (error) falla("reclamar cuenta", error);
      return (Array.isArray(data) ? data[0] : data) ?? null;
    },

    async soltar(id, cambios) {
      const { error } = await supabase.from("correo_cuentas").update(cambios).eq("id", id);
      if (error) console.error("[correo-facturas] guardar estado de la cuenta:", error.message);
    },

    async contrasena(id) {
      const { data, error } = await supabase.from("correo_cuentas_secretos").select("contrasena").eq("cuenta_id", id).maybeSingle();
      if (error) falla("contraseña", error);
      return data?.contrasena ?? null;
    },

    async shaYaLeido(sha) {
      const { count, error } = await supabase.from("correo_adjuntos").select("id", { count: "exact", head: true })
        .eq("sha256", sha).neq("estado", "repetido");
      if (error) falla("buscar repetidos", error);
      return (count ?? 0) > 0;
    },

    async insertarAdjunto(a: NuevoAdjunto) {
      const { data, error } = await supabase.from("correo_adjuntos").insert(a).select("id").single();
      if (error) {
        if (error.code === "23505") return null;
        falla("guardar adjunto", error);
      }
      return Number(data.id);
    },

    async actualizarAdjunto(id, cambios) {
      const { error } = await supabase.from("correo_adjuntos").update(cambios).eq("id", id);
      if (error) falla("actualizar adjunto", error);
    },

    async adjuntosPendientes(maximo): Promise<AdjuntoPendiente[]> {
      const { data, error } = await supabase.from("correo_adjuntos")
        .select("id, origen, nombre, mime, recibido_at, trabajo_id, copia_path, intentos, created_at")
        .eq("estado", "leyendo").order("created_at").limit(maximo);
      if (error) falla("adjuntos pendientes", error);
      return data ?? [];
    },

    async estadoLectura(trabajoId): Promise<EstadoLectura | null> {
      const { data: t, error } = await supabase.from("ocr_trabajos")
        .select("estado, error, factura_id, documento_pendiente").eq("id", trabajoId).maybeSingle();
      if (error) falla("trabajo de OCR", error);
      if (!t) return null;
      // Completado: su factura. Repetido: la factura que ya existía.
      const facturaId: number | null = t.factura_id ?? t.documento_pendiente?.existente?.id ?? null;
      let proveedor: string | null = null;
      let fecha: string | null = null;
      if (facturaId) {
        const { data: f } = await supabase.from("facturas")
          .select("proveedor, fecha, proveedores(nombre, nombre_comercial)").eq("id", facturaId).maybeSingle();
        if (f) {
          const p = Array.isArray(f.proveedores) ? f.proveedores[0] : f.proveedores;
          proveedor = p?.nombre_comercial || p?.nombre || f.proveedor || null;
          fecha = f.fecha ?? null;
        }
      }
      if (!proveedor && t.documento_pendiente?.datos) {
        proveedor = t.documento_pendiente.datos.proveedor ?? null;
        fecha = fecha ?? t.documento_pendiente.datos.fecha ?? null;
      }
      const noEsFactura = t.estado === "fallido" && /no es una factura/i.test(String(t.error ?? ""));
      return { estado: t.estado, noEsFactura, facturaId, proveedor, fecha };
    },

    async descargar(ruta) {
      const { data, error } = await supabase.storage.from(STORAGE_BUCKET).download(ruta);
      if (error || !data) falla(`descargar ${ruta}`, error);
      return new Uint8Array(await data.arrayBuffer());
    },

    async guardarCopia(id: number, _nombre: string, tipo: TipoAdjunto, bytes: Uint8Array) {
      const hoy = new Date().toISOString();
      const ruta = `correo/${hoy.slice(0, 4)}/${hoy.slice(5, 7)}/${id}.${extension(tipo)}`;
      const { error } = await supabase.storage.from(STORAGE_BUCKET).upload(ruta, bytes, { contentType: tipo, upsert: true });
      if (error) falla("guardar copia", error);
      return ruta;
    },

    async borrarCopia(ruta) {
      const { error } = await supabase.storage.from(STORAGE_BUCKET).remove([ruta]);
      if (error) falla("borrar copia", error);
    },

    async iniciarOcr({ usuario, nombre, tipo, bytes }) {
      const trabajo = crypto.randomUUID();
      const ruta = `pendientes/${usuario}/${trabajo}/pieza-1.${extension(tipo)}`;
      const { error: eSubida } = await supabase.storage.from(STORAGE_BUCKET).upload(ruta, bytes, { contentType: tipo, upsert: false });
      if (eSubida) falla("subir al cubo", eSubida);
      const v = validarInicio({
        modo: "iniciar",
        trabajo_id: trabajo,
        nombre,
        origen: tipo === "application/pdf" ? "pdf" : "imagen",
        piezas: [{ numero: 1, path: ruta, mime: tipo, bytes: bytes.byteLength, pieza: "pagina", pagina_doc: 1 }],
      }, usuario);
      if (!v.ok) throw new Error(v.error);
      const r = await iniciarTrabajo(supabase, usuario, v.peticion, await modeloOcr());
      if (!r.success) throw new Error(String(r.error ?? "no se pudo crear el trabajo de OCR"));
      return trabajo;
    },
  };
}

/** Las importaciones de carpetas de Drive (drive_importaciones) sobre Supabase. */
export function crearRepoImportaciones(supabase: Supa): RepoImportaciones {
  return {
    async activas() {
      const { data, error } = await supabase.from("drive_importaciones").select("id")
        .in("estado", ["pendiente", "leyendo"]).order("created_at").limit(20);
      if (error) falla("importaciones", error);
      return data ?? [];
    },

    async reclamar(id): Promise<Importacion | null> {
      const { data, error } = await supabase.rpc("drive_reclamar_importacion", { p_id: id, p_seg: 240 });
      if (error) falla("reclamar importación", error);
      // La función devuelve la fila entera (con la cola).
      return (Array.isArray(data) ? data[0] : data) ?? null;
    },

    async guardar(id, cambios) {
      const { error } = await supabase.from("drive_importaciones").update(cambios).eq("id", id);
      if (error) falla("guardar importación", error);
    },

    async inventariar(importacionId, hijos) {
      for (let i = 0; i < hijos.length; i += 500) {
        const filas = hijos.slice(i, i + 500).map((h) => ({
          id: h.id,
          importacion_id: importacionId,
          padre: h.parents?.[0] ?? null,
          nombre: h.name.slice(0, 1000),
          mime: h.mimeType,
          es_carpeta: h.mimeType === "application/vnd.google-apps.folder",
          bytes: h.size ? Number(h.size) : null,
          md5: h.md5Checksum ?? null,
          creado: h.createdTime ?? null,
          descripcion: h.description ? h.description.slice(0, 500) : null,
        }));
        const { error } = await supabase.from("drive_inventario").upsert(filas, { onConflict: "id" });
        if (error) falla("guardar inventario", error);
      }
    },

    async yaImportado(driveId) {
      const { count, error } = await supabase.from("correo_adjuntos").select("id", { count: "exact", head: true }).eq("drive_origen_id", driveId);
      if (error) falla("buscar importados", error);
      return (count ?? 0) > 0;
    },
  };
}

/** Apartar lo que no es factura (limpiar-drive.ts) sobre drive_inventario. */
export function crearRepoLimpieza(supabase: Supa): RepoLimpieza {
  const raices = new Map<string, string>();
  const raizDe = async (importacionId: string): Promise<string> => {
    const ya = raices.get(importacionId);
    if (ya) return ya;
    const { data, error } = await supabase.from("drive_importaciones").select("carpeta_id").eq("id", importacionId).single();
    if (error) falla("carpeta inventariada", error);
    raices.set(importacionId, data.carpeta_id);
    return data.carpeta_id;
  };
  const marcar = async (id: string, cambios: Record<string, unknown>) => {
    const { error } = await supabase.from("drive_inventario").update(cambios).eq("id", id);
    if (error) falla("apuntar movimiento", error);
  };
  return {
    async pendientes(max): Promise<Apartado[]> {
      const cols = "id, nombre, padre, destino, clase, movido_a, importacion_id";
      const devolver = await supabase.from("drive_inventario").select(cols)
        .eq("clase", "devolver").not("movido_at", "is", null).is("error_mov", null).limit(max);
      if (devolver.error) falla("pendientes de devolver", devolver.error);
      const resto = Math.max(0, max - (devolver.data?.length ?? 0));
      const mover = resto
        ? await supabase.from("drive_inventario").select(cols)
          .not("destino", "is", null).is("movido_at", null).is("error_mov", null)
          .or("clase.is.null,clase.neq.devolver").order("padre").limit(resto)
        : { data: [], error: null };
      if (mover.error) falla("pendientes de mover", mover.error);
      const filas = [...(devolver.data ?? []), ...(mover.data ?? [])];
      const salida: Apartado[] = [];
      for (const f of filas) salida.push({ ...f, raiz: await raizDe(f.importacion_id) });
      return salida;
    },
    async nombreCarpeta(id) {
      const { data, error } = await supabase.from("drive_inventario").select("nombre").eq("id", id).maybeSingle();
      if (error) falla("nombre de carpeta", error);
      return data?.nombre ?? null;
    },
    async carpeta(clave) {
      const { data, error } = await supabase.from("drive_limpieza_carpetas").select("carpeta_id").eq("clave", clave).maybeSingle();
      if (error) falla("carpeta destino", error);
      return data?.carpeta_id ?? null;
    },
    async guardarCarpeta(clave, id) {
      const { error } = await supabase.from("drive_limpieza_carpetas").upsert({ clave, carpeta_id: id }, { onConflict: "clave" });
      if (error) falla("guardar carpeta destino", error);
    },
    movido: (id, hacia) => marcar(id, { movido_at: new Date().toISOString(), movido_a: hacia }),
    devuelto: (id) => marcar(id, { movido_at: null, movido_a: null, destino: null, clase: null }),
    fallo: (id, error) => marcar(id, { error_mov: error.slice(0, 500) }),
  };
}
