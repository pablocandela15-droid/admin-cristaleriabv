import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { claveIA } from "../_shared/ia/modelos.ts";
import { crearFetchIA } from "../_shared/ia/proveedor.ts";
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { autenticar, type ConfigAuth, corsHeaders, esDocumentoPropio, jsonResponse, MENSAJE_SOLO_LO_PROPIO } from "./auth.ts";
import { configModelo } from "./modelo.ts";
import { configuracionesOcr } from "./modelosOcr.ts";
import { crearClienteOpenAI } from "./openai.ts";
import { cargarIndicaciones, conIndicaciones } from "./indicaciones.ts";
import { crearRegistroUso, type RegistroUsoOcr } from "./registroUso.ts";
import { anadirPagina, type ContextoGuardado, sustituirFactura } from "./guardado.ts";
import { iniciarTrabajo, validarInicio } from "./trabajos.ts";
import { ficheroDesdePayload, procesarSincrono } from "./unico.ts";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
const createClient = clienteConAuditoria(createClientBase, "procesar-factura");

// ============================================================================
//  procesar-factura  ·  Lectura (OCR con IA) de las facturas de proveedor
// ----------------------------------------------------------------------------
//  Cuatro modos (el panel siempre llama con el JWT del usuario):
//
//   · `modo: "iniciar"` (el normal): el panel ya ha subido las piezas (páginas
//     de un PDF, franjas de una imagen muy alta, o el fichero entero como
//     pieza única) a facturas-originales/pendientes/{uid}/{trabajo}/ y aquí
//     solo se crea el trabajo y se despacha; la lectura la hace `ocr-trabajo`
//     en segundo plano. Responde en < 2 s. Una pieza única se lee con el
//     MISMO código y modelo que el camino síncrono (unico.ts).
//
//   · SIN `modo` (camino síncrono de UNA página, respaldo):
//       IN : { archivo:{ nombre, tipo, size, contenido_base64 }, fecha }
//       OUT: { success, webhookResponse:{ numero_documento, ... } }
//     Si el documento ya existe → { duplicado: true, sustituible: {...} } para
//     que el panel ofrezca «Sustituir la existente».
//
//   · `modo: "sustituir"`: reemplaza EN SITIO la factura duplicada por el
//     documento nuevo ya leído (permiso de EDICIÓN en Facturas o, con
//     «Facturas · Subida», solo si la factura y el trabajo son suyos).
//
//   · `modo: "anadir_pagina"`: el documento nuevo es OTRA página («página
//     x/y») de una factura que ya existe: le AÑADE sus líneas sin borrar nada
//     y recalcula (mismo permiso que sustituir).
//
//  Permisos: subir exige «Facturas · Subida» o «Editar» en Facturas; con solo
//  «Ver» no se sube (ver auth.ts).
//
//  El código vive en módulos (prompts, modelo, openai, extraccion, guardado,
//  archivo, auth, pagina, pieza, consolidacion, trabajos) que también importa
//  `ocr-trabajo`. La clave de OpenAI es la del proceso «ocr»
//  (_shared/clave-openai.ts) y cada llamada queda en ia_uso (registroUso.ts).
// ============================================================================

const cfgAuth: ConfigAuth = {
  supabaseUrl: Deno.env.get("SUPABASE_URL")!,
  anonKey: Deno.env.get("SUPABASE_ANON_KEY")!,
  serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  crearCliente: createClient,
};

// Modelo de visión: secreto opcional OCR_MODELO (ver modelo.ts).
const envModelo = {
  OCR_MODELO: Deno.env.get("OCR_MODELO"),
  OCR_MODELO_PIEZAS: Deno.env.get("OCR_MODELO_PIEZAS"),
  OCR_DETALLE: Deno.env.get("OCR_DETALLE"),
};
let cfgModelo = configModelo(envModelo, "unico");
let modeloPiezas = configModelo(envModelo, "piezas").modelo;

// Manda ia_modelo_funcion (Super Admin › Servicios › Modelos):
// «procesar-factura» hace de OCR_MODELO y «ocr-trabajo» de
// OCR_MODELO_PIEZAS. Sin modelo en la tabla, el de Claude del reparto si hay
// ANTHROPIC_API_KEY y, si no, los secretos de siempre (modelosOcr.ts). El resto
// (detail, techos, esquema) lo sigue decidiendo modelo.ts. Caché de 60 s.
async function refrescarModelos(): Promise<void> {
  const cliente = createClient(cfgAuth.supabaseUrl, cfgAuth.serviceKey);
  const c = await configuracionesOcr(envModelo, { cliente });
  cfgModelo = c.unico;
  modeloPiezas = c.piezas.modelo;
}

