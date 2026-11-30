// visitas-panel: acciones del panel en Visitas técnicas que necesitan el service role (Google Calendar, optimizar
// rutas, propuestas por WhatsApp, conectar Google). JWT + sección «visitas». La lógica está en ./logica.ts.
import { exigirPermiso } from "../_shared/autorizacion.ts";
import { contextoDeno, createClient } from "../_shared/visitas/contexto.ts";
import { CORS, manejarVisitasPanel } from "./logica.ts";

Deno.serve((req: Request) =>
  manejarVisitasPanel(req, {
    ctx: contextoDeno("visitas-panel"),
    autorizar: (r, modo) => exigirPermiso(r, "visitas", modo, { crearCliente: createClient, corsHeaders: CORS }),
    redirectUri: `${(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "")}/functions/v1/visitas-google-oauth`,
  })
);
