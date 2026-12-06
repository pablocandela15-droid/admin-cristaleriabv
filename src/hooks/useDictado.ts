import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { motivoSinMicro, PICO_SILENCIO, prepararAudio } from "@/lib/proyectos/audioDictado";

/**
 * Dictado por voz del chat de Proyectos: graba con el micrófono, enseña el volumen mientras se habla y, al
 * terminar, pasa lo grabado a texto (función «proyectos-chat», acción «transcribir»).
 *
 *   reposo → pidiendo (permiso del micrófono) → grabando → transcribiendo → reposo
 *
 * El audio no se guarda en ningún sitio: se transcribe y se tira.
 */
export type EstadoDictado = "reposo" | "pidiendo" | "grabando" | "transcribiendo";

/** Tope de una grabación: al llegar se para sola y se transcribe. */
export const MAX_SEGUNDOS_DICTADO = 120;
/** Barras del medidor de volumen (las más recientes a la derecha). */
export const BARRAS_DICTADO = 32;

const FORMATOS = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

const aBase64 = (blob: Blob) =>
  new Promise<string>((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => ok(String(lector.result).replace(/^data:[^,]*,/, ""));
    lector.onerror = () => mal(new Error("No se ha podido leer el audio."));
    lector.readAsDataURL(blob);
  });

async function motivoDeLaFuncion(error: unknown): Promise<string | null> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const cuerpo = await ctx.json();
      if (typeof cuerpo?.error === "string") return cuerpo.error;
    } catch {
      /* sin cuerpo */
    }
  }
  return null;
}

/** ¿Este navegador puede grabar del micrófono? (hace falta https). */
export function dictadoDisponible(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder !== "undefined";
}

interface Grabacion {
  grabadora: MediaRecorder;
  flujo: MediaStream;
  contexto: AudioContext | null;
  trozos: Blob[];
  inicio: number;
  raf: number;
  reloj: ReturnType<typeof setInterval> | null;
  /** Al parar: true = pasar a texto; false = tirar lo grabado. */
  transcribir: boolean;
}