/** `fetch` que manda a Claude los modelos claude-… y a OpenAI el resto (ver _shared/ia). */
const fetchIA = crearFetchIA({ funcion: "procesar-factura" });

// Cada llamada a la IA deja su fila en ia_uso (registroUso.ts), con el
// documento en el disparador: `trabajo:<uuid>` al sustituir, `subida:<uuid>`
// (uno nuevo por petición) en el camino síncrono.
function contexto(disparador = `subida:${crypto.randomUUID()}`): ContextoGuardado & { registro: RegistroUsoOcr } {
  const supabase = createClient(cfgAuth.supabaseUrl, cfgAuth.serviceKey);
  const registro = crearRegistroUso({ funcion: "procesar-factura", disparador, cliente: supabase });
  return {
    supabase,
    // Indicaciones por proveedor (proveedores.notas_ia) en el prompt de extracción.
    openai: conIndicaciones(
      crearClienteOpenAI({ apiKey: claveIA("ocr"), config: cfgModelo, fetch: fetchIA, alUsar: registro.alUsar }),
      () => cargarIndicaciones(supabase),
    ),
    registro,
  };
}

serve(conAuditoriaDePeticion("procesar-factura", createClientBase, async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  await refrescarModelos();

  // Autenticación ANTES de tocar la IA o la base de datos.
  const auth = await autenticar(req, cfgAuth, "subir");
  if (!auth.ok) return auth.response;

  try {
    const payload = await req.json();

    // ── Crear el trabajo de lectura ──
    if (payload?.modo === "iniciar") {
      const v = validarInicio(payload, auth.userId);
      if (!v.ok) return jsonResponse({ success: false, error: v.error });
      const ctx = contexto();
      // Una sola pieza = documento de una página leído en segundo plano con
      // el código y el modelo (OCR_MODELO) del camino síncrono.
      const modelo = v.peticion.piezas.length === 1 ? cfgModelo.modelo : modeloPiezas;
      return jsonResponse(await iniciarTrabajo(ctx.supabase, auth.userId, v.peticion, modelo));
    }

    // ── Sustituir la factura existente por el documento nuevo, o añadirle
    //    el documento nuevo como otra página ──
    if (payload?.modo === "sustituir" || payload?.modo === "anadir_pagina") {
      const facturaId = Number(payload.factura_id);
      const trabajoId = String(payload.trabajo_id ?? "");
      if (!Number.isInteger(facturaId) || facturaId <= 0 || !trabajoId) {
        return jsonResponse({ success: false, error: "Faltan factura_id o trabajo_id" });
      }
      // Sin «Editar», solo sobre lo propio (factura y trabajo subidos por él).
      if (!auth.editar) {
        const admin = createClient(cfgAuth.supabaseUrl, cfgAuth.serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
        if (!(await esDocumentoPropio(admin, facturaId, trabajoId, auth.userId))) {
          return jsonResponse({ success: false, error: MENSAJE_SOLO_LO_PROPIO }, 403);
        }
      }
      const esperado = payload.esperado && typeof payload.esperado === "object"
        ? {
          ...(Number.isInteger(payload.esperado.lineas) ? { lineas: payload.esperado.lineas } : {}),
          ...(typeof payload.esperado.updated_at === "string" ? { updated_at: payload.esperado.updated_at } : {}),
        }
        : {};
      const ctx = contexto(`trabajo:${trabajoId.slice(0, 36)}`);
      try {
        const args = { trabajoId, facturaId, userId: auth.userId, esperado };
        return jsonResponse(
          payload.modo === "anadir_pagina" ? await anadirPagina(ctx, args) : await sustituirFactura(ctx, args),
        );
      } finally {
        await ctx.registro.esperar();
      }
    }

    // ── Camino síncrono de una página (respaldo del panel). Código en
    //    unico.ts, el MISMO que lee y guarda los trabajos de una pieza de
    //    ocr-trabajo.
    const archivo = payload.archivo;
    if (!archivo?.contenido_base64) throw new Error("No se recibió ningún archivo");
    const fichero = ficheroDesdePayload(archivo);

    console.log(
      `[procesar-factura] ${archivo.nombre} (${fichero.mime}) — user ${auth.userId} — modelo ${cfgModelo.modelo}/${cfgModelo.detalle}`,
    );
    const ctx = contexto();
    try {
      return jsonResponse(await procesarSincrono(ctx, fichero, auth.userId));
    } finally {
      await ctx.registro.esperar();
    }
  } catch (error) {
    console.error("[procesar-factura] Error:", error);
    const msg = error instanceof Error ? error.message : "Error desconocido";
    // HTTP 200 a propósito: el panel lee `success:false` del cuerpo.
    return jsonResponse({ success: false, error: msg });
  }
}));
