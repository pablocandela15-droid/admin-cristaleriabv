import { Fragment, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Formato de las respuestas del chat (el Markdown que suele usar la IA): párrafos, títulos (#), listas con «-», «*»
 * o «1.» (con un nivel de sublista), tablas con «|», citas («>»), bloques de código, líneas de separación,
 * **negrita**, *cursiva*, `código` y enlaces. Se monta con elementos de React, sin HTML, así que el texto nunca se
 * interpreta como código.
 */
export function TextoFormateado({ texto, debajo, className }: {
  texto: string;
  /** Qué poner debajo de un punto, párrafo o tabla que lleva referencias [c1], [c2]… (enlaces y fotos del catálogo). */
  debajo?: (refs: string[]) => ReactNode;
  className?: string;
}) {
  return <div className={cn("space-y-2.5 [overflow-wrap:anywhere]", className)}>{bloques(texto, debajo)}</div>;
}

const REF = /\s*\[(c\d{1,3})\]/g;

/** Quita las referencias [cN] de un texto y las devuelve aparte. */
function sacarRefs(texto: string): { limpio: string; refs: string[] } {
  const refs: string[] = [];
  const limpio = texto.replace(REF, (_, r: string) => {
    if (!refs.includes(r)) refs.push(r);
    return "";
  });
  return { limpio, refs };
}

type Item = { texto: string; hijos: string[]; sub: Lista | null };
type Lista = { ordenada: boolean; sangria: number; items: Item[] };
type Alineacion = "izquierda" | "centro" | "derecha" | null;

const VINETA = /^(\s*)[-*•+]\s+(.*)$/;
const NUMERO = /^(\s*)\d{1,3}[.)]\s+(.*)$/;
const SEPARADOR_TABLA = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const LINEA = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;

/** Celdas de una fila de tabla: sin las barras de los extremos; «\|» es una barra dentro de la celda. */
function celdasDeFila(linea: string): string[] {
  let t = linea.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
}

const esSeparadorTabla = (linea: string | undefined) => !!linea && linea.includes("-") && linea.includes("|") && SEPARADOR_TABLA.test(linea);
const esFilaConBarras = (linea: string | undefined) => !!linea && /^\s*\|.*\|\s*$/.test(linea) && celdasDeFila(linea).length >= 2;

function alineaciones(separador: string): Alineacion[] {
  return celdasDeFila(separador).map((c) => {
    const izq = c.startsWith(":");
    const der = c.endsWith(":");
    return izq && der ? "centro" : der ? "derecha" : izq ? "izquierda" : null;
  });
}

/** Texto de una celda sin marcas de formato ni referencias (para copiarla y para saber si es un número). */
const celdaPlana = (celda: string) => celda.replace(REF, "").replace(/\*\*|__|`|~~/g, "").replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1").trim();

const ES_NUMERO = /^[-+−–]?\s*[\d.,\s]*\d\s*(?:[€$%]|(?:€\s*)?\/?\s*[a-zA-Zµ²³º.]{1,5})?$/;
const ES_TOTAL = /^(total(es)?|suma|subtotal|acumulado)\b/i;

/** Una columna va a la derecha si casi todas sus celdas con dato son números (importes, cantidades, porcentajes). */
function columnasNumericas(filas: string[][], columnas: number): boolean[] {
  return Array.from({ length: columnas }, (_, c) => {
    const conDato = filas.map((f) => celdaPlana(f[c] ?? "")).filter((v) => v && v !== "—" && v !== "-");
    if (!conDato.length) return false;
    return conDato.filter((v) => ES_NUMERO.test(v)).length / conDato.length >= 0.7;
  });
}

function bloques(texto: string, debajo?: (refs: string[]) => ReactNode): ReactNode[] {
  const pie = (refs: string[]) => (debajo && refs.length ? debajo(refs) : null);
  const lineas = texto.replace(/\r\n?/g, "\n").split("\n");
  const salida: ReactNode[] = [];
  let parrafo: string[] = [];
  let lista: Lista | null = null;

  const cerrarParrafo = () => {
    if (parrafo.length) {
      const partes = parrafo.map(sacarRefs);
      const refs = [...new Set(partes.flatMap((x) => x.refs))];
      salida.push(
        <div key={salida.length}>
          <p>{conSaltos(partes.map((x) => x.limpio))}</p>
          {pie(refs)}
        </div>,
      );
    }
    parrafo = [];
  };
  const pintarLista = (l: Lista, clave: number | string, anidada = false): ReactNode => {
    const Tag = l.ordenada ? "ol" : "ul";
    return (
      <Tag key={clave} className={cn(l.ordenada ? "list-decimal" : "list-disc", "space-y-1.5 pl-5 marker:text-muted-foreground", anidada && "mt-1.5")}>
        {l.items.map((it, i) => {
          const cab = sacarRefs(it.texto);
          const hijos = it.hijos.map(sacarRefs);
          const refs = [...new Set([...cab.refs, ...hijos.flatMap((x) => x.refs)])];
          return (
            <li key={i}>
              {enLinea(cab.limpio)}
              {hijos.length > 0 && <div className="text-muted-foreground">{conSaltos(hijos.map((x) => x.limpio))}</div>}
              {pie(refs)}
              {it.sub && pintarLista(it.sub, "sub", true)}
            </li>
          );
        })}
      </Tag>
    );
  };
  const cerrarLista = () => {
    if (!lista) return;
    salida.push(pintarLista(lista, salida.length));
    lista = null;
  };
  const cerrarTodo = () => {
    cerrarParrafo();
    cerrarLista();
  };
  const ponerTabla = (cabecera: string[], alin: Alineacion[], filas: string[][]) => {
    const todas = [cabecera, ...filas];
    const refs = [...new Set(todas.flatMap((f) => f.flatMap((c) => sacarRefs(c).refs)))];
    salida.push(
      <div key={salida.length}>
        <Tabla cabecera={cabecera} alineacion={alin} filas={filas} />
        {pie(refs)}
      </div>,
    );
  };

  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i];

    // Bloque de código entre ``` (o ~~~): tal cual, sin formato.
    const valla = /^\s{0,3}(```|~~~)/.exec(linea);
    if (valla) {
      cerrarTodo();
      const codigo: string[] = [];
      let j = i + 1;
      while (j < lineas.length && !lineas[j].trimStart().startsWith(valla[1])) codigo.push(lineas[j++]);
      salida.push(<pre key={salida.length} className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-[0.85em] leading-relaxed"><code>{codigo.join("\n")}</code></pre>);
      i = j;
      continue;
    }

    if (!linea.trim()) {
      cerrarParrafo();
      continue; // una línea en blanco no corta la lista: la IA separa así los puntos
    }

    // Tabla: cabecera + línea de guiones (|---|---|) + filas. Si falta la línea de guiones, dos o más filas con barras.
    const conSeparador = linea.includes("|") && esSeparadorTabla(lineas[i + 1]) && celdasDeFila(linea).length >= 2;
    const sinSeparador = !conSeparador && esFilaConBarras(linea) && esFilaConBarras(lineas[i + 1]) && !esSeparadorTabla(linea);
    if (conSeparador || sinSeparador) {
      cerrarTodo();
      const cabecera = celdasDeFila(linea);
      const alin = conSeparador ? alineaciones(lineas[i + 1]) : [];
      const filas: string[][] = [];
      let j = i + (conSeparador ? 2 : 1);
      while (j < lineas.length && lineas[j].trim() && lineas[j].includes("|")) {
        if (!esSeparadorTabla(lineas[j])) filas.push(celdasDeFila(lineas[j]));
        j++;
      }
      ponerTabla(cabecera, alin, filas);
      i = j - 1;
      continue;
    }

    const titulo = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(linea);
    const vineta = VINETA.exec(linea);
    const numero = NUMERO.exec(linea);
    const cita = /^\s{0,3}>\s?(.*)$/.exec(linea);

    if (titulo) {
      cerrarTodo();
      const nivel = titulo[1].length;
      salida.push(
        <p key={salida.length} role="heading" aria-level={Math.min(6, nivel + 2)}
          className={cn("font-titulo font-semibold tracking-tight text-foreground [&:not(:first-child)]:pt-1.5", nivel <= 2 ? "text-[1.05em]" : "text-[1em]")}>
          {enLinea(sacarRefs(titulo[2]).limpio)}
        </p>,
      );
    } else if (LINEA.test(linea)) {
      cerrarTodo();
      salida.push(<hr key={salida.length} className="border-border" />);
    } else if (vineta || numero) {
      cerrarParrafo();
      const ordenada = !!numero;
      const m = (vineta ?? numero)!;
      const sangria = m[1].replace(/\t/g, "    ").length;
      const item: Item = { texto: m[2], hijos: [], sub: null };
      const actual: Lista | null = lista;
      if (actual && actual.items.length && sangria >= actual.sangria + 2) {
        // Sublista del último punto (un nivel: lo que venga más sangrado se queda en ella).
        const padre = actual.items[actual.items.length - 1];
        if (!padre.sub) padre.sub = { ordenada, sangria, items: [] };
        padre.sub.items.push(item);
      } else {
        if (actual && actual.ordenada !== ordenada) cerrarLista();
        if (!lista) lista = { ordenada, sangria, items: [] };
        (lista as Lista).items.push(item);
      }
    } else if (cita) {
      cerrarTodo();
      const citadas = [cita[1]];
      while (i + 1 < lineas.length && /^\s{0,3}>/.test(lineas[i + 1])) citadas.push(lineas[++i].replace(/^\s{0,3}>\s?/, ""));
      const partes = citadas.map(sacarRefs);
      salida.push(
        <blockquote key={salida.length} className="border-l-2 border-marca-claro pl-3 text-muted-foreground">
          {conSaltos(partes.map((x) => x.limpio))}
          {pie([...new Set(partes.flatMap((x) => x.refs))])}
        </blockquote>,
      );
    } else if (lista && /^\s+\S/.test(linea)) {
      // Continuación sangrada del último punto (o del último de su sublista).
      const l: Lista = lista;
      const ultimo = l.items[l.items.length - 1];
      const destino = ultimo.sub?.items.length ? ultimo.sub.items[ultimo.sub.items.length - 1] : ultimo;
      destino.hijos.push(linea.trim());
    } else {
      cerrarLista();
      parrafo.push(linea);
    }
  }
  cerrarTodo();
  return salida;
}

/** Tabla de la respuesta: cabecera destacada, números a la derecha, fila de TOTAL resaltada y «Copiar tabla». */
function Tabla({ cabecera, alineacion, filas }: { cabecera: string[]; alineacion: Alineacion[]; filas: string[][] }) {
  const [copiada, setCopiada] = useState(false);
  const columnas = Math.max(cabecera.length, ...filas.map((f) => f.length));
  const numericas = columnasNumericas(filas, columnas);
  const clase = (c: number) => {
    const a = alineacion[c] ?? (numericas[c] ? "derecha" : null);
    return a === "derecha" ? "text-right" : a === "centro" ? "text-center" : "text-left";
  };
  const indices = Array.from({ length: columnas }, (_, c) => c);
  const puedeCopiar = typeof navigator !== "undefined" && !!navigator.clipboard?.writeText;

  async function copiar() {
    // Con tabuladores: al pegar en Excel o en Hojas de cálculo cada dato cae en su celda.
    const tsv = [cabecera, ...filas].map((f) => indices.map((c) => celdaPlana(f[c] ?? "").replace(/\s+/g, " ")).join("\t")).join("\n");
    try {
      await navigator.clipboard.writeText(tsv);
      setCopiada(true);
      setTimeout(() => setCopiada(false), 2000);
    } catch {
      /* sin permiso para el portapapeles: no pasa nada */
    }
  }

  return (
    <div className="overflow-hidden rounded-lg border bg-card text-card-foreground shadow-[0_1px_2px_hsl(var(--marca-marino)/0.04)]">
      <div className="overflow-x-auto overscroll-x-contain">
        <table className="w-full border-collapse text-[0.92em] leading-snug">
          <thead>
            <tr className="bg-secondary/70 text-secondary-foreground dark:bg-secondary">
              {indices.map((c) => (
                <th key={c} scope="col" className={cn("whitespace-nowrap border-b px-2.5 py-2 text-[0.82em] sm:px-3 font-semibold uppercase tracking-wide", clase(c))}>
                  {enLinea(sacarRefs(cabecera[c] ?? "").limpio)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.map((f, i) => {
              const total = ES_TOTAL.test(celdaPlana(f[0] ?? ""));
              return (
                <tr key={i} className={cn("border-b last:border-b-0", total ? "border-t-2 border-t-border bg-secondary/50 font-semibold" : "even:bg-muted/30 hover:bg-accent/40")}>
                  {indices.map((c) => (
                    <td key={c} className={cn("px-2.5 py-1.5 align-top sm:px-3", clase(c), numericas[c] ? "whitespace-nowrap tabular-nums" : c === 0 ? "min-w-[8.5rem]" : "min-w-[6rem]")}>
                      {enLinea(sacarRefs(f[c] ?? "").limpio)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(filas.length > 3 || puedeCopiar) && (
        <div className="flex items-center justify-between gap-2 border-t bg-muted/30 px-3 py-1 text-[0.8em] text-muted-foreground">
          <span>{filas.length === 1 ? "1 fila" : `${filas.length} filas`}</span>
          {puedeCopiar && (
            <button type="button" onClick={() => void copiar()} className="inline-flex min-h-6 items-center gap-1 rounded px-1.5 py-0.5 pointer-coarse:min-h-10 pointer-coarse:px-2 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {copiada ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              {copiada ? "Copiada" : "Copiar tabla"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function conSaltos(lineas: string[]): ReactNode {
  return lineas.map((l, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {enLinea(l.trim())}
    </Fragment>
  ));
}

const EN_LINEA = new RegExp(
  [
    String.raw`\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)`, // 1, 2: [texto](enlace)
    String.raw`(https?:\/\/[^\s<>]*[^\s<>.,;:!?)\]}"'»])`, // 3: enlace suelto
    String.raw`\*\*(.+?)\*\*`, // 4: negrita
    "`([^`]+)`", // 5: código
    String.raw`(?<![\w*])\*(?!\s)([^*]+?)\*(?![\w*])`, // 6: cursiva con *
    String.raw`(?<!\w)_(?!\s)([^_]+?)_(?!\w)`, // 7: cursiva con _
    String.raw`~~(.+?)~~`, // 8: tachado
  ].join("|"),
  "g",
);

