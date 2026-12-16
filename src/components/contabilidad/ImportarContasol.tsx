import { useRef, useState } from "react";
import { FileUp, FolderOpen, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { importarLoteContasol, useRefrescarConta } from "@/hooks/useContabilidad";
import { avisarActividadVentas } from "@/lib/candadoVentas";
import { enviarPorTandas } from "@/lib/importarPorTandas";
import {
  COLUMNAS_CONTASOL, RESULTADO_CONTASOL_VACIO, ampliarDigitosContasol, colasContasol, convertirContasol, ejercicioContasol, esEmpresaContaGlass, ficheroContasol, ficherosContasol, ficherosEmpresaContaGlass, NOMBRE_EMPRESA_CONTASOL, sumarResultadoContasol,
  type DatosContasol, type ResultadoContasol,
} from "@/lib/contabilidad/contasol";
import { leerTablasMdb } from "@/lib/ventas/leerMdb";
import { ALTO_TABLA_CON_CABECERA_FIJA, CABECERA_FIJA } from "@/components/ui/table";

// ---------------------------------------------------------------------------
// Traer la contabilidad de ContaSOL. Se elige la carpeta de ContaSOL entera (o una copia: el panel coge de ella solo
// los ficheros de ejercicio, Datos\0022021.MDB, 50_2021.MDB…) o esos ficheros sueltos. Se leen AQUÍ, en este navegador
// (ni la carpeta ni los .MDB se suben a ningún sitio) y al panel viajan los datos ya convertidos, por tandas que se
// ajustan solas a lo que tarde el servidor y se repiten si una se corta (src/lib/importarPorTandas.ts).
// Se puede repetir: lo que ya llegó de ContaSOL se actualiza y lo hecho en el panel no se pisa.
// Solo se trae la empresa 50 («50-CBV», la de Cristalería BV), con todos sus ejercicios; las demás no se leen.
// ---------------------------------------------------------------------------

interface Leido { fichero: string; datos: DatosContasol }
interface Carpeta { nombre: string; total: number; ficheros: number; otras: string[] }
type Fase = { tipo: "reposo" } | { tipo: "leyendo"; fichero: string } | { tipo: "enviando"; hecho: number; total: number; etiqueta: string; aviso?: string }
  | { tipo: "hecho"; resultado: ResultadoContasol };

const rutaDe = (f: File): string => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
const miles = (n: number) => n.toLocaleString("es-ES");

export function ImportarContasol({ puedeEditar }: { puedeEditar: boolean }) {
  const entrada = useRef<HTMLInputElement>(null);
  const entradaCarpeta = useRef<HTMLInputElement>(null);
  const parar = useRef(false);
  const refrescar = useRefrescarConta();
  const [carpeta, setCarpeta] = useState<Carpeta | null>(null);
  const [leidos, setLeidos] = useState<Leido[]>([]);
  const [fallos, setFallos] = useState<string[]>([]);
  const [fase, setFase] = useState<Fase>({ tipo: "reposo" });
  const ocupado = fase.tipo === "leyendo" || fase.tipo === "enviando";

  /** Carpeta de ContaSOL entera: de todo lo que trae, solo se leen los ficheros de ejercicio de la empresa 50. */
  async function elegirCarpeta(lista: FileList | null) {
    const todos = Array.from(lista ?? []);
    if (entradaCarpeta.current) entradaCarpeta.current.value = "";
    if (!todos.length) return;
    const porEmpresa = ficherosContasol(todos.map(rutaDe));
    const ficheros = ficherosEmpresaContaGlass(porEmpresa);
    const otras = [...porEmpresa.keys()].filter((c) => !esEmpresaContaGlass(c));
    const nombre = rutaDe(todos[0]).split("/")[0] || "la carpeta";
    if (!ficheros.length) {
      setCarpeta(null);
      setLeidos([]);
      setFallos([porEmpresa.size
        ? `En «${nombre}» no está la empresa ${NOMBRE_EMPRESA_CONTASOL} (sus ficheros se llaman 50_2021.MDB, 50_2022.MDB…). Solo hay ${otras.length === 1 ? "la empresa" : "las empresas"} ${otras.join(", ")}, que ContaGlass no trae.`
        : `En «${nombre}» no hay ficheros de ejercicio de ContaSOL (los que se llaman como 50_2021.MDB, dentro de la carpeta Datos). Elige la carpeta de ContaSOL o una copia suya.`]);
      return;
    }
    setCarpeta({ nombre, total: todos.length, ficheros: ficheros.length, otras });
    await leer(ficheros.map((f) => todos[f.indice]), true);
  }

  async function elegir(lista: FileList | null) {
    const ficheros = Array.from(lista ?? []);
    if (entrada.current) entrada.current.value = "";
    if (ficheros.length) await leer(ficheros, false);
  }

  async function leer(ficheros: File[], deCero: boolean) {
    const nuevos: Leido[] = [];
    const errores: string[] = [];
    for (const f of ficheros) {
      const empresa = ficheroContasol(f.name)?.empresa;
      if (empresa && !esEmpresaContaGlass(empresa)) {
        errores.push(`${f.name}: es de la empresa ${empresa}. ContaGlass solo trae la ${NOMBRE_EMPRESA_CONTASOL} (ficheros 50_AAAA.MDB).`);
        continue;
      }
      setFase({ tipo: "leyendo", fichero: f.name });
      try {
        const tablas = await leerTablasMdb(await f.arrayBuffer(), COLUMNAS_CONTASOL);
        if (!tablas.F_APU || !tablas.F_MAE) throw new Error("no tiene las tablas de un ejercicio de ContaSOL (F_MAE, F_APU…). Si es de Factusol, se importa desde FactuGlass.");
        const ejercicio = ejercicioContasol(tablas, f.name);
        if (!ejercicio) throw new Error("no se sabe de qué año es. Usa el fichero con su nombre original (por ejemplo 0022021.MDB).");
        nuevos.push({ fichero: f.name, datos: convertirContasol(tablas, ejercicio) });
      } catch (e) {
        errores.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    // Un fichero por ejercicio (el último elegido manda), del más antiguo al más reciente.
    const porEjercicio = new Map<number, Leido>();
    for (const l of [...(deCero ? [] : leidos), ...nuevos]) porEjercicio.set(l.datos.ejercicio, l);
    setLeidos([...porEjercicio.values()].sort((a, b) => a.datos.ejercicio - b.datos.ejercicio));
    setFallos(errores);
    setFase({ tipo: "reposo" });
  }

  const quitarTodo = () => { setLeidos([]); setFallos([]); setCarpeta(null); setFase({ tipo: "reposo" }); };
  const digitosDistintos = new Set(leidos.map((l) => l.datos.digitos)).size > 1;
  // Con ejercicios de distinto número de dígitos mandan los más largos: una cuenta corta se completa con ceros, una larga no se puede acortar.
  const digitosComunes = Math.max(0, ...leidos.map((l) => l.datos.digitos));

  async function importar() {
    if (!leidos.length) return;
    // Todos los ejercicios con los mismos dígitos.
    const digitos = digitosComunes;
    const colas = leidos.flatMap((l) => colasContasol(ampliarDigitosContasol(l.datos, digitos)));
    let resultado = RESULTADO_CONTASOL_VACIO;
    parar.current = false;
    try {
      await enviarPorTandas(colas, {
        enviar: importarLoteContasol,
        alRecibir: (r) => { resultado = sumarResultadoContasol(resultado, r); },
        alAvanzar: (a) => { avisarActividadVentas(); setFase({ tipo: "enviando", ...a }); },
        parar: () => parar.current,
      });
      setFase({ tipo: "hecho", resultado });
      toast.success("Importación de ContaSOL terminada.");
    } catch (e) {
      setFase({ tipo: "reposo" });
      toast.error((e as Error).message, { duration: 15000 });
    } finally {
      refrescar();
    }
  }

  return (
    <section className="space-y-3 rounded-md border p-3 sm:p-4">
      <div>
        <h3 className="font-medium">Importar de ContaSOL</h3>
        <p className="text-sm text-muted-foreground">
          Elige la carpeta de ContaSOL entera o una copia suya (por ejemplo <code>PABLO-CONTASOL</code>): el panel busca dentro los ficheros de cada año
          de la empresa {NOMBRE_EMPRESA_CONTASOL} (<code>Datos\50_2021.MDB</code>, <code>50_2022.MDB</code>…), todos los ejercicios, y no hace caso del resto ni de las demás empresas. También puedes elegir solo esos ficheros.
          Se leen en este ordenador, sin subir la carpeta a ningún sitio, y de ellos se traen el plan de cuentas con los datos de clientes y proveedores, los asientos y los libros de IVA.
          ContaSOL no se toca. Puedes repetir la importación para traer lo nuevo: no duplica nada.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Al elegir la carpeta, el navegador pregunta si quieres «subir» todos sus ficheros: di que sí. Solo es el permiso para leerla; al panel se envían los datos, no los ficheros.
          Elegir una carpeta funciona en un ordenador (Chrome, Edge o Firefox), no en el móvil. Trae solo la empresa {NOMBRE_EMPRESA_CONTASOL}: es la contabilidad que lleva ContaGlass.
        </p>
      </div>

      {puedeEditar ? (
        <div className="flex flex-wrap items-center gap-2">
          <input ref={entrada} type="file" accept=".mdb,.MDB,application/x-msaccess,application/vnd.ms-access" multiple className="sr-only" aria-label="Ficheros de ContaSOL (.MDB)"
            onChange={(e) => elegir(e.target.files)} />
          {/* `webkitdirectory` (elegir una carpeta) no está en los tipos de React: va como atributo suelto. */}
          <input ref={entradaCarpeta} type="file" multiple className="sr-only" aria-label="Carpeta de ContaSOL" tabIndex={-1}
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} onChange={(e) => elegirCarpeta(e.target.files)} />
          <Button variant={leidos.length ? "outline" : "default"} onClick={() => entradaCarpeta.current?.click()} disabled={ocupado}><FolderOpen />{carpeta ? "Elegir otra carpeta" : "Elegir la carpeta de ContaSOL"}</Button>
          <Button variant="outline" onClick={() => entrada.current?.click()} disabled={ocupado}><FileUp />{leidos.length ? "Añadir ficheros .MDB" : "Elegir ficheros .MDB"}</Button>
          {leidos.length > 0 && <Button onClick={importar} disabled={ocupado}><Upload />Importar {leidos.length === 1 ? `el ejercicio ${leidos[0].datos.ejercicio}` : `los ${leidos.length} ejercicios`}</Button>}
          {(leidos.length > 0 || carpeta) && !ocupado && <Button variant="ghost" onClick={quitarTodo}>Quitar todos</Button>}
          {fase.tipo === "enviando" && <Button variant="ghost" onClick={() => { parar.current = true; }}>Parar</Button>}
        </div>
      ) : <p className="text-sm text-muted-foreground">Para importar hace falta el permiso «Editar» en ContaGlass.</p>}

      {carpeta && fase.tipo !== "hecho" && (
        <div className="space-y-1 text-sm" role="status">
          <p>
            En «{carpeta.nombre}» hay {miles(carpeta.total)} ficheros. Se usan {carpeta.ficheros}: {carpeta.ficheros === 1 ? "el ejercicio" : "los ejercicios"} de la empresa {NOMBRE_EMPRESA_CONTASOL}. El resto no se lee.
          </p>
          {carpeta.otras.length > 0 && (
            <p className="text-muted-foreground">
              {carpeta.otras.length === 1 ? "La empresa" : "Las empresas"} {carpeta.otras.join(", ")} de la carpeta no se {carpeta.otras.length === 1 ? "trae" : "traen"}.
            </p>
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

      {fallos.length > 0 && <ul className="space-y-1 text-sm text-destructive">{fallos.map((f) => <li key={f}>{f}</li>)}</ul>}

      {leidos.length > 0 && fase.tipo !== "hecho" && (
        <div className={`overflow-auto ${ALTO_TABLA_CON_CABECERA_FIJA}`}>
          <table className="w-full text-sm">
            <thead className={`${CABECERA_FIJA} text-left text-xs text-muted-foreground`}>
              <tr>
                <th className="py-1 pr-2 font-medium sm:pr-3"><span className="sm:hidden">Año</span><span className="hidden sm:inline">Ejercicio</span></th>
                <th className="hidden py-1 pr-3 font-medium sm:table-cell">Fichero</th>
                <th className="py-1 pr-2 text-right font-medium sm:pr-3">Cuentas</th>
                <th className="py-1 pr-2 text-right font-medium sm:pr-3">Asientos</th>
                <th className="hidden py-1 pr-3 text-right font-medium sm:table-cell">Apuntes</th>
                <th className="py-1 pr-2 text-right font-medium sm:pr-3"><span className="sm:hidden">IVA</span><span className="hidden sm:inline">Registros de IVA</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {leidos.map((l) => (
                <tr key={l.datos.ejercicio}>
                  <td className="py-1 pr-2 font-medium sm:pr-3">{l.datos.ejercicio}</td>
                  <td className="hidden py-1 pr-3 text-muted-foreground sm:table-cell">{l.fichero}</td>
                  <td className="py-1 pr-2 text-right tabular-nums sm:pr-3">{miles(l.datos.cuentas.length)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums sm:pr-3">{miles(l.datos.asientos.length)}</td>
                  <td className="hidden py-1 pr-3 text-right tabular-nums sm:table-cell">{miles(l.datos.asientos.reduce((t, a) => t + a.apuntes.length, 0))}</td>
                  <td className="py-1 pr-2 text-right tabular-nums sm:pr-3">{miles(l.datos.iva.length)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-muted-foreground">
            Cuentas de {digitosComunes} dígitos.
            {digitosDistintos && " Los ejercicios elegidos no usan todos los mismos dígitos: se usan los más largos y, en los ejercicios con menos, las cuentas se alargan con ceros detrás de las tres primeras cifras (4300012 pasa a 43000012)."}
            {" "}Las cuentas se repiten en cada ejercicio: se guarda una sola vez cada una.
          </p>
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
          <p>{miles(fase.resultado.cuentas)} cuentas, {miles(fase.resultado.asientos)} asientos con {miles(fase.resultado.apuntes)} apuntes y {miles(fase.resultado.iva)} registros de IVA.</p>
          {fase.resultado.omitidos.length > 0 && (
            <div className="text-destructive">
              <p>{fase.resultado.omitidos.length === 1 ? "1 dato no se ha podido traer:" : `${fase.resultado.omitidos.length} datos no se han podido traer:`}</p>
              <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5">
                {fase.resultado.omitidos.slice(0, 50).map((o, i) => <li key={i}>{o.tipo} {o.documento}: {o.motivo.replace(/^[a-z_]+: /, "")}</li>)}
              </ul>
            </div>
          )}
          <Button size="sm" variant="outline" onClick={quitarTodo}>Importar otra carpeta u otros ficheros</Button>
        </div>
      )}
    </section>
  );
}
