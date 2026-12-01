// ============================================================================
//  visitas-programador · tarea de cada hora (pg_cron, sin JWT: x-ocr-secret)
// ----------------------------------------------------------------------------
//   1. Sube a Google Calendar las visitas pendientes o con error (5 intentos).
//   2. Caduca las propuestas sin respuesta y cierra las que ya no se aplicarán.
//   3. Desde las 9:00 de España, con el optimizador encendido: optimiza las
//      franjas del día que está a `dias_optimizacion` días (una vez cada una;
//      si un día no corrió, también las de los dos días anteriores).
// ============================================================================
import { partesMadrid } from "../_shared/visitas/horario.ts";
import { fechasAOptimizar, leerConfig, optimizarFecha, sincronizarPendientes, type Contexto } from "../_shared/visitas/servicio.ts";

export const HORA_OPTIMIZAR = 9 * 60;

export async function ejecutarProgramador(ctx: Contexto): Promise<Record<string, unknown>> {
  const salida: Record<string, unknown> = {};
  try {
    salida.google = await sincronizarPendientes(ctx);
  } catch (e) {
    salida.google = { error: (e as Error).message };
  }
  const { data: cierre, error } = await ctx.db.rpc("visitas_cerrar_propuestas");
  salida.propuestas = error ? { error: error.message } : cierre;

  const cfg = await leerConfig(ctx);
  const ahora = partesMadrid(ctx.ahora ? ctx.ahora() : new Date());
  if (cfg.optimizar_activo && ahora.minutos >= HORA_OPTIMIZAR) {
    const optim: Record<string, unknown> = {};
    for (const fecha of fechasAOptimizar(cfg, ahora.fecha)) {
      const r = await optimizarFecha(ctx, cfg, fecha);
      if (r.length) optim[fecha] = r.map((x) => ({ franja: x.franja.inicio, resultado: x.resultado, propuestas: x.propuestas ?? 0, enviadas: x.enviadas ?? 0 }));
    }
    salida.optimizacion = optim;
  }
  return salida;
}