export function useDictado({ alTexto, alError }: { alTexto: (texto: string) => void; alError: (mensaje: string) => void }) {
  const [estado, setEstado] = useState<EstadoDictado>("reposo");
  const [segundos, setSegundos] = useState(0);
  const [niveles, setNiveles] = useState<number[]>([]);
  const grabacion = useRef<Grabacion | null>(null);
  const montado = useRef(true);
  const avisos = useRef({ alTexto, alError });
  avisos.current = { alTexto, alError };

  /** Suelta el micrófono y para los relojes. */
  const soltar = useCallback((g: Grabacion) => {
    if (g.raf) cancelAnimationFrame(g.raf);
    if (g.reloj) clearInterval(g.reloj);
    g.flujo.getTracks().forEach((pista) => pista.stop());
    void g.contexto?.close().catch(() => {});
  }, []);

  const procesar = useCallback(async (g: Grabacion) => {
    const duracion = (Date.now() - g.inicio) / 1000;
    const grabado = new Blob(g.trozos, { type: g.grabadora.mimeType || g.trozos[0]?.type || "audio/webm" });
    try {
      if (duracion < 0.6 || grabado.size < 800) throw new Error("Ha sido muy corto. Pulsa el micrófono, habla con calma y pulsa «Listo» al terminar.");
      let audio: Blob = grabado;
      try {
        const preparado = await prepararAudio(grabado);
        if (preparado.pico < PICO_SILENCIO) throw Object.assign(new Error("No se ha oído nada. Comprueba que el micrófono no está silenciado y habla más cerca."), { silencio: true });
        audio = preparado.wav;
      } catch (e) {
        if ((e as { silencio?: boolean }).silencio) throw e;
        // El navegador no sabe convertir su propia grabación: se envía tal cual.
      }
      const { data, error } = await supabase.functions.invoke<{ texto: string }>("proyectos-chat", {
        body: { accion: "transcribir", audio: await aBase64(audio), tipo: (audio.type || "audio/webm").split(";")[0] },
      });
      if (error || typeof data?.texto !== "string") throw new Error((await motivoDeLaFuncion(error)) ?? "No se ha podido pasar la voz a texto. Prueba otra vez en un momento.");
      if (!data.texto.trim()) throw new Error("No se ha entendido nada. Prueba otra vez, hablando un poco más cerca del micrófono.");
      if (montado.current) avisos.current.alTexto(data.texto.trim());
    } catch (e) {
      if (montado.current) avisos.current.alError(e instanceof Error ? e.message : "No se ha podido pasar la voz a texto.");
    } finally {
      if (montado.current) setEstado("reposo");
    }
  }, []);

  const empezar = useCallback(async () => {
    if (grabacion.current || estado !== "reposo") return;
    if (!dictadoDisponible()) {
      avisos.current.alError("Este navegador no deja grabar con el micrófono.");
      return;
    }
    setEstado("pidiendo");
    let flujo: MediaStream;
    try {
      flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      if (montado.current) {
        setEstado("reposo");
        avisos.current.alError(motivoSinMicro(e));
      }
      return;
    }
    if (!montado.current) {
      flujo.getTracks().forEach((pista) => pista.stop());
      return;
    }
    let grabadora: MediaRecorder;
    try {
      const formato = FORMATOS.find((f) => typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(f));
      grabadora = new MediaRecorder(flujo, formato ? { mimeType: formato, audioBitsPerSecond: 64_000 } : undefined);
    } catch {
      flujo.getTracks().forEach((pista) => pista.stop());
      setEstado("reposo");
      avisos.current.alError("Este navegador no deja grabar con el micrófono.");
      return;
    }
    const g: Grabacion = { grabadora, flujo, contexto: null, trozos: [], inicio: Date.now(), raf: 0, reloj: null, transcribir: false };
    grabacion.current = g;
    grabadora.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) g.trozos.push(ev.data);
    };
    grabadora.onstop = () => {
      soltar(g);
      if (grabacion.current === g) grabacion.current = null;
      if (!montado.current) return;
      setNiveles([]);
      if (g.transcribir) {
        setEstado("transcribiendo");
        void procesar(g);
      } else {
        setEstado("reposo");
      }
    };
    grabadora.onerror = () => {
      g.transcribir = false;
      try {
        if (grabadora.state !== "inactive") grabadora.stop();
      } catch {
        /* ya parada */
      }
      if (montado.current) avisos.current.alError("La grabación se ha cortado. Prueba otra vez.");
    };

    // Medidor de volumen: solo es para enseñarlo; si el navegador no deja, se graba igual.
    try {
      const Contexto = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Contexto) {
        const contexto = new Contexto();
        g.contexto = contexto;
        void contexto.resume?.().catch(() => {});
        const analizador = contexto.createAnalyser();
        analizador.fftSize = 512;
        contexto.createMediaStreamSource(flujo).connect(analizador);
        const muestras = new Uint8Array(analizador.fftSize);
        let ultimo = 0;
        let pico = 0;
        const medir = (ahora: number) => {
          analizador.getByteTimeDomainData(muestras);
          for (let i = 0; i < muestras.length; i++) pico = Math.max(pico, Math.abs(muestras[i] - 128) / 128);
          if (ahora - ultimo >= 90) {
            ultimo = ahora;
            // Curva suave: la voz normal (0,05 a 0,3) ocupa casi toda la altura.
            const altura = Math.min(1, Math.sqrt(pico) * 1.6);
            pico = 0;
            if (montado.current) setNiveles((n) => [...n.slice(-(BARRAS_DICTADO - 1)), altura]);
          }
          g.raf = requestAnimationFrame(medir);
        };
        g.raf = requestAnimationFrame(medir);
      }
    } catch {
      /* sin medidor */
    }

    setSegundos(0);
    setNiveles([]);
    g.inicio = Date.now();
    g.reloj = setInterval(() => {
      const van = (Date.now() - g.inicio) / 1000;
      if (montado.current) setSegundos(Math.floor(van));
      if (van >= MAX_SEGUNDOS_DICTADO && grabadora.state !== "inactive") {
        g.transcribir = true;
        grabadora.stop();
      }
    }, 250);
    try {
      grabadora.start();
      setEstado("grabando");
    } catch {
      soltar(g);
      grabacion.current = null;
      setEstado("reposo");
      avisos.current.alError("No se ha podido empezar a grabar.");
    }
  }, [estado, procesar, soltar]);

  const parar = useCallback((transcribir: boolean) => {
    const g = grabacion.current;
    if (!g) return;
    g.transcribir = transcribir;
    try {
      if (g.grabadora.state !== "inactive") g.grabadora.stop();
    } catch {
      soltar(g);
      grabacion.current = null;
      setEstado("reposo");
    }
  }, [soltar]);

  /** Para y pasa lo grabado a texto. */
  const terminar = useCallback(() => parar(true), [parar]);
  /** Para y tira lo grabado. */
  const cancelar = useCallback(() => parar(false), [parar]);

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      const g = grabacion.current;
      if (g) {
        g.transcribir = false;
        try {
          if (g.grabadora.state !== "inactive") g.grabadora.stop();
        } catch {
          /* ya parada */
        }
        soltar(g);
        grabacion.current = null;
      }
    };
  }, [soltar]);

  return { estado, segundos, niveles, disponible: dictadoDisponible(), empezar, terminar, cancelar };
}
