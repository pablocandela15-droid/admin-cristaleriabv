import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { claveIA, modeloIA } from "../_shared/ia/modelos.ts";
import { crearFetchIA } from "../_shared/ia/proveedor.ts";
import { motivoErrorOpenAI } from "../_shared/error-openai.ts";
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { autenticar, corsHeaders, jsonResponse, verificarSecreto } from "../procesar-factura/auth.ts";
import { AcumuladorUso, registrarUso } from "../_shared/registrar-uso-ia.ts";
import { clasificarPendientes, FUNCION, MODELO_POR_DEFECTO } from "./clasificacion.ts";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
const createClient = clienteConAuditoria(createClientBase, "clasificar-productos");

// ============================================================================
//  clasificar-productos · catálogo y categoría de las líneas nuevas
// ----------------------------------------------------------------------------
//  Las líneas cuyo texto ya está en productos_alias se asignan solas en la
//  base de datos (trigger). Esta función se encarga del resto: una llamada
//  barata al modelo por tanda (ver clasificacion.ts).
//
//  Quién la llama (verify_jwt = false en config.toml, autenticación propia):
//    · El cron «clasificar-productos» (pg_net, cada 5 min y solo si hay líneas
//      recientes sin producto): cabecera x-ocr-secret == OCR_TRABAJOS_SECRET
//      (el MISMO secreto que ocr-trabajo; en Vault, «ocr_trabajos_secret»).
//      Tiempo constante y FALLA CERRADO.
//    · El botón «Clasificar con IA» de Facturas › Productos: JWT de un usuario
//      con permiso de EDICIÓN en facturas.
//  No acepta datos del cuerpo: todo lo lee de la base de datos.
//
//  Secretos: ANTHROPIC_API_KEY (Claude; sin ella sigue en OpenAI con
//  OPENAI_API_KEY), OCR_TRABAJOS_SECRET y, opcional, CLASIFICAR_PRODUCTOS_MODELO.
//  Modelo: el de Claude del reparto (_shared/ia/modelos.ts) o, sin su clave,
//  gpt-5.6-luna.
//  Respuesta: { ok, pendientes, textos, propuestas, aplicado:{productos_creados, alias_creados, lineas_asignadas} }
// ============================================================================

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const pedido = (Deno.env.get("CLASIFICAR_PRODUCTOS_MODELO") ?? "").trim();
const MODELO = /^[a-z0-9][a-z0-9.-]{2,60}$/i.test(pedido) ? pedido : MODELO_POR_DEFECTO;
// Desde el 07/11/2026 manda ia_modelo_funcion (Super Admin › Servicios ›
// Modelos); sin modelo en la tabla, el del reparto de Claude o este de arriba.
const fetchIA = crearFetchIA({ funcion: FUNCION });

const cfgAuth = {
  supabaseUrl: URL_SB,
  anonKey: Deno.env.get("SUPABASE_ANON_KEY")!,
  serviceKey: SERVICE,
  crearCliente: createClient,
};

serve(conAuditoriaDePeticion("clasificar-productos", createClientBase, async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);

  let disparador: string;
  if (req.headers.has("x-ocr-secret")) {
    const denegado = verificarSecreto(req, Deno.env.get("OCR_TRABAJOS_SECRET"));
    if (denegado) return denegado;
    disparador = "cron";
  } else {
    const a = await autenticar(req, cfgAuth, "edit");
    if (!a.ok) return a.response;
    disparador = `usuario:${a.userId}`;
  }

  const supabase = createClient(URL_SB, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } });
  const modelo = await modeloIA(FUNCION, MODELO, { cliente: supabase, proceso: "ocr" });
  const uso = new AcumuladorUso(FUNCION, modelo, "chat");
  const t0 = Date.now();
  try {
    const r = await clasificarPendientes({
      supabase,
      llamarModelo: async (mensajes, esquema) => {
        const res = await fetchIA("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${claveIA("ocr")}` },
          body: JSON.stringify({
            model: modelo,
            max_completion_tokens: 16000,
            response_format: { type: "json_schema", json_schema: esquema },
            messages: mensajes,
          }),
        });
        const crudo = await res.text();
        let json: { usage?: unknown; choices?: Array<{ finish_reason?: string; message?: { content?: string; refusal?: string } }> } | null = null;
        try {
          json = JSON.parse(crudo);
        } catch {
          json = null;
        }
        uso.sumar(json?.usage as never);
        if (!res.ok) throw new Error(motivoErrorOpenAI(res.status, crudo));
        const choice = json?.choices?.[0];
        if (choice?.message?.refusal) throw new Error(`El modelo rechazó clasificar: ${choice.message.refusal}`);
        if (choice?.finish_reason === "length") throw new Error("La respuesta del modelo se cortó por el límite de tokens");
        return JSON.parse(choice?.message?.content ?? "null");
      },
    });
    console.log(`[${FUNCION}] ${disparador} · ${JSON.stringify(r)}`);
    return jsonResponse({ ok: true, ...r });
  } catch (e) {
    uso.marcarError();
    console.error(`[${FUNCION}] ${disparador} · error:`, (e as Error)?.message ?? e);
    return jsonResponse({ ok: false, error: (e as Error)?.message ?? String(e) }, 500);
  } finally {
    await registrarUso(uso, { disparador, duracionMs: Date.now() - t0, cliente: supabase });
  }
}));
