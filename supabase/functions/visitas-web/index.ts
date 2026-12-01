// visitas-web: reservas de visitas técnicas desde la web y respuesta del cliente a un cambio de hora (pública,
// verify_jwt = false). La lógica está en ./logica.ts y ../_shared/visitas/. Ver docs/VISITAS.md.
import { ipCliente } from "../_shared/ip-cliente.ts";
import { contextoDeno } from "../_shared/visitas/contexto.ts";
import { manejarVisitasWeb } from "./logica.ts";

Deno.serve((req: Request) => {
  const ctx = contextoDeno("visitas-web");
  return manejarVisitasWeb(req, {
    ctx,
    ip: ipCliente,
    async limite(ipHash, accion, max) {
      const { data, error } = await ctx.db.rpc("visitas_pasar_limite", { p_ip_hash: ipHash, p_accion: accion, p_max: max });
      if (error) throw new Error(error.message);
      return data === true;
    },
  });
});
