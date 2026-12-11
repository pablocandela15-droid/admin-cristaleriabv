import { ErrorDeEnvio } from "@/lib/importarPorTandas";

// ---------------------------------------------------------------------------
// Quitar del panel series importadas de Factusol (FactuGlass › Ajustes › «Series de Factusol»). El borrado lo hace la
// base por tandas (ventas_quitar_series_factusol); aquí está el bucle que las pide hasta terminar, con la misma
// paciencia que la importación (si una tanda se corta por tiempo o por la conexión, se repite más pequeña), y los
// textos de la ventana que lo confirma, con las cifras exactas de lo que se va a borrar.
// ---------------------------------------------------------------------------

export interface PrevistoQuitar { series: string[]; documentos: number; presupuestos: number; albaranes: number; facturas: number; lineas: number; cobros: number; bloqueados: number }
export interface TandaQuitar { borrados: number; quedan: number; bloqueados: number }

/** Con punto de millar siempre (también 4.437: aquí las cifras tienen que leerse sin dudar). */
export const miles = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const cuantos = (n: number, uno: string, varios: string): string => `${miles(n)} ${n === 1 ? uno : varios}`;
const lista = (partes: string[]): string => (partes.length <= 1 ? partes.join("") : `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`);

/** «la serie 1» o «las series 1 y 8». */
export function nombreSeries(series: string[]): string {
  return series.length === 1 ? `la serie ${series[0]}` : `las series ${lista(series)}`;
}

/** Título, explicación y botón de la ventana que confirma el borrado. */
export function textosDeQuitar(p: PrevistoQuitar): { titulo: string; descripcion: string; accion: string } {
  const tipos = [
    p.presupuestos > 0 ? cuantos(p.presupuestos, "presupuesto", "presupuestos") : "",
    p.albaranes > 0 ? cuantos(p.albaranes, "albarán", "albaranes") : "",
    p.facturas > 0 ? cuantos(p.facturas, "factura", "facturas") : "",
  ].filter(Boolean);
  const arrastre = [
    p.lineas > 0 ? cuantos(p.lineas, "línea", "líneas") : "",
    p.cobros > 0 ? cuantos(p.cobros, "cobro", "cobros") : "",
  ].filter(Boolean);
  const frases = [
    `Se ${p.documentos === 1 ? "va a borrar" : "van a borrar"} de FactuGlass ${cuantos(p.documentos, "documento importado", "documentos importados")} de Factusol`
      + `${tipos.length ? ` (${lista(tipos)})` : ""}${arrastre.length ? `, con sus ${lista(arrastre)}` : ""}.`,
    p.bloqueados > 0
      ? `${cuantos(p.bloqueados, "documento no se quita", "documentos no se quitan")} porque de ${p.bloqueados === 1 ? "él" : "ellos"} cuelga algo hecho en el panel (otro documento, una rectificativa, un proyecto o un asiento de ContaGlass).`
      : "",
    "No se tocan los clientes, los artículos, lo hecho en el panel ni ContaGlass.",
    `No se guarda copia y desde el panel no se puede deshacer: para recuperarlos habría que volver a admitir ${nombreSeries(p.series)} e importar otra vez de Factusol.`,
    `Desde ahora la importación de Factusol deja de traer ${nombreSeries(p.series)}.`,
  ].filter(Boolean);
  return { titulo: `Quitar ${nombreSeries(p.series)} de FactuGlass`, descripcion: frases.join(" "), accion: `Borrar ${cuantos(p.documentos, "documento", "documentos")}` };
}

export interface OpcionesQuitar {
  /** Pide a la base que borre una tanda. */
  tanda: (series: string[], limite: number) => Promise<TandaQuitar>;
  alAvanzar?: (a: { hecho: number; total: number }) => void;
  /** Documentos por tanda al empezar. */
  inicial?: number;
  intentos?: number;
  esperar?: (ms: number) => Promise<void>;
}

/** Pide tandas hasta que no queda nada por borrar. Devuelve cuántos se han borrado y cuántos no se pueden quitar. */
export async function quitarSeriesPorTandas(series: string[], o: OpcionesQuitar): Promise<{ borrados: number; bloqueados: number }> {
  const esperar = o.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const intentos = o.intentos ?? 4;
  let limite = o.inicial ?? 300;
  let borrados = 0;
  let fallos = 0;
  for (;;) {
    let r: TandaQuitar;
    try {
      r = await o.tanda(series, limite);
    } catch (e) {
      if (!(e instanceof ErrorDeEnvio) || !e.reintentable || fallos >= intentos) throw e;
      fallos += 1;
      limite = Math.max(25, Math.floor(limite / 2));
      await esperar(1500 * fallos);
      continue;
    }
    fallos = 0;
    borrados += r.borrados;
    o.alAvanzar?.({ hecho: borrados, total: borrados + r.quedan });
    if (r.quedan <= 0) return { borrados, bloqueados: r.bloqueados };
    if (r.borrados <= 0) throw new Error(`Quedan ${miles(r.quedan)} documentos y el servidor no ha borrado ninguno más. Prueba otra vez dentro de un momento.`);
  }
}
