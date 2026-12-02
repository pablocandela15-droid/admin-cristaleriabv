import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import PostalMime from "https://esm.sh/postal-mime@4.1.4";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
import { ClienteDrive, configGoogleCompleta, limpiarConfigGoogle, URL_DRIVE } from "../_shared/google-drive.ts";
import { modeloDeFuncion } from "../_shared/modelo-funcion.ts";
import { autenticar, type ConfigAuth, corsHeaders, jsonResponse, verificarSecreto } from "../procesar-factura/auth.ts";
import { configModelo } from "../procesar-factura/modelo.ts";
import { ayudaLogin, cifrarContrasena, descifrarContrasena, validarCuenta } from "./cuentas.ts";
import { ClienteImap, ErrorImap, type TransporteImap } from "./imap.ts";
import { type CorreoParseado, type Cuenta, type Dependencias, vuelta } from "./motor.ts";
import { crearRepoImportaciones, crearRepoLimpieza, crearRepositorio } from "./repositorio.ts";
import { type DriveMovedor, vueltaLimpieza } from "./limpiar-drive.ts";
import {
  comprobarCarpeta,
  type DependenciasImportar,
  type DriveLector,
  type FicheroListado,
  idCarpetaDeEnlace,
  vueltaImportaciones,
} from "./importar-drive.ts";

// ============================================================================
//  correo-facturas · Leer las facturas que llegan por correo (IMAP → OCR → Drive)
// ----------------------------------------------------------------------------
//  · Cron «correo-facturas» (cada 5 min, pg_net con x-ocr-secret): una vuelta
//    (motor.ts): primero lleva a Drive lo que el OCR ya terminó, luego mira
//    los correos nuevos de cada cuenta activa.
//  · Panel (JWT de alguien con «Editar» en Facturas), por `modo`:
//      guardar  { id?, nombre, email, servidor, puerto, usuario, carpeta, activa, contrasena? }
//               prueba a entrar y, si puede, guarda (contraseña cifrada).
//      probar   lo mismo sin guardar.
//      borrar   { id }
//      revisar  { id? } una vuelta ahora (solo esa cuenta si llega id).
//      importar_drive { url } importa las facturas de una carpeta de Drive
//               (importar-drive.ts): la comprueba, la apunta y lee la
//               primera tanda; el resto, en las vueltas siguientes.
//      cancelar_importacion { id }
//  Secretos: OCR_TRABAJOS_SECRET (ya está; también cifra las contraseñas si
//  no hay CORREO_CLAVE_CIFRADO), GOOGLE_CLIENT_ID/SECRET/REFRESH_TOKEN (los
//  del Drive del panel) y, opcional, FACTURAS_DRIVE_CARPETA_ID (carpeta raíz;
//  sin él se crea «FACTURAS» en Mi unidad). Ver docs/CORREO-FACTURAS.md.
// ============================================================================

const createClient = clienteConAuditoria(createClientBase, "correo-facturas");
const URL_SB = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cfgAuth: ConfigAuth = {
  supabaseUrl: URL_SB,
  anonKey: Deno.env.get("SUPABASE_ANON_KEY")!,
  serviceKey: SERVICE,
  crearCliente: createClient,
};
const clave = () => (Deno.env.get("CORREO_CLAVE_CIFRADO") || Deno.env.get("OCR_TRABAJOS_SECRET") || "").trim();
const MS_VUELTA = 110_000;

/** Transporte TLS de Deno con tiempo máximo por lectura. */
async function transporteTls(host: string, puerto: number, ms = 30_000): Promise<TransporteImap> {
  let conn: Deno.TlsConn;
  try {
    conn = await Promise.race([
      Deno.connectTls({ hostname: host, port: puerto }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("tiempo")), ms)),
    ]);
  } catch (e) {
    throw new ErrorImap(`No se puede conectar con ${host}:${puerto} (${(e as Error)?.message ?? e})`, "red");
  }
  const buf = new Uint8Array(64 * 1024);
  return {
    async leer() {
      let t: ReturnType<typeof setTimeout> | undefined;
      try {
        const n = await Promise.race([
          conn.read(buf),
          new Promise<never>((_, rej) => {
            t = setTimeout(() => rej(new ErrorImap("El servidor de correo no responde", "tiempo")), ms);
          }),
        ]);
        return n === null ? null : buf.slice(0, n);
      } finally {
        clearTimeout(t);
      }
    },
    async escribir(d) {
      let escrito = 0;
      while (escrito < d.length) escrito += await conn.write(d.subarray(escrito));
    },
    cerrar() {
      try {
        conn.close();
      } catch {
        // ya cerrada
      }
    },
  };
}

