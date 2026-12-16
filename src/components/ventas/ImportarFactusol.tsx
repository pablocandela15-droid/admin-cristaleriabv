import { useRef, useState } from "react";
import { FileUp, FolderOpen, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { importarEmpresaFactusol, importarLoteFactusol, leerSeriesFactusol, useRefrescarVentas } from "@/hooks/useVentas";
import { avisarActividadVentas } from "@/lib/candadoVentas";
import { enviarPorTandas } from "@/lib/importarPorTandas";
import {
  COLUMNAS_FACTUSOL, RESULTADO_VACIO, colasFactusol, convertirFactusol, documentosExcluidos, ejercicioDe, empresaPrincipal, ficherosDeEjercicio, sumarResultado,
  type DatosFactusol, type ResultadoImportacion,
} from "@/lib/ventas/factusol";
import { leerTablasMdb } from "@/lib/ventas/leerMdb";
import { nombreSeries } from "@/lib/ventas/quitarSeries";
import { NOMBRE_TIPO, TIPOS_DOCUMENTO } from "@/lib/ventas/tipos";
import { ALTO_TABLA_CON_CABECERA_FIJA, CABECERA_FIJA } from "@/components/ui/table";

// ---------------------------------------------------------------------------
// Traer los datos de Factusol. Se elige la carpeta entera de Factusol (o una copia: el panel coge de ella solo los
// ficheros de ejercicio, Datos\0012026.MDB, 0012025.MDB…) o esos ficheros sueltos. Se leen AQUÍ, en este navegador
// (ni la carpeta ni los .MDB se suben a ningún sitio) y al panel viajan los datos ya convertidos, por tandas que se
// ajustan solas a lo que tarde el servidor y se repiten si una se corta (src/lib/importarPorTandas.ts).
// Se puede repetir las veces que haga falta: no duplica nada, y lo creado o cambiado en el panel no se pisa.
// ---------------------------------------------------------------------------

interface Leido { fichero: string; datos: DatosFactusol }
/** Lo encontrado en la carpeta elegida: los ficheros de ejercicio de cada empresa y cuántos ficheros tenía en total. */
interface Carpeta { nombre: string; total: number; empresas: { codigo: string; ficheros: File[] }[]; elegida: string }

/** Ruta del fichero dentro de la carpeta elegida (con un fichero suelto, su nombre). */
const rutaDe = (f: File): string => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
type Fase = { tipo: "reposo" } | { tipo: "leyendo"; fichero: string } | { tipo: "enviando"; hecho: number; total: number; etiqueta: string; aviso?: string }
  | { tipo: "hecho"; resultado: ResultadoImportacion; excluidas: string[]; sinTraer: number };

export function ImportarFactusol({ puedeEditar }: { puedeEditar: boolean }) {
  const entrada = useRef<HTMLInputElement>(null);
  const entradaCarpeta = useRef<HTMLInputElement>(null);
  const [carpeta, setCarpeta] = useState<Carpeta | null>(null);
  const parar = useRef(false);
  const refrescar = useRefrescarVentas();
  const [leidos, setLeidos] = useState<Leido[]>([]);
  const [fallos, setFallos] = useState<string[]>([]);
  const [fase, setFase] = useState<Fase>({ tipo: "reposo" });
  const ocupado = fase.tipo === "leyendo" || fase.tipo === "enviando";

  /** Carpeta de Factusol entera: de todo lo que trae, solo se leen los ficheros de ejercicio de una empresa. */
  async function elegirCarpeta(lista: FileList | null) {
    const todos = Array.from(lista ?? []);
    if (entradaCarpeta.current) entradaCarpeta.current.value = "";
    if (!todos.length) return;
    const porEmpresa = ficherosDeEjercicio(todos.map(rutaDe));
    const elegida = empresaPrincipal(porEmpresa);
    const nombre = rutaDe(todos[0]).split("/")[0] || "la carpeta";
    if (!elegida) {
      setCarpeta(null);
      setFallos([`En «${nombre}» no hay ficheros de ejercicio de Factusol (los que se llaman como 0012026.MDB, dentro de la carpeta Datos). Elige la carpeta de Factusol o una copia suya.`]);
      return;
    }
    const empresas = [...porEmpresa.entries()].map(([codigo, fs]) => ({ codigo, ficheros: fs.map((f) => todos[f.indice]) }));
    setCarpeta({ nombre, total: todos.length, empresas, elegida });
    await leer(empresas.find((e) => e.codigo === elegida)!.ficheros, true);
  }

  async function cambiarEmpresa(codigo: string) {
    if (!carpeta) return;
    setCarpeta({ ...carpeta, elegida: codigo });
    await leer(carpeta.empresas.find((e) => e.codigo === codigo)?.ficheros ?? [], true);
  }

  /** Ficheros .MDB sueltos: se suman a los que ya hubiera. */
  async function elegir(lista: FileList | null) {
    const ficheros = Array.from(lista ?? []);
    if (entrada.current) entrada.current.value = "";
    if (ficheros.length) await leer(ficheros, false);
  }

  async function leer(ficheros: File[], deCero: boolean) {
    const nuevos: Leido[] = [];
    const errores: string[] = [];
    for (const f of ficheros) {
      setFase({ tipo: "leyendo", fichero: f.name });
      try {
        const tablas = await leerTablasMdb(await f.arrayBuffer(), COLUMNAS_FACTUSOL);
        if (!tablas.F_CLI && !tablas.F_FAC) throw new Error("no tiene las tablas de un ejercicio de Factusol (F_CLI, F_FAC…).");
        const ejercicio = ejercicioDe(tablas, f.name);
        if (!ejercicio) throw new Error("no se sabe de qué año es. Usa el fichero con su nombre original (por ejemplo 0012026.MDB).");
        nuevos.push({ fichero: f.name, datos: convertirFactusol(tablas, ejercicio) });
      } catch (e) {
        errores.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    // Un fichero por ejercicio (el último elegido manda), ordenados del más antiguo al más reciente.
    const porEjercicio = new Map<number, Leido>();
    for (const l of [...(deCero ? [] : leidos), ...nuevos]) porEjercicio.set(l.datos.ejercicio, l);
    setLeidos([...porEjercicio.values()].sort((a, b) => a.datos.ejercicio - b.datos.ejercicio));
    setFallos(errores);
    setFase({ tipo: "reposo" });
  }

  const quitarTodo = () => { setLeidos([]); setFallos([]); setCarpeta(null); setFase({ tipo: "reposo" }); };

  async function importar() {
    if (!leidos.length) return;
    let resultado = RESULTADO_VACIO;
    parar.current = false;
    try {
      setFase({ tipo: "enviando", hecho: 0, total: 1, etiqueta: "Datos de la empresa" });
      const empresa = leidos[leidos.length - 1].datos.empresa;
      if (empresa) await importarEmpresaFactusol(empresa);
      // Las series quitadas del panel (Ajustes › «Series de Factusol») no se vuelven a traer.
      const datos = leidos.map((l) => l.datos);
      const { excluidas } = await leerSeriesFactusol();
      await enviarPorTandas(colasFactusol(datos, excluidas), {
        enviar: importarLoteFactusol,
        alRecibir: (r) => { resultado = sumarResultado(resultado, r); },
        alAvanzar: (a) => { avisarActividadVentas(); setFase({ tipo: "enviando", ...a }); },
        parar: () => parar.current,
      });
      setFase({ tipo: "hecho", resultado, excluidas, sinTraer: documentosExcluidos(datos, excluidas) });
      toast.success("Importación de Factusol terminada.");
    } catch (e) {
      setFase({ tipo: "reposo" });
      toast.error((e as Error).message, { duration: 15000 });
    } finally {
      refrescar();
    }
  }

  const total = (f: (d: DatosFactusol) => number) => leidos.reduce((t, l) => t + f(l.datos), 0);

  return (
    <section className="space-y-3 rounded-md border p-3 sm:p-4">
      <div>
        <h3 className="font-medium">Importar de Factusol</h3>
        <p className="text-sm text-muted-foreground">
          Elige la carpeta de Factusol entera o una copia suya (por ejemplo <code>PABLO-FACTUSOL</code>): el panel busca dentro los ficheros de cada año
          (<code>Datos\0012026.MDB</code>, <code>0012025.MDB</code>…) y no hace caso del resto. También puedes elegir solo esos ficheros.
          Se leen en este ordenador, sin subir la carpeta a ningún sitio, y de ellos se traen clientes, artículos con su precio, formas de pago, presupuestos, albaranes, facturas y cobros.
          Factusol no se toca. Puedes repetir la importación para traer lo nuevo: no duplica nada.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Al elegir la carpeta, el navegador pregunta si quieres «subir» todos sus ficheros: di que sí. Solo es el permiso para leerla; al panel se envían los datos, no los ficheros.
          Elegir una carpeta funciona en un ordenador (Chrome, Edge o Firefox), no en el móvil.
        </p>
      </div>

      {puedeEditar ? (
        <div className="flex flex-wrap items-center gap-2">
          <input ref={entrada} type="file" accept=".mdb,.MDB,application/x-msaccess,application/vnd.ms-access" multiple className="sr-only" aria-label="Ficheros de Factusol (.MDB)"
            onChange={(e) => elegir(e.target.files)} />
          {/* `webkitdirectory` (elegir una carpeta) no está en los tipos de React: va como atributo suelto. */}
          <input ref={entradaCarpeta} type="file" multiple className="sr-only" aria-label="Carpeta de Factusol" tabIndex={-1}
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} onChange={(e) => elegirCarpeta(e.target.files)} />
          <Button variant={leidos.length ? "outline" : "default"} onClick={() => entradaCarpeta.current?.click()} disabled={ocupado}><FolderOpen />{carpeta ? "Elegir otra carpeta" : "Elegir la carpeta de Factusol"}</Button>
          <Button variant="outline" onClick={() => entrada.current?.click()} disabled={ocupado}><FileUp />{leidos.length ? "Añadir ficheros .MDB" : "Elegir ficheros .MDB"}</Button>
          {leidos.length > 0 && <Button onClick={importar} disabled={ocupado}><Upload />Importar {leidos.length === 1 ? `el ejercicio ${leidos[0].datos.ejercicio}` : `los ${leidos.length} ejercicios`}</Button>}
          {(leidos.length > 0 || carpeta) && !ocupado && <Button variant="ghost" onClick={quitarTodo}>Quitar todos</Button>}
          {fase.tipo === "enviando" && <Button variant="ghost" onClick={() => { parar.current = true; }}>Parar</Button>}
        </div>
      ) : <p className="text-sm text-muted-foreground">Para importar hace falta el permiso «Editar» en FactuGlass.</p>}

      {carpeta && fase.tipo !== "hecho" && (
        <div className="space-y-1 text-sm" role="status">
          <p>
            En «{carpeta.nombre}» hay {carpeta.total.toLocaleString("es-ES")} ficheros. Se usan {carpeta.empresas.find((e) => e.codigo === carpeta.elegida)?.ficheros.length ?? 0}:
            los de los ejercicios de la empresa {carpeta.elegida}. El resto no se lee.
          </p>
          {carpeta.empresas.length > 1 && (
            <label className="flex flex-wrap items-center gap-2 text-muted-foreground">
              En la carpeta hay datos de {carpeta.empresas.length} empresas. Traer la:
              <select className="h-11 rounded-md border bg-background px-2 text-base text-foreground sm:h-9 sm:text-sm" value={carpeta.elegida} disabled={ocupado} onChange={(e) => cambiarEmpresa(e.target.value)}>
                {carpeta.empresas.map((e) => <option key={e.codigo} value={e.codigo}>{e.codigo} ({e.ficheros.length === 1 ? "1 ejercicio" : `${e.ficheros.length} ejercicios`})</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {fase.tipo === "leyendo" && <p className="text-sm" role="status">Leyendo {fase.fichero}…</p>}
      {fase.tipo === "enviando" && (
        <div className="space-y-1" role="status">
          <div className="h-2 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${Math.round((fase.hecho / fase.total) * 100)}%` }} /></div>
          <p className="text-sm text-muted-foreground">{fase.etiqueta} · {Math.floor((fase.hecho / fase.total) * 100)} %. No cierres esta pestaña.</p>
          {fase.aviso && <p className="text-sm text-muted-foreground">{fase.aviso}</p>}
        </div>
      )}

      {fallos.length > 0 && (
        <ul className="space-y-1 text-sm text-destructive">{fallos.map((f) => <li key={f}>{f}</li>)}</ul>
      )}

      {leidos.length > 0 && fase.tipo !== "hecho" && (
        <div className={`overflow-auto ${ALTO_TABLA_CON_CABECERA_FIJA}`}>
          {/* En el móvil sin las columnas Fichero y Artículos y con los títulos cortos: cabe sin scroll horizontal. */}
          <table className="w-full text-sm">
            <thead className={`${CABECERA_FIJA} text-left text-xs text-muted-foreground`}>
              <tr>
                <th className="py-1 pr-2 font-medium sm:pr-3"><span className="sm:hidden">Año</span><span className="hidden sm:inline">Ejercicio</span></th>
                <th className="hidden py-1 pr-3 font-medium sm:table-cell">Fichero</th>
                <th className="py-1 pr-2 text-right font-medium sm:pr-3">Clientes</th><th className="hidden py-1 pr-3 text-right font-medium sm:table-cell">Artículos</th>
                {TIPOS_DOCUMENTO.map((t) => (
                  <th key={t} className="py-1 pr-2 text-right font-medium sm:pr-3">
                    <abbr className="no-underline sm:hidden" title={NOMBRE_TIPO[t].varios}>{NOMBRE_TIPO[t].varios.slice(0, 4)}.</abbr><span className="hidden sm:inline">{NOMBRE_TIPO[t].varios}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {leidos.map((l) => (
                <tr key={l.datos.ejercicio}>
                  <td className="py-1 pr-2 font-medium sm:pr-3">{l.datos.ejercicio}</td>
                  <td className="hidden py-1 pr-3 text-muted-foreground sm:table-cell">{l.fichero}</td>
                  <td className="py-1 pr-2 text-right tabular-nums sm:pr-3">{l.datos.clientes.length}</td>
                  <td className="hidden py-1 pr-3 text-right tabular-nums sm:table-cell">{l.datos.articulos.length}</td>
                  {TIPOS_DOCUMENTO.map((t) => <td key={t} className="py-1 pr-2 text-right tabular-nums sm:pr-3">{l.datos.documentos.filter((d) => d.tipo === t).length}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {leidos.length > 1 && (
            <p className="mt-1 text-xs text-muted-foreground">
              En total {total((d) => d.documentos.length)} documentos. Las fichas de clientes y artículos se repiten en cada ejercicio: se guarda la del más reciente.
            </p>
          )}
          {leidos.some((l) => l.datos.avisos.length > 0) && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              {leidos.flatMap((l) => l.datos.avisos.map((a) => <li key={`${l.datos.ejercicio}-${a}`}>{l.datos.ejercicio}: {a}</li>))}
            </ul>
          )}
        </div>
      )}

      {fase.tipo === "hecho" && (
        <div className="space-y-1 rounded-md bg-muted/50 p-3 text-sm" role="status">
          <p className="font-medium">Importación terminada.</p>
          <p>
            {fase.resultado.clientes} clientes, {fase.resultado.articulos} artículos, {fase.resultado.formas_pago} formas de pago, {fase.resultado.familias} familias,{" "}
            {fase.resultado.documentos} documentos con {fase.resultado.lineas} líneas y {fase.resultado.cobros} cobros.
          </p>
          {fase.resultado.omitidos > 0 && (
            <p className="text-destructive">
              {fase.resultado.omitidos} documentos no se han traído porque en el panel ya hay otro con su misma serie y número
              {fase.resultado.detalle_omitidos.length > 0 && <> (por ejemplo {fase.resultado.detalle_omitidos.slice(0, 5).map((o) => `${NOMBRE_TIPO[o.tipo].uno.toLowerCase()} ${o.serie}-${o.numero} de ${o.ejercicio}`).join(", ")})</>}.
              Para evitarlo, usa en el panel una serie distinta de las de Factusol (Ajustes › Series).
            </p>
          )}
          {fase.sinTraer > 0 && (
            <p className="text-muted-foreground">
              {fase.sinTraer.toLocaleString("es-ES")} {fase.sinTraer === 1 ? "documento no se ha traído porque es" : "documentos no se han traído porque son"} de {nombreSeries(fase.excluidas)},
              que {fase.excluidas.length === 1 ? "está quitada" : "están quitadas"} del panel (más abajo, en «Series de Factusol»).
            </p>
          )}
          <Button size="sm" variant="outline" onClick={quitarTodo}>Importar otra carpeta u otros ficheros</Button>
        </div>
      )}
    </section>
  );
}
