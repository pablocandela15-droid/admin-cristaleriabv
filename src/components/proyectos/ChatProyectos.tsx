import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  AlertCircle, ArrowDown, BookOpen, Check, Copy, FolderKanban, History, Loader2, Maximize2, Minimize2, Paperclip, Plus, Receipt, RotateCcw, Search, ShieldCheck,
  Tag, Trash2, Upload, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Logotipo } from "@/components/marca/Logotipo";
import { supabase } from "@/integrations/supabase/client";
import { useAlturaDisponible } from "@/hooks/useAlturaDisponible";
import { useSuperAdmin } from "@/hooks/useSuperAdmin";
import { cn } from "@/lib/utils";
import { TextoFormateado } from "./TextoFormateado";
import { FotoCatalogo } from "./FotoCatalogo";
import { AdjuntosDeMensaje } from "./ChatAdjuntos";
import { ChatCajaEscribir } from "./ChatCajaEscribir";
import {
  adjuntoParaEnviar, ErrorArchivo, leerArchivo, MAX_ADJUNTOS_MENSAJE, MAX_LETRAS_CONVERSACION, tipoDeArchivo, type AdjuntoChat, type AdjuntoPendiente, type TipoAdjunto,
} from "@/lib/proyectos/archivosChat";
import {
  borrarConversacion, cargarConversacion, grupoDeFecha, guardarConversacion, listarConversaciones, tituloConversacion, type ResumenConversacion,
} from "@/lib/proyectos/conversaciones";

export type MensajeChat = {
  rol: "usuario" | "asistente";
  texto: string;
  fuentes?: FuenteChat[];
  error?: boolean;
  /** Archivos que se subieron con el mensaje (su texto ya leído: es lo que ve la IA). */
  adjuntos?: AdjuntoChat[];
  /** Cuándo se escribió (ISO). Las conversaciones antiguas no la tienen. */
  hora?: string;
};
export type FuenteChat = {
  ref?: string; catalogo_id?: string; titulo: string; proveedor: string; pagina: number; url: string | null; uso_interno: boolean;
  foto?: { marcar: string[] };
};

const REFS = /\[(c\d{1,3})\]/g;
const sinRefs = (t: string) => t.replace(/\s*\[c\d{1,3}\]/g, "");
const ALTURA_MINIMA_CHAT = 440;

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
            <div className="mt-1 space-y-1 text-xs text-muted-foreground" aria-label="Páginas del catálogo">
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
        <ul className="mt-3 space-y-0.5 border-t pt-2 text-xs text-muted-foreground" aria-label="Fuentes">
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

/**
 * Ideas para empezar, por tema. La última abre el selector de archivos en vez de preguntar. Las de facturas
 * (`facturas`) solo salen al super admin: desde el 09/12/2026 el chat solo busca en las facturas para él.
 */
const SUGERENCIAS: Array<{ tema: string; icono: typeof Receipt; texto: string; adjuntar?: boolean; facturas?: boolean }> = [
  { tema: "Facturas", icono: Receipt, texto: "¿Cuánto llevamos gastado en Hierros Játiva este año, mes a mes?", facturas: true },
  { tema: "Precios", icono: Tag, texto: "¿A cuánto hemos pagado el laminado 4+4 este año?", facturas: true },
  { tema: "Catálogos", icono: BookOpen, texto: "¿Qué manillas oscilobatientes con llave tiene VBH?" },
  { tema: "Revisión", icono: ShieldCheck, texto: "Facturas de más de 3.000 € sin verificar", facturas: true },
  { tema: "Referencias", icono: Tag, texto: "¿Qué precio tiene en la tarifa de Aramar la pinza de mampara?", facturas: false },
  { tema: "Proyectos", icono: FolderKanban, texto: "Resume el proyecto de Sant Antoni del Plà" },
  { tema: "Archivos", icono: Paperclip, texto: "Sube un presupuesto o una tarifa (PDF, Excel o foto) y compáralo con lo que pagamos", adjuntar: true, facturas: true },
  { tema: "Archivos", icono: Paperclip, texto: "Sube un presupuesto o una tarifa (PDF, Excel o foto) y compáralo con los catálogos", adjuntar: true, facturas: false },
];