async function abrirImap(c: Pick<Cuenta, "servidor" | "puerto" | "usuario">, contrasena: string): Promise<ClienteImap> {
  const imap = new ClienteImap(await transporteTls(c.servidor, c.puerto));
  try {
    await imap.saludo();
    await imap.login(c.usuario, contrasena);
    return imap;
  } catch (e) {
    await imap.salir();
    throw e;
  }
}

async function parsear(bruto: Uint8Array): Promise<CorreoParseado> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const e: any = await PostalMime.parse(bruto, { attachmentEncoding: "arraybuffer" });
  const de = e.from?.address ? (e.from.name ? `${e.from.name} <${e.from.address}>` : e.from.address) : null;
  const fecha = e.date ? new Date(e.date) : null;
  return {
    asunto: e.subject ?? null,
    remitente: de,
    messageId: e.messageId ?? null,
    fecha: fecha && !Number.isNaN(fecha.getTime()) ? fecha : null,
    texto: e.text ?? null,
    html: e.html ?? null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    adjuntos: (e.attachments ?? []).map((a: any) => ({
      nombre: a.filename ?? null,
      mime: a.mimeType ?? null,
      disposicion: a.disposition ?? null,
      contenido: a.content instanceof ArrayBuffer ? new Uint8Array(a.content) : new Uint8Array(a.content ?? []),
    })),
  };
}

