// catalogo-pdf: pasarela del PDF de un catálogo para las fotos del chat de Proyectos. Lógica en ./logica.ts.
// Auth: verify_jwt + «Ver» en Proyectos o en Facturas.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { exigirPermiso } from "../_shared/autorizacion.ts";
import { CORS, manejarPdf } from "./logica.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve((req: Request) =>
  manejarPdf(req, {
    autorizar: (r) => exigirPermiso(r, ["proyectos", "facturas"], "view", { crearCliente: createClient, corsHeaders: CORS }),
    urlCatalogo: async (id) => {
      const { data, error } = await admin.from("catalogos_paginas").select("url").eq("catalogo_id", id).not("url", "is", null).limit(1).maybeSingle();
      if (error) throw new Error(error.message);
      return (data?.url as string | undefined) ?? null;
    },
  }),
);
