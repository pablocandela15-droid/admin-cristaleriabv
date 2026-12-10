// ============================================================================
//  Ventas: leer un .MDB de Factusol (Access/Jet) en el navegador
// ----------------------------------------------------------------------------
//  El fichero NO se sube a ningún sitio: se abre aquí, en el ordenador de quien
//  importa, con `mdb-reader`, y al panel solo viajan los datos ya convertidos
//  (ventas_importar_factusol). La librería se carga bajo demanda: solo la baja
//  quien entra en Ventas › Ajustes › Importar de Factusol.
// ============================================================================
import type { Fila, TablasFactusol } from "./factusol";

/**
 * Lee de un .MDB las tablas pedidas (con las columnas pedidas; las que no existan se ignoran).
 * Una tabla que no esté en el fichero no sale en el resultado.
 */
export async function leerTablasMdb(datos: ArrayBuffer, columnas: Record<string, string[]>): Promise<TablasFactusol> {
  // mdb-reader usa el Buffer de Node: en el navegador se lo da el paquete `buffer` («buffer/» = el paquete, no el de Node).
  const global = globalThis as { Buffer?: unknown };
  if (!global.Buffer) global.Buffer = (await import("buffer/")).Buffer;
  const B = global.Buffer as { from(d: ArrayBuffer): never };
  const { default: MDBReader } = await import("mdb-reader");
  let lector: InstanceType<typeof MDBReader>;
  try {
    lector = new MDBReader(B.from(datos));
  } catch (e) {
    throw new Error(`No se ha podido abrir el fichero: no parece una base de datos de Access (.MDB). ${e instanceof Error ? e.message : ""}`.trim());
  }
  const existentes = new Set(lector.getTableNames());
  const tablas: TablasFactusol = {};
  for (const [nombre, pedidas] of Object.entries(columnas)) {
    if (!existentes.has(nombre)) continue;
    const tabla = lector.getTable(nombre);
    const reales = new Set(tabla.getColumnNames());
    const cols = pedidas.filter((c) => reales.has(c));
    tablas[nombre] = cols.length ? (tabla.getData({ columns: cols }) as Fila[]) : [];
  }
  return tablas;
}