async function sha256(b: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Lectura de carpetas de Drive con el ClienteDrive del panel (necesita drive.readonly o drive). */
function lectorDrive(c: ClienteDrive): DriveLector {
  const campos = "nextPageToken,files(id,name,mimeType,size,createdTime,description,trashed,parents,md5Checksum)";
  return {
    alcances: async () => (await c.token()).alcances,
    metadatos: (id) => c.metadatos(id, "id,name,mimeType,trashed"),
    async hijos(carpetas) {
      const q = `(${carpetas.map((id) => `'${id}' in parents`).join(" or ")}) and trashed=false`;
      const salida: FicheroListado[] = [];
      let pagina: string | undefined;
      do {
        const url = `${URL_DRIVE}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(campos)}&pageSize=1000` +
          `&supportsAllDrives=true&includeItemsFromAllDrives=true${pagina ? `&pageToken=${encodeURIComponent(pagina)}` : ""}`;
        const j = await c.json<{ files?: FicheroListado[]; nextPageToken?: string }>(url);
        salida.push(...(j.files ?? []));
        pagina = j.nextPageToken;
      } while (pagina && salida.length < 50_000);
      return salida;
    },
    descargar: async (id) => (await c.descargar(id)).bytes,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dependenciasImportar(supabase: any, d: Dependencias): DependenciasImportar {
  return {
    repo: d.repo,
    imp: crearRepoImportaciones(supabase),
    lector: d.drive instanceof ClienteDrive ? lectorDrive(d.drive) : null,
    carpetaRaiz: d.carpetaRaiz,
    sha256,
    limite: d.limite,
    log: d.log,
  };
}

/** Correo + Drive (motor.ts) y luego las importaciones de carpetas de Drive, con el mismo tiempo máximo. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function vueltaCompleta(supabase: any, soloCuenta?: string, forzar = false) {
  const d = dependencias(supabase);
  const r = await vuelta(d, soloCuenta, forzar);
  const importaciones = await vueltaImportaciones(dependenciasImportar(supabase, d)).catch((e) => {
    console.error("[correo-facturas] importaciones · error:", mensaje(e));
    return [];
  });
  const limpieza = await vueltaLimpieza({
    repo: crearRepoLimpieza(supabase),
    drive: d.drive instanceof ClienteDrive ? movedorDrive(d.drive) : null,
    limite: d.limite,
    log: d.log,
  }).catch((e) => {
    console.error("[correo-facturas] limpieza · error:", mensaje(e));
    return null;
  });
  return { ...r, importaciones, limpieza };
}

/** Mover dentro de Drive (apartar lo que no es factura) con el ClienteDrive del panel (necesita el alcance drive). */
function movedorDrive(c: ClienteDrive): DriveMovedor {
  return {
    padres: async (id) => (await c.metadatos(id, "id,parents"))?.parents ?? null,
    crearCarpeta: (nombre, padre) => c.crearCarpeta(nombre, padre),
    asegurarCarpeta: (nombre, padre) => c.asegurarCarpeta(nombre, padre),
    mover: (id, hacia, desde) => c.mover(id, hacia, desde),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dependencias(supabase: any): Dependencias {
  const google = limpiarConfigGoogle({
    clientId: Deno.env.get("GOOGLE_CLIENT_ID"),
    clientSecret: Deno.env.get("GOOGLE_CLIENT_SECRET"),
    refreshToken: Deno.env.get("GOOGLE_REFRESH_TOKEN"),
  });
  const envModelo = { OCR_MODELO: Deno.env.get("OCR_MODELO"), OCR_MODELO_PIEZAS: Deno.env.get("OCR_MODELO_PIEZAS"), OCR_DETALLE: Deno.env.get("OCR_DETALLE") };
  const modelo = async () => {
    const tabla = await modeloDeFuncion("procesar-factura", "", { cliente: supabase }).catch(() => "");
    return configModelo({ ...envModelo, OCR_MODELO: tabla || envModelo.OCR_MODELO }, "unico").modelo;
  };
  return {
    repo: crearRepositorio(supabase, modelo),
    drive: configGoogleCompleta(google) ? new ClienteDrive({ config: google }) : null,
    carpetaRaiz: (Deno.env.get("FACTURAS_DRIVE_CARPETA_ID") ?? "").trim() || null,
    abrirImap,
    descifrar: (x) => descifrarContrasena(x, clave()),
    parsear,
    sha256,
    limite: Date.now() + MS_VUELTA,
    log: (m) => console.log(`[correo-facturas] ${m}`),
  };
}

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));

serve(conAuditoriaDePeticion("correo-facturas", createClientBase, async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  const supabase = createClient(URL_SB, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } });

  // ── Cron ──
  if (req.headers.has("x-ocr-secret")) {
    const denegado = verificarSecreto(req, Deno.env.get("OCR_TRABAJOS_SECRET"));
    if (denegado) return denegado;
    try {
      const r = await vueltaCompleta(supabase);
      console.log(`[correo-facturas] cron · ${JSON.stringify(r)}`);
      return jsonResponse({ ok: true, ...r });
    } catch (e) {
      console.error("[correo-facturas] cron · error:", mensaje(e));
      return jsonResponse({ ok: false, error: mensaje(e) }, 500);
    }
  }

  // ── Panel ──
  const a = await autenticar(req, cfgAuth, "edit");
  if (!a.ok) return a.response;
  const body = await req.json().catch(() => ({}));
  const modo = String(body?.modo ?? "");
  try {
    if (modo === "borrar") {
      const id = String(body?.id ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonResponse({ ok: false, error: "Id no válido" }, 400);
      const { error } = await supabase.from("correo_cuentas").delete().eq("id", id);
      if (error) throw new Error(error.message);
      return jsonResponse({ ok: true });
    }

    if (modo === "revisar") {
      const id = typeof body?.id === "string" ? body.id : undefined;
      // «Revisar ahora» desde el panel: sin esperar a que pase la hora.
      const r = await vueltaCompleta(supabase, id, true);
      return jsonResponse({ ok: true, ...r });
    }

    if (modo === "importar_drive") {
      const carpeta = idCarpetaDeEnlace(body?.url);
      if (!carpeta) return jsonResponse({ ok: false, error: "Pega el enlace de una carpeta de Google Drive (drive.google.com/drive/folders/…)." }, 400);
      const d = dependencias(supabase);
      const di = dependenciasImportar(supabase, d);
      let c: Awaited<ReturnType<typeof comprobarCarpeta>>;
      try {
        c = await comprobarCarpeta(di.lector, carpeta);
      } catch (e) {
        c = { ok: false, error: `Google Drive: ${mensaje(e)}` };
      }
      if (!c.ok) return jsonResponse({ ok: false, error: c.error }, 200);
      const { data: enMarcha } = await supabase.from("drive_importaciones").select("id")
        .eq("carpeta_id", carpeta).in("estado", ["pendiente", "leyendo"]).limit(1);
      if (enMarcha?.length) return jsonResponse({ ok: false, error: "Esa carpeta ya se está importando." }, 200);
      const { data, error } = await supabase.from("drive_importaciones")
        .insert({ carpeta_id: carpeta, nombre: c.nombre.slice(0, 300), creado_por: a.userId, carpetas: [carpeta] })
        .select("id").single();
      if (error) throw new Error(error.message);
      // Primera tanda ahora (unos segundos, para responder pronto); el resto, cada 5 minutos.
      const importaciones = await vueltaImportaciones({ ...di, limite: Date.now() + 20_000 }).catch(() => []);
      return jsonResponse({ ok: true, id: data.id, nombre: c.nombre, importaciones });
    }

    if (modo === "cancelar_importacion") {
      const id = String(body?.id ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonResponse({ ok: false, error: "Id no válido" }, 400);
      const { error } = await supabase.from("drive_importaciones")
        .update({ estado: "cancelada", carpetas: [], ficheros: [], lease_hasta: null }).eq("id", id).in("estado", ["pendiente", "leyendo"]);
      if (error) throw new Error(error.message);
      return jsonResponse({ ok: true });
    }

    if (modo === "guardar" || modo === "probar") {
      const v = validarCuenta(body, !body?.id);
      if (!v.ok) return jsonResponse({ ok: false, error: v.error }, 400);
      const d = v.datos;
      let contrasena = d.contrasena;
      if (!contrasena && d.id) {
        const { data } = await supabase.from("correo_cuentas_secretos").select("contrasena").eq("cuenta_id", d.id).maybeSingle();
        if (data?.contrasena) contrasena = await descifrarContrasena(data.contrasena, clave());
      }
      if (!contrasena) return jsonResponse({ ok: false, error: "Falta la contraseña" }, 400);
      // Probar a entrar y abrir la carpeta antes de guardar nada.
      let carpeta: { existentes: number } | null = null;
      try {
        const imap = await abrirImap(d, contrasena);
        try {
          carpeta = await imap.abrir(d.carpeta);
        } finally {
          await imap.salir();
        }
      } catch (e) {
        return jsonResponse({ ok: false, error: ayudaLogin(d.servidor, mensaje(e)) }, 200);
      }
      if (modo === "probar") return jsonResponse({ ok: true, correos: carpeta?.existentes ?? 0 });

      const fila = {
        nombre: d.nombre,
        email: d.email,
        servidor: d.servidor,
        puerto: d.puerto,
        usuario: d.usuario,
        carpeta: d.carpeta,
        activa: d.activa,
        ultimo_error: null,
      };
      let id = d.id;
      if (id) {
        const { data: previa } = await supabase.from("correo_cuentas").select("servidor, usuario, carpeta, creado_por").eq("id", id).maybeSingle();
        if (!previa) return jsonResponse({ ok: false, error: "Esa cuenta ya no existe" }, 404);
        // Otro buzón u otra carpeta: se empieza de nuevo (últimos días).
        const reinicio = previa.servidor !== d.servidor || previa.usuario !== d.usuario || previa.carpeta !== d.carpeta
          ? { ultimo_uid: null, uid_validity: null }
          : {};
        const { error } = await supabase.from("correo_cuentas")
          .update({ ...fila, ...reinicio, creado_por: previa.creado_por ?? a.userId }).eq("id", id);
        if (error) throw new Error(error.code === "23505" ? "Ya hay una cuenta con ese correo y esa carpeta" : error.message);
      } else {
        const { data, error } = await supabase.from("correo_cuentas").insert({ ...fila, creado_por: a.userId }).select("id").single();
        if (error) throw new Error(error.code === "23505" ? "Ya hay una cuenta con ese correo y esa carpeta" : error.message);
        id = data.id;
      }
      if (d.contrasena) {
        const { error } = await supabase.from("correo_cuentas_secretos")
          .upsert({ cuenta_id: id, contrasena: await cifrarContrasena(d.contrasena, clave()), updated_at: new Date().toISOString() });
        if (error) throw new Error(error.message);
      }
      return jsonResponse({ ok: true, id, correos: carpeta?.existentes ?? 0 });
    }

    return jsonResponse({ ok: false, error: "Modo no válido" }, 400);
  } catch (e) {
    console.error(`[correo-facturas] ${modo} · error:`, mensaje(e));
    return jsonResponse({ ok: false, error: mensaje(e) }, 500);
  }
}));