const CLASE_ENLACE = "font-medium text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary";

/** **negrita**, *cursiva* / _cursiva_, `código`, ~~tachado~~ y enlaces dentro de una línea. */
function enLinea(texto: string): ReactNode[] {
  const partes: ReactNode[] = [];
  let ultimo = 0;
  for (const m of texto.matchAll(EN_LINEA)) {
    if (m.index > ultimo) partes.push(texto.slice(ultimo, m.index));
    const k = partes.length;
    if (m[1] != null) partes.push(<a key={k} href={m[2]} target="_blank" rel="noreferrer noopener" className={CLASE_ENLACE}>{enLinea(m[1])}</a>);
    else if (m[3] != null) partes.push(<a key={k} href={m[3]} target="_blank" rel="noreferrer noopener" className={CLASE_ENLACE}>{m[3].replace(/^https?:\/\/(www\.)?/, "")}</a>);
    else if (m[4] != null) partes.push(<strong key={k} className="font-semibold">{enLinea(m[4])}</strong>);
    else if (m[5] != null) partes.push(<code key={k} className="rounded bg-muted px-1 py-px font-mono text-[0.9em]">{m[5]}</code>);
    else if (m[8] != null) partes.push(<del key={k}>{enLinea(m[8])}</del>);
    else partes.push(<em key={k}>{m[6] ?? m[7]}</em>);
    ultimo = m.index + m[0].length;
  }
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return partes;
}
