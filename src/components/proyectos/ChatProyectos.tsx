import { useEffect, useRef, useState } from "react";
import { BookOpen, Loader2, Send, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { TextoFormateado } from "./TextoFormateado";

export type MensajeChat = { rol: "usuario" | "asistente"; texto: string; fuentes?: FuenteChat[]; error?: boolean };
export type FuenteChat = { titulo: string; proveedor: string; pagina: number; url: string | null; uso_interno: boolean };

const SUGERENCIAS = [
  "¿Qué manillas oscilobatientes con llave tiene VBH?",
  "¿A cuánto hemos pagado el laminado 4+4 este año?",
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

/** Chat interno: pregunta por catálogos de proveedores, facturas y proyectos. No guarda la conversación. */
export function ChatProyectos() {
  const [mensajes, setMensajes] = useState<MensajeChat[]>([]);
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState(false);
  const fin = useRef<HTMLDivElement>(null);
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
        body: { mensajes: historial.map(({ rol, texto: t }) => ({ rol, texto: t })) },
      });
      if (error || !data?.respuesta) throw error ?? new Error("vacío");
      setMensajes((m) => [...m, { rol: "asistente", texto: data.respuesta, fuentes: data.fuentes ?? [] }]);
    } catch (e) {
      const aviso = await mensajeError(e);
      setMensajes((m) => [...m, { rol: "asistente", texto: aviso, error: true }]);
    } finally {
      setPensando(false);
    }
  }

  return (
    <div className="flex h-[calc(100dvh-14rem)] min-h-[24rem] flex-col rounded-lg border">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <p className="flex items-center gap-1 text-sm font-medium"><Sparkles className="h-4 w-4" />Pregunta por catálogos, facturas y proyectos</p>
        {mensajes.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setMensajes([])}><Trash2 className="mr-1 h-4 w-4" />Nueva conversación</Button>
        )}
      </div>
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
              {m.rol === "asistente" && !m.error ? <TextoFormateado texto={m.texto} /> : <p className="whitespace-pre-wrap">{m.texto}</p>}
              {m.fuentes && m.fuentes.length > 0 && (
                <ul className="mt-2 space-y-0.5 border-t pt-2 text-xs" aria-label="Fuentes">
                  {m.fuentes.map((f) => (
                    <li key={`${f.titulo}-${f.pagina}`} className="flex items-start gap-1">
                      <BookOpen className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                      {f.url ? (
                        <a className="underline" href={`${f.url}#page=${f.pagina}`} target="_blank" rel="noreferrer">{f.proveedor} · {f.titulo}, pág. {f.pagina}</a>
                      ) : (
                        <span>{f.proveedor} · {f.titulo}, pág. {f.pagina}</span>
                      )}
                      {f.uso_interno && <span className="text-amber-700 dark:text-amber-400">(solo uso interno)</span>}
                    </li>
                  ))}
                </ul>
              )}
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
      <p className="px-3 pb-2 text-[11px] text-muted-foreground">El texto de los catálogos es automático: comprueba las referencias y medidas en el PDF antes de pedir.</p>
    </div>
  );
}
