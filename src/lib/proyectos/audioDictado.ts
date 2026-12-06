// ============================================================================
//  Audio del dictado por voz del chat de Proyectos (06/12/2026)
// ----------------------------------------------------------------------------
//  Cada navegador graba en un formato distinto (Chrome y Firefox en WebM/Opus,
//  Safari y el iPhone en MP4/AAC). Para que la transcripción no dependa de eso,
//  lo grabado se pasa aquí a WAV mono de 16 kHz y 16 bits —lo que mejor entiende
//  cualquier modelo de voz y unos 32 KB por segundo— antes de enviarlo.
//  De paso se mide el volumen: si solo hay silencio no se envía nada.
// ============================================================================

export const FRECUENCIA_DICTADO = 16_000;
/** Por debajo de este pico (0 a 1) lo grabado es silencio o ruido de fondo. */
export const PICO_SILENCIO = 0.012;

/** Mezcla los canales en uno (media). */
export function aMono(canales: Float32Array[]): Float32Array {
  if (canales.length === 1) return canales[0];
  const n = canales[0]?.length ?? 0;
  const mono = new Float32Array(n);
  for (const canal of canales) for (let i = 0; i < n; i++) mono[i] += canal[i] / canales.length;
  return mono;
}

/** Cambia la frecuencia de muestreo. Al bajar, promedia cada tramo (quita lo agudo que haría ruido); al subir, interpola. */
export function remuestrear(muestras: Float32Array, de: number, a: number): Float32Array {
  if (de === a || !muestras.length) return muestras;
  const razon = de / a;
  const n = Math.max(1, Math.round(muestras.length / razon));
  const salida = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const desde = i * razon;
    if (razon > 1) {
      const fin = Math.min(muestras.length, Math.max(Math.floor(desde) + 1, Math.floor(desde + razon)));
      let suma = 0;
      for (let j = Math.floor(desde); j < fin; j++) suma += muestras[j];
      salida[i] = suma / (fin - Math.floor(desde));
    } else {
      const j = Math.min(muestras.length - 1, Math.floor(desde));
      const k = Math.min(muestras.length - 1, j + 1);
      salida[i] = muestras[j] + (muestras[k] - muestras[j]) * (desde - j);
    }
  }
  return salida;
}

/** Pico de volumen (0 a 1). */
export function picoDe(muestras: Float32Array): number {
  let pico = 0;
  for (let i = 0; i < muestras.length; i++) {
    const v = Math.abs(muestras[i]);
    if (v > pico) pico = v;
  }
  return pico;
}

/** Sube el volumen de una grabación floja (hasta ×8) para que el pico quede en 0,9. No toca las que ya suenan bien. */
export function normalizar(muestras: Float32Array, pico = picoDe(muestras)): Float32Array {
  if (pico <= 0 || pico >= 0.5) return muestras;
  const ganancia = Math.min(8, 0.9 / pico);
  const salida = new Float32Array(muestras.length);
  for (let i = 0; i < muestras.length; i++) salida[i] = muestras[i] * ganancia;
  return salida;
}

/** Fichero WAV (PCM de 16 bits, mono) con esas muestras. */
export function wavDePcm(muestras: Float32Array, frecuencia = FRECUENCIA_DICTADO): Uint8Array {
  const bytes = new Uint8Array(44 + muestras.length * 2);
  const v = new DataView(bytes.buffer);
  const ascii = (pos: number, t: string) => {
    for (let i = 0; i < t.length; i++) bytes[pos + i] = t.charCodeAt(i);
  };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + muestras.length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true); // tamaño del bloque de formato
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // un canal
  v.setUint32(24, frecuencia, true);
  v.setUint32(28, frecuencia * 2, true); // bytes por segundo
  v.setUint16(32, 2, true); // bytes por muestra
  v.setUint16(34, 16, true); // bits por muestra
  ascii(36, "data");
  v.setUint32(40, muestras.length * 2, true);
  for (let i = 0; i < muestras.length; i++) {
    const m = Math.max(-1, Math.min(1, muestras[i]));
    v.setInt16(44 + i * 2, Math.round(m < 0 ? m * 0x8000 : m * 0x7fff), true);
  }
  return bytes;
}

