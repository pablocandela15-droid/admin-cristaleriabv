import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, History, Loader2, Plus, Send, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { TextoFormateado } from "./TextoFormateado";
import { FotoCatalogo } from "./FotoCatalogo";
import {
  borrarConversacion, cargarConversacion, guardarConversacion, listarConversaciones, tituloConversacion, type ResumenConversacion,
} from "@/lib/proyectos/conversaciones";

export type MensajeChat = { rol: "usuario" | "asistente"; texto: string; fuentes?: FuenteChat[]; error?: boolean };
export type FuenteChat = {
  ref?: string; catalogo_id?: string; titulo: string; proveedor: string; pagina: number; url: string | null; uso_interno: boolean;
  foto?: { marcar: string[] };
};

const REFS = /\[(c\d{1,3})\]/g;
const sinRefs = (t: string) => t.replace(/\s*\[c\d{1,3}\]/g, "");

/** Enlace a una página de catálogo. */
function EnlaceFuente({ f }: { f: FuenteChat }) {
  return (
    <span className="flex items-start gap-1">
      <BookOpen className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
      {f.url ? (
        <a className="underline" href={`${f.url}#page=${f.pagina}`} target="_blank" rel="noreferrer">{f.proveedor} · {f.titulo}, pág. {f.pagina}</a>
      ) : (
        <span>{f.proveedor} · {f.titulo}, pág. {f.pagina}</span>
      )}
      {f.uso_interno && <span className="text-amber-700 dark:text-amber-400">(solo uso interno)</span>}
    </span>
  );
}

