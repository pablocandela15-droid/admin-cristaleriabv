import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";
import { ArrowUp, Check, Loader2, Mic, Paperclip, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { BARRAS_DICTADO, MAX_SEGUNDOS_DICTADO, useDictado } from "@/hooks/useDictado";
import { reloj } from "@/lib/proyectos/audioDictado";
import { ACEPTA, detallePendiente, type AdjuntoPendiente } from "@/lib/proyectos/archivosChat";
import { FichaAdjunto } from "./ChatAdjuntos";

const BOTON_REDONDO = "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-40 pointer-coarse:h-11 pointer-coarse:w-11";
const BOTON_SUAVE = "text-marca-acero hover:bg-accent hover:text-accent-foreground active:bg-accent dark:text-muted-foreground";

/** Con dedo, Intro baja de línea (se envía con el botón); con teclado de verdad, Intro envía. */
const esTactil = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

/** Medidor de volumen del dictado: una barra por instante, las más recientes a la derecha. */
function Ondas({ niveles }: { niveles: number[] }) {
  const barras = Array.from({ length: BARRAS_DICTADO }, (_, i) => niveles[niveles.length - BARRAS_DICTADO + i] ?? 0);
  return (
    <span className="flex h-8 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden" aria-hidden="true">
      {barras.map((n, i) => (
        <span key={i} className="w-[3px] shrink-0 rounded-full bg-marca-marino/70 transition-[height] duration-100 dark:bg-marca-crema/80" style={{ height: `${Math.max(10, Math.round(n * 100))}%`, opacity: n > 0.02 ? 1 : 0.35 }} />
      ))}
    </span>
  );
}

/**
 * El hueco de escribir del chat: el texto (crece solo hasta unas ocho líneas), los archivos adjuntos con su
 * lectura, el clip, el micrófono (dictado por voz) y el botón de enviar.
 */
export function ChatCajaEscribir({ texto, alCambiar, alEnviar, ocupado, pendientes, alQuitar, alAdjuntar, aviso, alAvisar, alEnfocar, refTexto, refArchivo }: {
  texto: string;
  alCambiar: (texto: string) => void;
  alEnviar: () => void;
  /** Esperando la respuesta: no se puede enviar otra pregunta todavía. */
  ocupado: boolean;
  pendientes: AdjuntoPendiente[];
  alQuitar: (id: string) => void;
  alAdjuntar: (ficheros: File[]) => void;
  /** Aviso de encima de la caja (un archivo que no vale, el micrófono sin permiso…). */
  aviso: string | null;
  alAvisar: (aviso: string | null) => void;
  /** Al tocar el cuadro de escribir o el micrófono (en el móvil, el chat se pone a toda la pantalla). */
  alEnfocar?: () => void;
  refTexto: RefObject<HTMLTextAreaElement>;
  refArchivo: RefObject<HTMLInputElement>;
}) {
  const textoActual = useRef(texto);
  textoActual.current = texto;
  const dictado = useDictado({
    alTexto: (dicho) => {
      const antes = textoActual.current;
      alCambiar(antes.trim() ? `${antes.replace(/\s+$/, "")} ${dicho}` : dicho);
      alAvisar(null);
      requestAnimationFrame(() => {
        const el = refTexto.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      });
    },
    alError: (mensaje) => alAvisar(mensaje),
  });
  const grabando = dictado.estado === "grabando";
  const transcribiendo = dictado.estado === "transcribiendo";
  const leyendo = pendientes.some((p) => p.estado === "leyendo");
  const listos = pendientes.some((p) => p.estado === "listo");
  const puedeEnviar = !ocupado && !leyendo && !grabando && !transcribiendo && (texto.trim().length > 0 || listos);

  // El cuadro crece con el texto (hasta el tope de CSS, y a partir de ahí hace scroll).
  useEffect(() => {
    const el = refTexto.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`;
  }, [texto, grabando, transcribiendo, refTexto]);

  function tecla(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || esTactil()) return;
    e.preventDefault();
    if (puedeEnviar) alEnviar();
  }

  function pegar(e: ClipboardEvent<HTMLTextAreaElement>) {
    const ficheros = Array.from(e.clipboardData?.files ?? []);
    if (!ficheros.length) return;
    e.preventDefault();
    alAdjuntar(ficheros);
  }

  const restante = MAX_SEGUNDOS_DICTADO - dictado.segundos;

  return (
    <form
      className="mx-auto w-full max-w-3xl"
      onSubmit={(e) => {
        e.preventDefault();
        if (puedeEnviar) alEnviar();
      }}
    >
      {aviso && (
        <div role="alert" className="mb-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 py-2 pl-3 pr-1.5 text-[13px] leading-snug text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="min-w-0 flex-1 py-0.5">{aviso}</span>
          <button type="button" onClick={() => alAvisar(null)} aria-label="Cerrar el aviso" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-amber-900/50 pointer-coarse:h-9 pointer-coarse:w-9">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
      <div
        className={cn(
          "rounded-[1.35rem] border bg-card shadow-[0_2px_12px_hsl(var(--marca-marino)/0.07)] transition-[border-color,box-shadow]",
          grabando ? "border-red-300 ring-4 ring-red-100 dark:border-red-800 dark:ring-red-950/60" : "focus-within:border-marca-marino/45 focus-within:ring-4 focus-within:ring-marca-claro/25 dark:focus-within:border-marca-claro/50 dark:focus-within:ring-marca-claro/10",
        )}
      >
        {pendientes.length > 0 && (
          <ul className="flex flex-wrap gap-2 px-2.5 pt-2.5" aria-label="Archivos para enviar">
            {pendientes.map((p) => (
              <li key={p.id} className="min-w-0 max-w-full sm:max-w-[19rem]">
                <FichaAdjunto nombre={p.nombre} tipo={p.tipo} estado={p.estado} detalle={detallePendiente(p)} avisos={p.adjunto?.avisos} alQuitar={() => alQuitar(p.id)} />
              </li>
            ))}
          </ul>
        )}

        {(grabando || transcribiendo) && (
          <div className="flex min-h-[3.25rem] items-center gap-3 px-4 pt-3" role="status" aria-live="polite">
            {grabando ? (
              <>
                <span className="relative flex h-3 w-3 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60 motion-reduce:animate-none" />
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-red-600" />
                </span>
                <span className="shrink-0 text-sm font-medium tabular-nums">{reloj(dictado.segundos)}</span>
                <span className="hidden shrink-0 text-[13px] text-muted-foreground sm:inline">
                  {restante <= 15 ? `Quedan ${Math.max(0, restante)} s` : "Te escucho. Pulsa «Listo» al terminar."}
                </span>
                <span className="sr-only">Grabando. Habla ahora y pulsa «Listo» al terminar.</span>
                <Ondas niveles={dictado.niveles} />
              </>
            ) : (
              <>
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-marca-acero" aria-hidden="true" />
                <span className="text-sm text-muted-foreground">Pasando la voz a texto…</span>
              </>
            )}
          </div>
        )}
        {/* El cuadro sigue montado mientras se dicta (oculto): al volver conserva el texto y el cursor. */}
        <textarea
          ref={refTexto}
          aria-label="Pregunta"
          rows={1}
          value={texto}
          onChange={(e) => alCambiar(e.target.value)}
          onKeyDown={tecla}
          onPaste={pegar}
          onFocus={alEnfocar}
          placeholder={listos ? "Pregunta sobre el archivo, o envíalo tal cual…" : "Pregunta lo que necesites…"}
          className={cn(
            "max-h-[min(40dvh,13rem)] min-h-[2.75rem] w-full resize-none overflow-y-auto border-0 bg-transparent px-4 pb-1 pt-3 text-base leading-6 placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none md:text-[15px]",
            grabando || transcribiendo ? "hidden" : "block",
          )}
        />

        <div className="flex items-center gap-1 px-2 pb-2 pt-1">
          {grabando ? (
            <>
              <button type="button" onClick={dictado.cancelar} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-marca-acero hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-muted-foreground pointer-coarse:h-11">
                <X className="h-4 w-4" aria-hidden="true" />Cancelar
              </button>
              <span className="flex-1" />
              <button type="button" onClick={dictado.terminar} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-marca-marino px-4 text-sm font-medium text-white hover:bg-marca-marino/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 dark:bg-marca-crema dark:text-marca-marino pointer-coarse:h-11">
                <Check className="h-4 w-4" aria-hidden="true" />Listo
              </button>
            </>
          ) : (
            <>
              <input
                ref={refArchivo}
                type="file"
                multiple
                accept={ACEPTA}
                className="sr-only"
                tabIndex={-1}
                aria-label="Archivo para adjuntar"
                onChange={(e) => {
                  alAdjuntar(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
              <button type="button" className={cn(BOTON_REDONDO, BOTON_SUAVE)} onClick={() => refArchivo.current?.click()} disabled={transcribiendo} aria-label="Adjuntar archivo" title="Adjuntar un PDF, un Excel, un Word o una foto">
                <Paperclip className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
              {dictado.disponible && (
                <button type="button" className={cn(BOTON_REDONDO, BOTON_SUAVE)} onClick={() => { alEnfocar?.(); void dictado.empezar(); }} disabled={dictado.estado !== "reposo"} aria-label="Dictar por voz" title="Dictar por voz">
                  {dictado.estado === "pidiendo" ? <Loader2 className="h-[18px] w-[18px] animate-spin" aria-hidden="true" /> : <Mic className="h-[18px] w-[18px]" aria-hidden="true" />}
                </button>
              )}
              <span className="min-w-0 flex-1 truncate px-1 text-right text-[11.5px] text-muted-foreground">
                {leyendo ? "Leyendo el archivo…" : <span className="hidden pointer-coarse:hidden md:inline">Intro para enviar · Mayús + Intro para otra línea</span>}
              </span>
              <button
                type="submit"
                disabled={!puedeEnviar}
                aria-label="Enviar"
                title={leyendo ? "Espera a que termine de leerse el archivo" : "Enviar"}
                className={cn(BOTON_REDONDO, "bg-marca-marino text-white shadow-sm hover:bg-marca-marino/90 active:bg-marca-marino/80 disabled:bg-secondary disabled:text-marca-acero disabled:opacity-100 disabled:shadow-none dark:bg-marca-crema dark:text-marca-marino dark:disabled:bg-secondary dark:disabled:text-muted-foreground")}
              >
                {ocupado ? <Loader2 className="h-[18px] w-[18px] animate-spin" aria-hidden="true" /> : <ArrowUp className="h-[18px] w-[18px]" strokeWidth={2.5} aria-hidden="true" />}
              </button>
            </>
          )}
        </div>
      </div>
    </form>
  );
}