type ContextoAudio = { decodeAudioData: BaseAudioContext["decodeAudioData"]; close?: () => Promise<void> };

/** Descodifica con la forma antigua (callbacks) y la nueva (promesa) de `decodeAudioData`: Safari viejo solo tiene la primera. */
function descodificar(ctx: ContextoAudio, datos: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((ok, mal) => {
    try {
      const promesa = ctx.decodeAudioData(datos, ok, mal) as Promise<AudioBuffer> | undefined;
      if (promesa && typeof promesa.then === "function") promesa.then(ok, mal);
    } catch (e) {
      mal(e);
    }
  });
}

export interface AudioPreparado {
  /** WAV mono de 16 kHz. */
  wav: Blob;
  segundos: number;
  /** Pico de volumen de lo grabado, 0 a 1 (antes de subirlo). */
  pico: number;
}

/**
 * Pasa una grabación del navegador (WebM, MP4, OGG…) a WAV mono de 16 kHz. Lanza si el navegador no sabe
 * descodificarla: el llamador envía entonces la grabación tal cual.
 */
export async function prepararAudio(grabacion: Blob): Promise<AudioPreparado> {
  const ventana = window as unknown as {
    AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext;
    OfflineAudioContext?: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext;
  };
  const datos = await grabacion.arrayBuffer();
  let audio: AudioBuffer | null = null;
  // Un contexto «offline» a 16 kHz ya entrega el audio en esa frecuencia y no necesita permiso para sonar.
  const Offline = ventana.OfflineAudioContext ?? ventana.webkitOfflineAudioContext;
  if (Offline) {
    try {
      audio = await descodificar(new Offline(1, FRECUENCIA_DICTADO, FRECUENCIA_DICTADO), datos.slice(0));
    } catch {
      audio = null;
    }
  }
  if (!audio) {
    const Contexto = ventana.AudioContext ?? ventana.webkitAudioContext;
    if (!Contexto) throw new Error("Sin Web Audio");
    const ctx = new Contexto();
    try {
      audio = await descodificar(ctx, datos.slice(0));
    } finally {
      void ctx.close?.().catch(() => {});
    }
  }
  const canales = Array.from({ length: audio.numberOfChannels }, (_, i) => audio!.getChannelData(i));
  const mono = remuestrear(aMono(canales), audio.sampleRate, FRECUENCIA_DICTADO);
  const pico = picoDe(mono);
  const wav = wavDePcm(normalizar(mono, pico));
  return { wav: new Blob([wav], { type: "audio/wav" }), segundos: mono.length / FRECUENCIA_DICTADO, pico };
}

/** Explica en cristiano por qué no se puede usar el micrófono. */
export function motivoSinMicro(e: unknown): string {
  const nombre = (e as { name?: string } | null)?.name ?? "";
  if (nombre === "NotAllowedError" || nombre === "SecurityError" || nombre === "PermissionDeniedError") {
    return "El navegador no tiene permiso para usar el micrófono. Pulsa el candado de la barra de direcciones, permite el micrófono y prueba otra vez.";
  }
  if (nombre === "NotFoundError" || nombre === "DevicesNotFoundError" || nombre === "OverconstrainedError") return "No se ha encontrado ningún micrófono en este dispositivo.";
  if (nombre === "NotReadableError" || nombre === "TrackStartError" || nombre === "AbortError") return "El micrófono lo está usando otra aplicación o no responde. Ciérrala y prueba otra vez.";
  return "No se ha podido usar el micrófono.";
}

/** «0:07», «1:32». */
export const reloj = (segundos: number) => `${Math.floor(segundos / 60)}:${String(Math.floor(segundos % 60)).padStart(2, "0")}`;
