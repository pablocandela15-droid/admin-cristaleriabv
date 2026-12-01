// proyectos-chat: chat interno de facturas y proyectos (Proyectos › Chat). Lógica en ./logica.ts.
// Auth: verify_jwt + «Ver» en Proyectos o en Facturas. Secreto: OPENAI_API_KEY_CHAT (o OPENAI_API_KEY).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { exigirPermiso } from "../_shared/autorizacion.ts";
import { claveOpenAI } from "../_shared/clave-openai.ts";
import { configModeloFuncion } from "../_shared/modelo-funcion.ts";
import { registrarUso } from "../_shared/registrar-uso-ia.ts";
import { CORS, FUNCION, MODELO_POR_DEFECTO, manejarChat, type PaginaCatalogo } from "./logica.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { "x-audit-source": FUNCION } },
});

async function rpc<T>(nombre: string, args: Record<string, unknown>): Promise<T[]> {
  const { data, error } = await admin.rpc(nombre, args);
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

Deno.serve((req: Request) =>
  manejarChat(req, {
    clave: claveOpenAI("chat"),
    autorizar: (r) => exigirPermiso(r, ["proyectos", "facturas"], "view", { crearCliente: createClient, corsHeaders: CORS }),
    modelo: async () => {
      const e = await configModeloFuncion(FUNCION, MODELO_POR_DEFECTO, { cliente: admin });
      return { modelo: e.modelo, respaldo: e.respaldo };
    },
    buscarCatalogos: (texto) => rpc<PaginaCatalogo>("chat_buscar_catalogos", { p_texto: texto, p_n: 6 }),
    buscarReferencia: (referencia) => rpc<PaginaCatalogo>("chat_buscar_referencia", { p_ref: referencia, p_n: 6 }),
    buscarFacturas: (a) => rpc("chat_buscar_facturas", { p_texto: a.texto ?? null, p_proveedor: a.proveedor ?? null, p_desde: a.desde ?? null, p_hasta: a.hasta ?? null, p_n: 40 }),
    buscarProyectos: (texto) => rpc("chat_buscar_proyectos", { p_texto: texto ?? null, p_n: 15 }),
    registrar: (uso, opciones) => registrarUso(uso, { ...opciones, cliente: admin }),
  }),
);
