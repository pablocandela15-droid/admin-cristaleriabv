// proyectos-chat: chat interno de facturas y proyectos (Proyectos › Chat). Lógica en ./logica.ts.
// Auth: verify_jwt + «Ver» en Proyectos o en Facturas. Las facturas solo las consulta el super admin (09/12/2026):
// a los demás no se les ofrecen las herramientas de facturas (conFacturas: false).
// Secretos: ANTHROPIC_API_KEY (el chat y la lectura de fotos van con Claude; sin ella, con OpenAI como antes) y
// OPENAI_API_KEY_CHAT u OPENAI_API_KEY (el dictado por voz sigue en OpenAI: Claude no pasa voz a texto).
// Opcionales: CHAT_DICTADO_MODELO (modelo del dictado por voz) y OCR_MODELO (el de leer fotos, como en Facturas).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { exigirPermiso } from "../_shared/autorizacion.ts";
import { claveIA, configModeloIA } from "../_shared/ia/modelos.ts";
import { crearFetchIA } from "../_shared/ia/proveedor.ts";
import { esNombreDeModelo } from "../_shared/modelo-funcion.ts";
import { registrarUso } from "../_shared/registrar-uso-ia.ts";
import { CORS, FUNCION, MODELO_DICTADO, MODELO_LECTURA, MODELO_POR_DEFECTO, RESPALDO_DICTADO, manejarChat, type PaginaCatalogo } from "./logica.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { "x-audit-source": FUNCION } },
});

/** `fetch` que manda a Claude los modelos claude-… y a OpenAI el resto (dictado incluido). Ver _shared/ia. */
const fetchIA = crearFetchIA({ funcion: FUNCION });

async function rpc<T>(nombre: string, args: Record<string, unknown>): Promise<T[]> {
  const { data, error } = await admin.rpc(nombre, args);
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

Deno.serve((req: Request) =>
  manejarChat(req, {
    clave: claveIA("chat"),
    fetch: fetchIA,
    autorizar: async (r) => {
      const auth = await exigirPermiso(r, ["proyectos", "facturas"], "view", { crearCliente: createClient, corsHeaders: CORS });
      if (!auth.ok) return auth;
      // Si no se puede comprobar, sin facturas (nunca se abren a ciegas).
      const { data, error } = await admin.rpc("is_super_admin", { _user_id: auth.userId });
      return { ok: true as const, userId: auth.userId, conFacturas: !error && data === true };
    },
    modelo: async () => {
      const e = await configModeloIA(FUNCION, MODELO_POR_DEFECTO, { cliente: admin, proceso: "chat" });
      return { modelo: e.modelo, respaldo: e.respaldo };
    },
    buscarCatalogos: (texto) => rpc<PaginaCatalogo>("chat_buscar_catalogos", { p_texto: texto, p_n: 6 }),
    buscarReferencia: (referencia) => rpc<PaginaCatalogo>("chat_buscar_referencia", { p_ref: referencia, p_n: 6 }),
    buscarLineas: (a) =>
      rpc("chat_buscar_lineas", {
        p_texto: a.texto ?? null, p_patron: a.patron ?? null, p_proveedor: a.proveedor ?? null, p_desde: a.desde ?? null,
        p_hasta: a.hasta ?? null, p_precio_min: a.precioMin ?? null, p_precio_max: a.precioMax ?? null,
        p_orden: a.orden ?? "relevancia", p_n: a.limite ?? 40,
      }),
    buscarDocumentos: (a) =>
      rpc("chat_buscar_documentos", {
        p_proveedor: a.proveedor ?? null, p_desde: a.desde ?? null, p_hasta: a.hasta ?? null, p_numero: a.numero ?? null,
        p_importe_min: a.importeMin ?? null, p_importe_max: a.importeMax ?? null, p_producto: a.producto ?? null,
        p_estado: a.estado ?? null, p_orden: a.orden ?? "reciente", p_n: a.limite ?? 30,
      }),
    resumenFacturas: (a) =>
      rpc("chat_resumen_facturas", {
        p_agrupar: a.agrupar ?? "ninguno", p_proveedor: a.proveedor ?? null, p_producto: a.producto ?? null,
        p_patron: a.patron ?? null, p_desde: a.desde ?? null, p_hasta: a.hasta ?? null, p_n: 24,
      }),
    buscarProveedores: (texto) => rpc("chat_buscar_proveedores", { p_texto: texto ?? null, p_n: 10 }),
    buscarProyectos: (texto) => rpc("chat_buscar_proyectos", { p_texto: texto ?? null, p_n: 15 }),
    registrar: (uso, opciones) => registrarUso(uso, { ...opciones, cliente: admin }),
    modeloDictado: () => {
      const pedido = (Deno.env.get("CHAT_DICTADO_MODELO") ?? "").trim();
      return { modelo: esNombreDeModelo(pedido) ? pedido : MODELO_DICTADO, respaldo: RESPALDO_DICTADO };
    },
    // Las fotos y páginas escaneadas las lee el mismo modelo que lee las facturas (Super Admin › Servicios › Modelos,
    // «procesar-factura»; si no, el secreto OCR_MODELO; si no, el de por defecto).
    modeloLectura: async () => {
      const secreto = (Deno.env.get("OCR_MODELO") ?? "").trim();
      const e = await configModeloIA("procesar-factura", esNombreDeModelo(secreto) ? secreto : MODELO_LECTURA, { cliente: admin, proceso: "chat" });
      return { modelo: e.modelo, respaldo: e.respaldo };
    },
    // Proveedores con más facturas: nombres propios que el dictado acierta mejor si los conoce.
    vocabulario: async () => (await rpc<{ proveedor: string | null }>("chat_buscar_proveedores", { p_texto: null, p_n: 30 })).map((p) => p.proveedor ?? "").filter(Boolean),
  }),
);
