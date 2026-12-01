import { Fragment, type ReactNode } from "react";

/**
 * Formato sencillo de las respuestas del chat (lo que suele usar la IA): párrafos, títulos (#),
 * listas con «-», «*» o «1.», **negrita**, *cursiva* y `código`. Se monta con elementos de React,
 * sin HTML, así que el texto nunca se interpreta como código.
 */
export function TextoFormateado({ texto, debajo }: {
  texto: string;
  /** Qué poner debajo de un punto o párrafo que lleva referencias [c1], [c2]… (enlaces y fotos del catálogo). */
  debajo?: (refs: string[]) => ReactNode;
}) {
  return <div className="space-y-2">{bloques(texto, debajo)}</div>;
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

type Item = { texto: string; hijos: string[] };

function bloques(texto: string, debajo?: (refs: string[]) => ReactNode): ReactNode[] {
  const pie = (refs: string[]) => (debajo && refs.length ? debajo(refs) : null);
  const lineas = texto.replace(/\r\n?/g, "\n").split("\n");
  const salida: ReactNode[] = [];
  let parrafo: string[] = [];
  let lista: { ordenada: boolean; items: Item[] } | null = null;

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
  const cerrarLista = () => {
    if (!lista) return;
    const Tag = lista.ordenada ? "ol" : "ul";
    salida.push(
      <Tag key={salida.length} className={lista.ordenada ? "list-decimal space-y-1 pl-5" : "list-disc space-y-1 pl-5"}>
        {lista.items.map((it, i) => {
          const cab = sacarRefs(it.texto);
          const hijos = it.hijos.map(sacarRefs);
          const refs = [...new Set([...cab.refs, ...hijos.flatMap((x) => x.refs)])];
          return (
            <li key={i}>
              {enLinea(cab.limpio)}
              {hijos.length > 0 && <div className="text-muted-foreground">{conSaltos(hijos.map((x) => x.limpio))}</div>}
              {pie(refs)}
            </li>
          );
        })}
      </Tag>,
    );
    lista = null;
  };

  for (const linea of lineas) {
    const titulo = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(linea);
    const vineta = /^\s{0,3}[-*•]\s+(.*)$/.exec(linea);
    const numero = /^\s{0,3}\d+[.)]\s+(.*)$/.exec(linea);
    if (!linea.trim()) {
      cerrarParrafo();
      continue; // una línea en blanco no corta la lista: la IA separa así los puntos
    }
    if (titulo) {
      cerrarParrafo();
      cerrarLista();
      salida.push(<p key={salida.length} className="font-semibold">{enLinea(sacarRefs(titulo[2]).limpio)}</p>);
    } else if (vineta || numero) {
      cerrarParrafo();
      const ordenada = !!numero;
      if (lista && lista.ordenada !== ordenada) cerrarLista();
      if (!lista) lista = { ordenada, items: [] };
      lista.items.push({ texto: (vineta ?? numero)![1], hijos: [] });
    } else if (lista && /^\s+\S/.test(linea)) {
      lista.items[lista.items.length - 1].hijos.push(linea.trim()); // continuación sangrada del punto
    } else {
      cerrarLista();
      parrafo.push(linea);
    }
  }
  cerrarParrafo();
  cerrarLista();
  return salida;
}

function conSaltos(lineas: string[]): ReactNode {
  return lineas.map((l, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {enLinea(l.trim())}
    </Fragment>
  ));
}

/** **negrita**, *cursiva* / _cursiva_ y `código` dentro de una línea. */
function enLinea(texto: string): ReactNode[] {
  const partes: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|(?<![\w*])\*(?!\s)([^*]+?)\*(?![\w*])|(?<!\w)_(?!\s)([^_]+?)_(?!\w)/g;
  let ultimo = 0;
  for (const m of texto.matchAll(re)) {
    if (m.index > ultimo) partes.push(texto.slice(ultimo, m.index));
    const k = partes.length;
    if (m[1] != null) partes.push(<strong key={k} className="font-semibold">{enLinea(m[1])}</strong>);
    else if (m[2] != null) partes.push(<code key={k} className="rounded bg-background/60 px-1 font-mono text-[0.9em]">{m[2]}</code>);
    else partes.push(<em key={k}>{m[3] ?? m[4]}</em>);
    ultimo = m.index + m[0].length;
  }
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return partes;
}