/** Las ideas que tocan a quien pregunta: con facturas (super admin; `facturas: false` es solo para los demás) o sin ellas. */
const sugerenciasChat = (conFacturas: boolean) => SUGERENCIAS.filter((s) => (conFacturas ? s.facturas !== false : !s.facturas));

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
    if (ctx.status === 413) return "La conversación lleva demasiado texto de archivos. Empieza una conversación nueva.";
  }
  return "No se ha podido contestar. Prueba otra vez en un momento.";
}

const fechaCorta = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/** Hora de un mensaje: «12:49» si es de hoy; si no, «5 dic, 12:49». */
function horaDeMensaje(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hoy = new Date();
  const mismoDia = d.getFullYear() === hoy.getFullYear() && d.getMonth() === hoy.getMonth() && d.getDate() === hoy.getDate();
  return mismoDia ? d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }) : fechaCorta(iso);
}

/** El asistente, con el símbolo de la casa. */
function Avatar({ className }: { className?: string }) {
  return (
    <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-marca-marino shadow-sm ring-1 ring-marca-marino/10", className)} aria-hidden="true">
      <Logotipo variante="simbolo" decorativo className="h-[62%] w-auto" />
    </span>
  );
}

/** Lista de conversaciones guardadas, por fechas: abrir una o borrarla. */
function Historial({ lista, actual, cargando, onAbrir, onBorrar, onCerrar }: {
  lista: ResumenConversacion[]; actual: string | null; cargando: boolean;
  onAbrir: (id: string) => void; onBorrar: (id: string) => void; onCerrar: () => void;
}) {
  const [buscar, setBuscar] = useState("");
  const grupos = useMemo(() => {
    const aguja = buscar.trim().toLocaleLowerCase("es");
    const salida: Array<{ nombre: string; items: ResumenConversacion[] }> = [];
    for (const c of lista) {
      if (aguja && !c.titulo.toLocaleLowerCase("es").includes(aguja)) continue;
      const nombre = grupoDeFecha(c.actualizado_en);
      const grupo = salida.find((g) => g.nombre === nombre);
      if (grupo) grupo.items.push(c);
      else salida.push({ nombre, items: [c] });
    }
    return salida;
  }, [lista, buscar]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-2.5">
        <p className="font-titulo text-sm font-semibold">Conversaciones</p>
        <button type="button" onClick={onCerrar} aria-label="Cerrar el historial" className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:w-11">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {lista.length > 6 && (
        <label className="mx-3 mb-1.5 flex items-center gap-2 rounded-lg border bg-card px-2.5 focus-within:border-marca-marino/45 focus-within:ring-2 focus-within:ring-marca-claro/25">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
            placeholder="Buscar…"
            aria-label="Buscar en el historial"
            className="h-9 min-w-0 flex-1 bg-transparent text-base placeholder:text-muted-foreground focus:outline-none md:text-sm"
          />
        </label>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-2">
        {cargando ? (
          <p className="flex items-center gap-1.5 p-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Cargando historial…</p>
        ) : !lista.length ? (
          <p className="p-3 text-sm text-muted-foreground">Aún no hay conversaciones guardadas. Se guardan solas al preguntar.</p>
        ) : !grupos.length ? (
          <p className="p-3 text-sm text-muted-foreground">Ninguna conversación con ese texto.</p>
        ) : (
          <ul aria-label="Conversaciones anteriores">
            {grupos.map((g) => (
              <li key={g.nombre}>
                <p className="px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{g.nombre}</p>
                <ul>
                  {g.items.map((c) => (
                    <li key={c.id} className={cn("group flex items-center rounded-lg", c.id === actual ? "bg-secondary" : "hover:bg-accent/60")}>
                      <button type="button" className="min-w-0 flex-1 rounded-lg px-2 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-current={c.id === actual ? "true" : undefined} onClick={() => onAbrir(c.id)}>
                        <span className="block truncate text-sm">{c.titulo}</span>
                        <span className="block text-[11px] text-muted-foreground">{fechaCorta(c.actualizado_en)}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Borrar «${c.titulo}»`}
                        onClick={() => onBorrar(c.id)}
                        className="mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-red-950/50 dark:hover:text-red-300 pointer-coarse:h-11 pointer-coarse:w-11"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const FRASES_ESPERA: Array<[number, string]> = [
  [0, "Pensando…"],
  [3, "Buscando en catálogos y proyectos…"],
  [10, "Repasando los datos…"],
  [20, "Preparando la respuesta. Las preguntas con muchos datos tardan un poco más…"],
];

/** Los tres puntos de «está escribiendo», con lo que va haciendo según pasan los segundos. */
function Escribiendo({ conArchivos, conFacturas }: { conArchivos: boolean; conFacturas: boolean }) {
  const [segundos, setSegundos] = useState(0);
  useEffect(() => {
    const inicio = Date.now();
    const reloj = setInterval(() => setSegundos(Math.floor((Date.now() - inicio) / 1000)), 1000);
    return () => clearInterval(reloj);
  }, []);
  let frase = FRASES_ESPERA[0][1];
  for (const [desde, texto] of FRASES_ESPERA) if (segundos >= desde) frase = texto;
  if (conFacturas && frase === FRASES_ESPERA[1][1]) frase = "Buscando en facturas, catálogos y proyectos…";
  if (conArchivos && segundos < 3) frase = "Leyendo el archivo…";
  return (
    <div className="flex items-start gap-2.5 sm:gap-3" role="status">
      <Avatar className="mt-0.5 hidden sm:flex" />
      <div className="flex min-h-[2.5rem] items-center gap-2.5 rounded-2xl rounded-tl-md border bg-card px-4 py-2.5 shadow-[0_1px_3px_hsl(var(--marca-marino)/0.06)]">
        <span className="flex items-center gap-1" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-marca-acero motion-reduce:animate-none" style={{ animationDelay: `${i * 0.15 - 0.3}s` }} />
          ))}
        </span>
        <span className="text-[13px] text-muted-foreground">{frase}</span>
      </div>
    </div>
  );
}

/** Botón pequeño de debajo de una respuesta (copiar, reintentar). */
function AccionMensaje({ onClick, children, etiqueta }: { onClick: () => void; children: ReactNode; etiqueta?: string }) {
  return (
    <button type="button" onClick={onClick} aria-label={etiqueta} className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-9 pointer-coarse:px-2.5">
      {children}
    </button>
  );
}

let contador = 0;
const idPendiente = () => `p${Date.now().toString(36)}${(contador++).toString(36)}`;
const letrasDe = (ms: MensajeChat[]) => ms.reduce((n, m) => n + (m.adjuntos ?? []).reduce((k, a) => k + a.texto.length, 0), 0);

/**
 * Chat interno: pregunta por catálogos de proveedores, facturas y proyectos, con dictado por voz y archivos
 * (PDF, Excel, Word, fotos) que se leen aquí y entran en la conversación para compararlos con lo que hay en el
 * panel. Guarda cada conversación en el historial del usuario.
 */
export function ChatProyectos() {
  // Las facturas solo las consulta el super admin (09/12/2026); a los demás el chat les busca en catálogos y proyectos.
  const { isSuperAdmin: conFacturas } = useSuperAdmin();
  const [mensajes, setMensajes] = useState<MensajeChat[]>([]);
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState(false);
  const [actual, setActual] = useState<string | null>(null);
  const [lista, setLista] = useState<ResumenConversacion[]>([]);
  const [verHistorial, setVerHistorial] = useState(false);
  const [cargandoLista, setCargandoLista] = useState(true);
  const [avisoGuardar, setAvisoGuardar] = useState(false);
  const [pendientes, setPendientes] = useState<AdjuntoPendiente[]>([]);
  const [avisoCaja, setAvisoCaja] = useState<string | null>(null);
  const [ampliado, setAmpliado] = useState(false);
  const [soltando, setSoltando] = useState(false);
  const [copiado, setCopiado] = useState<number | null>(null);
  const [lejosDelFinal, setLejosDelFinal] = useState(false);
  const [raiz, setRaiz] = useState<HTMLDivElement | null>(null);
  const alto = useAlturaDisponible(raiz, ALTURA_MINIMA_CHAT);
  const caja = useRef<HTMLDivElement>(null);
  const refTexto = useRef<HTMLTextAreaElement>(null);
  const refArchivo = useRef<HTMLInputElement>(null);
  const cola = useRef<Promise<void>>(Promise.resolve());
  const quitados = useRef(new Set<string>());
  const pendientesAhora = useRef(pendientes);
  pendientesAhora.current = pendientes;
  const arrastres = useRef(0);
  const reducidoAMano = useRef(false);

  /** En el móvil el chat se abre a toda la pantalla en cuanto se usa (el hueco de la página se queda corto con el teclado). */
  const ampliarEnMovil = useCallback(() => {
    if (!reducidoAMano.current && typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)").matches) setAmpliado(true);
  }, []);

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
      // En pantallas anchas el historial es una columna y se queda abierto; en el móvil tapa el chat, así que se cierra.
      if (!window.matchMedia?.("(min-width: 768px)").matches) setVerHistorial(false);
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
    setAvisoCaja(null);
    refTexto.current?.focus();
  }

  // Al preguntar, abajo del todo; al llegar la respuesta, que se vea desde la pregunta (una respuesta larga no
  // se empieza a leer por el final). Se mueve solo la lista, no la página.
  useEffect(() => {
    const ultimo = mensajes[mensajes.length - 1];
    const lienzo = caja.current;
    if (!lienzo || !ultimo) return;
    const pregunta = !pensando && ultimo.rol === "asistente" ? lienzo.querySelector<HTMLElement>("[data-ultima-pregunta]") : null;
    lienzo.scrollTop = pregunta ? Math.max(0, pregunta.offsetTop - 12) : lienzo.scrollHeight;
  }, [mensajes, pensando]);

  function alDesplazar() {
    const lienzo = caja.current;
    if (lienzo) setLejosDelFinal(lienzo.scrollHeight - lienzo.scrollTop - lienzo.clientHeight > 240);
  }

  // A pantalla completa: Escape y el botón «atrás» del móvil la cierran, y la página de debajo no se mueve.
  useEffect(() => {
    if (!ampliado) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAmpliado(false);
    };
    const atras = () => setAmpliado(false);
    const antes = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.history.pushState({ ...(window.history.state ?? {}), chatAmpliado: true }, "");
    window.addEventListener("keydown", tecla);
    window.addEventListener("popstate", atras);
    return () => {
      document.body.style.overflow = antes;
      window.removeEventListener("keydown", tecla);
      window.removeEventListener("popstate", atras);
      // Si se ha cerrado con el botón o con Escape, sobra la entrada que se añadió al historial del navegador.
      if ((window.history.state as { chatAmpliado?: boolean } | null)?.chatAmpliado) window.history.back();
    };
  }, [ampliado]);

  const actualizarPendiente = useCallback((id: string, cambio: Partial<AdjuntoPendiente>) => {
    setPendientes((ps) => ps.map((p) => (p.id === id ? { ...p, ...cambio } : p)));
  }, []);

  /** Pone los archivos en la caja y los va leyendo de uno en uno. */
  function adjuntar(ficheros: File[]) {
    if (!ficheros.length) return;
    setAvisoCaja(null);
    ampliarEnMovil();
    const libres = Math.max(0, MAX_ADJUNTOS_MENSAJE - pendientesAhora.current.filter((p) => p.estado !== "error").length);
    if (ficheros.length > libres) setAvisoCaja(`Como mucho ${MAX_ADJUNTOS_MENSAJE} archivos por mensaje. Envía estos y sube los demás en el siguiente.`);
    const nuevos = ficheros.slice(0, libres).map((fichero) => {
      let tipo: TipoAdjunto | null = null;
      let error: string | undefined;
      try {
        tipo = tipoDeArchivo(fichero);
      } catch (e) {
        error = e instanceof Error ? e.message : "Ese archivo no se puede leer.";
      }
      const pendiente: AdjuntoPendiente = { id: idPendiente(), nombre: fichero.name || "archivo", tamano: fichero.size, tipo, estado: error ? "error" : "leyendo", error };
      return { fichero, pendiente };
    });
    if (!nuevos.length) return;
    setPendientes((ps) => [...ps, ...nuevos.map((n) => n.pendiente)]);
    for (const { fichero, pendiente } of nuevos) {
      if (pendiente.estado === "error") continue;
      cola.current = cola.current.then(async () => {
        if (quitados.current.has(pendiente.id)) return;
        try {
          const adjunto = await leerArchivo(fichero, {
            alAvance: (avance) => actualizarPendiente(pendiente.id, { avance }),
            cancelado: () => quitados.current.has(pendiente.id),
          });
          actualizarPendiente(pendiente.id, { estado: "listo", adjunto, avance: undefined });
        } catch (e) {
          actualizarPendiente(pendiente.id, { estado: "error", error: e instanceof ErrorArchivo ? e.message : "No se ha podido leer el archivo." });
        }
      });
    }
    refTexto.current?.focus();
  }

  function quitarPendiente(id: string) {
    quitados.current.add(id);
    setPendientes((ps) => ps.filter((p) => p.id !== id));
  }

  /** Pregunta a la IA con la conversación que se le pasa (termina en una pregunta del usuario) y guarda el resultado. */
  async function preguntar(historial: MensajeChat[]) {
    setPensando(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ respuesta: string; fuentes: FuenteChat[] }>("proyectos-chat", {
        body: {
          mensajes: historial.map((m) => ({
            rol: m.rol,
            texto: m.rol === "asistente" ? sinRefs(m.texto) : m.texto,
            ...(m.rol === "usuario" && m.adjuntos?.length ? { adjuntos: m.adjuntos.map(adjuntoParaEnviar) } : {}),
          })),
        },
      });
      if (error || !data?.respuesta) throw error ?? new Error("vacío");
      const respuesta: MensajeChat = { rol: "asistente", texto: data.respuesta, fuentes: data.fuentes ?? [], hora: new Date().toISOString() };
      setMensajes((m) => [...m, respuesta]);
      try {
        const primero = historial[0];
        const id = await guardarConversacion(actual, [...historial, respuesta], tituloConversacion(primero.texto || primero.adjuntos?.[0]?.nombre || ""));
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

  async function enviar(pregunta = texto) {
    const limpia = pregunta.trim();
    const adjuntos = pendientes.filter((p) => p.estado === "listo" && p.adjunto).map((p) => p.adjunto!);
    if (pensando || pendientes.some((p) => p.estado === "leyendo") || (!limpia && !adjuntos.length)) return;
    const previos = mensajes.filter((m) => !m.error);
    if (adjuntos.length && letrasDe(previos) + adjuntos.reduce((n, a) => n + a.texto.length, 0) > MAX_LETRAS_CONVERSACION) {
      setAvisoCaja("Esta conversación ya lleva demasiado texto de archivos para leerlos todos juntos. Pulsa «Nueva conversación» y sube ahí el archivo.");
      return;
    }
    ampliarEnMovil();
    const mio: MensajeChat = { rol: "usuario", texto: limpia, ...(adjuntos.length ? { adjuntos } : {}), hora: new Date().toISOString() };
    setMensajes([...previos, mio]);
    setTexto("");
    setPendientes((ps) => ps.filter((p) => p.estado === "error"));
    setAvisoCaja(null);
    await preguntar([...previos, mio]);
  }

  /** Vuelve a hacer la última pregunta (la que acabó en error). */
  function reintentar() {
    const previos = mensajes.filter((m) => !m.error);
    if (pensando || previos[previos.length - 1]?.rol !== "usuario") return;
    setMensajes(previos);
    void preguntar(previos);
  }

  async function copiar(indice: number, m: MensajeChat) {
    try {
      await navigator.clipboard.writeText(sinRefs(m.texto));
      setCopiado(indice);
      setTimeout(() => setCopiado((c) => (c === indice ? null : c)), 2000);
    } catch {
      /* sin permiso para el portapapeles */
    }
  }

  const conFicheros = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const arrastre = {
    onDragEnter: (e: DragEvent) => {
      if (!conFicheros(e)) return;
      e.preventDefault();
      arrastres.current++;
      setSoltando(true);
    },
    onDragOver: (e: DragEvent) => {
      if (conFicheros(e)) e.preventDefault();
    },
    onDragLeave: (e: DragEvent) => {
      if (!conFicheros(e)) return;
      arrastres.current = Math.max(0, arrastres.current - 1);
      if (!arrastres.current) setSoltando(false);
    },
    onDrop: (e: DragEvent) => {
      if (!conFicheros(e)) return;
      e.preventDefault();
      arrastres.current = 0;
      setSoltando(false);
      adjuntar(Array.from(e.dataTransfer.files));
    },
  };

  const vacio = mensajes.length === 0;
  const ultimaPregunta = mensajes.reduce((ultimo, m, i) => (m.rol === "usuario" ? i : ultimo), -1);
  const puedeCopiar = typeof navigator !== "undefined" && !!navigator.clipboard?.writeText;
  const hayArchivos = mensajes.some((m) => m.adjuntos?.length);

  return (
    <div
      ref={setRaiz}
      data-chat-proyectos=""
      {...arrastre}
      // A pantalla completa ocupa lo que se ve de verdad: con el teclado del móvil abierto, lo que queda por encima.
      style={ampliado ? { top: "var(--vv-top, 0px)", height: "var(--vv-h, 100dvh)" } : alto ? { height: alto } : undefined}
      className={cn(
        "flex flex-col overflow-hidden bg-card",
        ampliado
          ? "fixed inset-x-0 z-50 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)]"
          : "relative h-[calc(100dvh-16.5rem)] min-h-[27.5rem] rounded-xl border shadow-[var(--shadow-sm)]",
      )}
    >
      {/* Cabecera */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b bg-card py-2 pl-3 pr-1.5 sm:gap-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="relative shrink-0">
            <Avatar className="h-9 w-9" />
            <span className="absolute -bottom-px -right-px h-2.5 w-2.5 rounded-full border-2 border-card bg-emerald-500" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-titulo text-[15px] font-semibold leading-tight">
              Asistente<span className="hidden xs:inline"> de Cristalería BV</span>
            </p>
            <p className="truncate text-[12px] leading-tight text-muted-foreground">
              <span className="sm:hidden">{conFacturas ? "Facturas, catálogos y proyectos" : "Catálogos y proyectos"}</span>
              <span className="hidden sm:inline">{conFacturas ? "Pregunta por catálogos, facturas y proyectos" : "Pregunta por los catálogos de los proveedores y los proyectos"}</span>
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center sm:gap-0.5">
          <Button
            size="sm"
            variant={verHistorial ? "secondary" : "ghost"}
            className="relative px-2.5 pointer-coarse:px-3"
            aria-expanded={verHistorial}
            aria-label={`Historial${lista.length > 0 ? ` (${lista.length})` : ""}`}
            title="Conversaciones anteriores"
            onClick={() => setVerHistorial((v) => !v)}
          >
            <History aria-hidden="true" />
            <span className="hidden lg:inline">Historial</span>
            {lista.length > 0 && (
              <span className="absolute right-0.5 top-1 min-w-4 rounded-full bg-marca-marino px-1 text-center text-[10px] font-semibold leading-4 tabular-nums text-white lg:static lg:min-w-5 lg:bg-secondary lg:text-[11px] lg:leading-5 lg:text-secondary-foreground" aria-hidden="true">
                {lista.length}
              </span>
            )}
          </Button>
          {!vacio && (
            <Button size="sm" variant="ghost" className="px-2.5 pointer-coarse:px-3" disabled={pensando} aria-label="Nueva conversación" title="Empezar una conversación nueva" onClick={nueva}>
              <Plus aria-hidden="true" />
              <span className="hidden lg:inline">Nueva</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="px-2.5 pointer-coarse:px-3"
            aria-label={ampliado ? "Reducir el chat" : "Ampliar el chat a toda la pantalla"}
            title={ampliado ? "Reducir (Esc)" : "Ampliar a toda la pantalla"}
            aria-pressed={ampliado}
            onClick={() => {
              reducidoAMano.current = ampliado;
              setAmpliado(!ampliado);
            }}
          >
            {ampliado ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1">
        {/* Historial: columna en pantallas anchas; en el móvil ocupa todo el chat. */}
        {verHistorial && (
          <aside className="absolute inset-0 z-20 bg-card md:static md:z-auto md:w-72 md:shrink-0 md:border-r" aria-label="Historial">
            <Historial lista={lista} actual={actual} cargando={cargandoLista} onAbrir={(id) => void abrir(id)} onBorrar={(id) => void borrar(id)} onCerrar={() => setVerHistorial(false)} />
          </aside>
        )}

        <div className="relative flex min-w-0 flex-1 flex-col bg-background">
          {/* Conversación */}
          <div className="relative min-h-0 flex-1">
          <div ref={caja} onScroll={alDesplazar} className="relative h-full overflow-y-auto overscroll-contain scroll-smooth px-3 py-4 motion-reduce:scroll-auto sm:px-5" aria-live="polite">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
              {vacio && (
                <div className="flex flex-col items-center gap-4 pb-1 pt-1 text-center sm:pt-3">
                  <Avatar className="h-12 w-12 shadow-[var(--shadow-sm)]" />
                  <div className="space-y-1">
                    <p className="font-titulo text-xl font-semibold tracking-tight sm:text-2xl" role="heading" aria-level={2}>¿En qué te ayudo?</p>
                    <p className="mx-auto max-w-xl text-sm leading-relaxed text-muted-foreground [text-wrap:balance]">
                      {conFacturas ? "Busco en las facturas, en los catálogos de los proveedores y en los proyectos." : "Busco en los catálogos de los proveedores y en los proyectos."}
                      <span className="hidden sm:inline"> También puedes dictarme la pregunta o subir un archivo para compararlo con lo que ya tenemos.</span>
                    </p>
                  </div>
                  <ul className="grid w-full gap-2 text-left sm:grid-cols-2" aria-label="Ideas para empezar">
                    {sugerenciasChat(conFacturas).map((s) => (
                      <li key={s.texto} className="min-w-0">
                        <button
                          type="button"
                          onClick={() => (s.adjuntar ? refArchivo.current?.click() : void enviar(s.texto))}
                          className="group flex h-full w-full items-start gap-3 rounded-xl border bg-card px-3 py-2.5 text-left shadow-[0_1px_2px_hsl(var(--marca-marino)/0.04)] transition-[border-color,box-shadow,transform] hover:border-marca-marino/35 hover:shadow-[var(--shadow-sm)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]"
                        >
                          <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", s.adjuntar ? "bg-marca-crema text-marca-marino" : "bg-secondary text-secondary-foreground")} aria-hidden="true">
                            <s.icono className="h-4 w-4" />
                          </span>
                          <span className="min-w-0">
                            <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{s.tema}</span>
                            <span className="block text-sm leading-snug">{s.texto}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {mensajes.map((m, i) =>
                m.rol === "usuario" ? (
                  <div key={i} className="flex flex-col items-end gap-1" data-ultima-pregunta={i === ultimaPregunta ? "" : undefined}>
                    <div className="max-w-[88%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2.5 text-[15px] leading-relaxed text-primary-foreground shadow-[0_1px_3px_hsl(var(--marca-marino)/0.18)] sm:max-w-[78%]">
                      {m.adjuntos?.length ? <AdjuntosDeMensaje adjuntos={m.adjuntos} /> : null}
                      {m.texto && <p className={cn("whitespace-pre-wrap [overflow-wrap:anywhere]", m.adjuntos?.length && "mt-2")}>{m.texto}</p>}
                    </div>
                    {m.hora && <time dateTime={m.hora} className="px-1 text-[11px] text-muted-foreground">{horaDeMensaje(m.hora)}</time>}
                  </div>
                ) : (
                  <div key={i} className="flex items-start gap-2.5 sm:gap-3">
                    <Avatar className="mt-0.5 hidden sm:flex" />
                    <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                      {m.error ? (
                        <div className="flex max-w-full items-start gap-2 rounded-2xl rounded-tl-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.texto}</p>
                        </div>
                      ) : (
                        <div className="w-fit max-w-full rounded-2xl rounded-tl-md border bg-card px-3.5 py-3 text-[15px] sm:px-4 leading-relaxed shadow-[0_1px_3px_hsl(var(--marca-marino)/0.06)]">
                          <RespuestaAsistente m={m} />
                        </div>
                      )}
                      <div className="flex min-h-7 items-center gap-1 px-0.5">
                        {m.error && i === mensajes.length - 1 && !pensando && (
                          <AccionMensaje onClick={reintentar}><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />Reintentar</AccionMensaje>
                        )}
                        {!m.error && puedeCopiar && (
                          <AccionMensaje onClick={() => void copiar(i, m)} etiqueta={copiado === i ? "Respuesta copiada" : "Copiar la respuesta"}>
                            {copiado === i ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                            {copiado === i ? "Copiada" : "Copiar"}
                          </AccionMensaje>
                        )}
                        {m.hora && <time dateTime={m.hora} className="px-1 text-[11px] text-muted-foreground">{horaDeMensaje(m.hora)}</time>}
                      </div>
                    </div>
                  </div>
                ),
              )}
              {pensando && <Escribiendo conArchivos={hayArchivos} conFacturas={conFacturas} />}
            </div>
          </div>

          {lejosDelFinal && !vacio && (
            <button
              type="button"
              onClick={() => {
                const lienzo = caja.current;
                if (lienzo) lienzo.scrollTop = lienzo.scrollHeight;
              }}
              aria-label="Ir al final de la conversación"
              className="absolute bottom-3 right-4 z-10 flex h-9 w-9 items-center justify-center rounded-full border bg-card text-marca-acero shadow-[var(--shadow-sm)] hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:w-11"
            >
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          </div>

          {/* Hueco de escribir */}
          <div className="shrink-0 px-3 pb-2 pt-1 sm:px-5">
            <ChatCajaEscribir
              texto={texto}
              alCambiar={setTexto}
              alEnviar={() => void enviar()}
              ocupado={pensando}
              pendientes={pendientes}
              alQuitar={quitarPendiente}
              alAdjuntar={adjuntar}
              aviso={avisoCaja}
              alAvisar={setAvisoCaja}
              alEnfocar={ampliarEnMovil}
              refTexto={refTexto}
              refArchivo={refArchivo}
            />
            {avisoGuardar && <p className="mx-auto mt-1.5 max-w-3xl px-1 text-center text-[11px] text-amber-700 dark:text-amber-400">No se ha podido guardar o abrir el historial; la conversación sigue aquí.</p>}
            <p className="mx-auto mt-1.5 max-w-3xl px-1 text-center text-[11px] leading-snug text-muted-foreground">
              La IA puede equivocarse: comprueba referencias, medidas e importes en el documento original antes de pedir.
            </p>
          </div>
        </div>
      </div>

      {soltando && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-marca-marino/10 p-4 backdrop-blur-[2px]" aria-hidden="true">
          <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-marca-marino/50 bg-card px-8 py-6 text-center shadow-[var(--shadow-lg)]">
            <Upload className="h-7 w-7 text-marca-marino dark:text-marca-crema" />
            <p className="font-titulo text-base font-semibold">Suelta aquí el archivo</p>
            <p className="text-[13px] text-muted-foreground">PDF, Excel, Word, CSV o una foto</p>
          </div>
        </div>
      )}
    </div>
  );
}