/** Respuesta del asistente: formato, y debajo de cada punto los enlaces (y la foto) de las páginas que cita. */
function RespuestaAsistente({ m }: { m: MensajeChat }) {
  const fuentes = m.fuentes ?? [];
  const porRef = new Map(fuentes.filter((f) => f.ref).map((f) => [f.ref!, f]));
  const citadas = new Set([...m.texto.matchAll(REFS)].map((x) => x[1]).filter((r) => porRef.has(r)));
  const sueltas = fuentes.filter((f) => !f.ref || !citadas.has(f.ref));
  const fotosPuestas = new Set<string>();
  return (
    <>
      <TextoFormateado
        texto={m.texto}
        debajo={(refs) => {
          const fs = refs.map((r) => porRef.get(r)).filter((f): f is FuenteChat => !!f);
          if (!fs.length) return null;
          return (
            <div className="mt-1 space-y-1 text-xs" aria-label="Páginas del catálogo">
              {fs.map((f) => {
                const conFoto = f.foto && f.catalogo_id && !fotosPuestas.has(f.ref!);
                if (conFoto) fotosPuestas.add(f.ref!);
                return (
                  <div key={f.ref}>
                    <EnlaceFuente f={f} />
                    {conFoto && <FotoCatalogo catalogoId={f.catalogo_id!} pagina={f.pagina} marcar={f.foto!.marcar} titulo={f.titulo} enlace={f.url} />}
                  </div>
                );
              })}
            </div>
          );
        }}
      />
      {sueltas.length > 0 && citadas.size === 0 && (
        <ul className="mt-2 space-y-0.5 border-t pt-2 text-xs" aria-label="Fuentes">
          {sueltas.map((f) => (
            <li key={`${f.titulo}-${f.pagina}`}>
              <EnlaceFuente f={f} />
              {f.foto && f.catalogo_id && <FotoCatalogo catalogoId={f.catalogo_id} pagina={f.pagina} marcar={f.foto.marcar} titulo={f.titulo} enlace={f.url} />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const SUGERENCIAS = [
  "¿Qué manillas oscilobatientes con llave tiene VBH?",
  "¿A cuánto hemos pagado el laminado 4+4 este año?",
  "¿Cuánto llevamos gastado en Hierros Játiva este año, mes a mes?",
  "Facturas de más de 3.000 € sin verificar",
  "Resume el proyecto de Sant Antoni del Plà",
];

/** Lee el mensaje de error que devuelve la función (cuerpo { error }) o uno genérico. */
async function mensajeError(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const cuerpo = await ctx.json();
      if (typeof cuerpo?.error === "string") return cuerpo.error;
    } catch {
      /* sin cuerpo */
    }
    if (ctx.status === 404) return "El chat no está desplegado todavía (función «proyectos-chat»).";
  }
  return "No se ha podido contestar. Prueba otra vez en un momento.";
}

const fechaCorta = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/** Lista de conversaciones guardadas: abrir una o borrarla. */
function Historial({ lista, actual, cargando, onAbrir, onBorrar }: {
  lista: ResumenConversacion[]; actual: string | null; cargando: boolean;
  onAbrir: (id: string) => void; onBorrar: (id: string) => void;
}) {
  if (cargando) return <p className="flex items-center gap-1 p-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Cargando historial…</p>;
  if (!lista.length) return <p className="p-3 text-sm text-muted-foreground">Aún no hay conversaciones guardadas.</p>;
  return (
    <ul className="divide-y" aria-label="Conversaciones anteriores">
      {lista.map((c) => (
        <li key={c.id} className={cn("flex items-center gap-1 px-2", c.id === actual && "bg-muted")}>
          <button type="button" className="min-w-0 flex-1 py-2 text-left" onClick={() => onAbrir(c.id)}>
            <span className="block truncate text-sm">{c.titulo}</span>
            <span className="block text-[11px] text-muted-foreground">{fechaCorta(c.actualizado_en)}</span>
          </button>
          <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Borrar «${c.titulo}»`} onClick={() => onBorrar(c.id)}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** Chat interno: pregunta por catálogos de proveedores, facturas y proyectos. Guarda cada conversación en el historial del usuario. */
export function ChatProyectos() {
  const [mensajes, setMensajes] = useState<MensajeChat[]>([]);
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState(false);
  const [actual, setActual] = useState<string | null>(null);
  const [lista, setLista] = useState<ResumenConversacion[]>([]);
  const [verHistorial, setVerHistorial] = useState(false);
  const [cargandoLista, setCargandoLista] = useState(true);
  const [avisoGuardar, setAvisoGuardar] = useState(false);
  const fin = useRef<HTMLDivElement>(null);

  const refrescarLista = useCallback(async () => {
    try {
      setLista(await listarConversaciones());
    } catch {
      /* sin historial: el chat sigue funcionando */
    } finally {
      setCargandoLista(false);
    }
  }, []);
  useEffect(() => {
    void refrescarLista();
  }, [refrescarLista]);

  async function abrir(id: string) {
    if (pensando) return;
    try {
      setMensajes(await cargarConversacion<MensajeChat>(id));
      setActual(id);
      setVerHistorial(false);
      setAvisoGuardar(false);
    } catch {
      setAvisoGuardar(true);
    }
  }

  async function borrar(id: string) {
    try {
      await borrarConversacion(id);
      if (id === actual) nueva();
      setLista((l) => l.filter((c) => c.id !== id));
    } catch {
      setAvisoGuardar(true);
    }
  }

  function nueva() {
    setMensajes([]);
    setActual(null);
    setAvisoGuardar(false);
  }
  // Con llaves: en Chrome reciente scrollIntoView devuelve una promesa y React la tomaría por la función de limpieza.
  useEffect(() => {
    fin.current?.scrollIntoView?.({ block: "end" });
  }, [mensajes, pensando]);

  async function enviar(pregunta = texto) {
    const limpia = pregunta.trim();
    if (!limpia || pensando) return;
    const historial = [...mensajes.filter((m) => !m.error), { rol: "usuario" as const, texto: limpia }];
    setMensajes((m) => [...m, { rol: "usuario", texto: limpia }]);
    setTexto("");
    setPensando(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ respuesta: string; fuentes: FuenteChat[] }>("proyectos-chat", {
        body: { mensajes: historial.map(({ rol, texto: t }) => ({ rol, texto: rol === "asistente" ? sinRefs(t) : t })) },
      });
      if (error || !data?.respuesta) throw error ?? new Error("vacío");
      const respuesta: MensajeChat = { rol: "asistente", texto: data.respuesta, fuentes: data.fuentes ?? [] };
      setMensajes((m) => [...m, respuesta]);
      try {
        const id = await guardarConversacion(actual, [...historial, respuesta], tituloConversacion(historial[0].texto));
        setActual(id);
        setAvisoGuardar(false);
        void refrescarLista();
      } catch {
        setAvisoGuardar(true);
      }
    } catch (e) {
      const aviso = await mensajeError(e);
      setMensajes((m) => [...m, { rol: "asistente", texto: aviso, error: true }]);
    } finally {
      setPensando(false);
    }
  }

  return (
    <div className="flex h-[calc(100dvh-16.5rem)] min-h-[24rem] flex-col rounded-lg border">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <p className="flex items-center gap-1 text-sm font-medium"><Sparkles className="h-4 w-4" />Pregunta por catálogos, facturas y proyectos</p>
        <div className="flex items-center gap-1">
          <Button size="sm" variant={verHistorial ? "secondary" : "ghost"} aria-expanded={verHistorial} onClick={() => setVerHistorial((v) => !v)}>
            <History className="mr-1 h-4 w-4" />Historial{lista.length > 0 && ` (${lista.length})`}
          </Button>
          {mensajes.length > 0 && (
            <Button size="sm" variant="ghost" disabled={pensando} onClick={nueva}><Plus className="mr-1 h-4 w-4" />Nueva conversación</Button>
          )}
        </div>
      </div>
      {verHistorial && (
        <div className="max-h-[50%] overflow-y-auto border-b">
          <Historial lista={lista} actual={actual} cargando={cargandoLista} onAbrir={(id) => void abrir(id)} onBorrar={(id) => void borrar(id)} />
        </div>
      )}
      <div className="flex-1 space-y-3 overflow-y-auto p-3" aria-live="polite">
        {mensajes.length === 0 && (
          <div className="space-y-2 py-6 text-center">
            <p className="text-sm text-muted-foreground">Busca en los catálogos de los proveedores, en las líneas de las facturas y en los proyectos.</p>
            <div className="flex flex-wrap justify-center gap-2">
              {SUGERENCIAS.map((s) => (
                <Button key={s} size="sm" variant="outline" className="h-auto whitespace-normal py-1.5 text-left" onClick={() => enviar(s)}>{s}</Button>
              ))}
            </div>
          </div>
        )}
        {mensajes.map((m, i) => (
          <div key={i} className={cn("flex", m.rol === "usuario" ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[85%] rounded-lg px-3 py-2 text-sm",
              m.rol === "usuario" ? "bg-primary text-primary-foreground" : m.error ? "border border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300" : "bg-muted")}>
              {m.rol === "asistente" && !m.error ? <RespuestaAsistente m={m} /> : <p className="whitespace-pre-wrap">{m.texto}</p>}
            </div>
          </div>
        ))}
        {pensando && <p className="flex items-center gap-1 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Buscando…</p>}
        <div ref={fin} />
      </div>
      <form className="flex items-end gap-2 border-t p-2" onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
        <Textarea
          aria-label="Pregunta"
          rows={2}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void enviar(); } }}
          placeholder="Escribe tu pregunta (Intro para enviar, Mayús+Intro para salto de línea)"
          className="min-h-[2.5rem] flex-1 resize-none"
        />
        <Button type="submit" disabled={pensando || !texto.trim()} aria-label="Enviar"><Send className="h-4 w-4" /></Button>
      </form>
      {avisoGuardar && <p className="px-3 text-[11px] text-amber-700 dark:text-amber-400">No se ha podido guardar o abrir el historial; la conversación sigue aquí.</p>}
      <p className="px-3 pb-2 text-[11px] text-muted-foreground">El texto de los catálogos es automático: comprueba las referencias y medidas en el PDF antes de pedir.</p>
    </div>
  );
}
