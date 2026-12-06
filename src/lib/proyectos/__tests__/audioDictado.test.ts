// @vitest-environment node
// Audio del dictado: mezcla a mono, cambio de frecuencia, volumen y el fichero WAV que se envía a transcribir.
import { describe, expect, it } from "vitest";
import { aMono, FRECUENCIA_DICTADO, motivoSinMicro, normalizar, picoDe, reloj, remuestrear, wavDePcm } from "../audioDictado";

describe("audio del dictado", () => {
  it("mezcla los canales y mide el pico", () => {
    const mono = aMono([new Float32Array([1, 0, -0.5]), new Float32Array([0, 0, 0.5])]);
    expect([...mono]).toEqual([0.5, 0, 0]);
    const solo = new Float32Array([0.1, -0.4]);
    expect(aMono([solo])).toBe(solo);
    expect(picoDe(solo)).toBeCloseTo(0.4);
    expect(picoDe(new Float32Array(0))).toBe(0);
  });

  it("baja de 48 kHz a 16 kHz promediando y deja igual lo que ya está a 16 kHz", () => {
    const a48 = new Float32Array([0, 0.3, 0.6, 1, 1, 1, -1, -1, -1]);
    const a16 = remuestrear(a48, 48_000, 16_000);
    expect(a16).toHaveLength(3);
    expect(a16[0]).toBeCloseTo(0.3);
    expect(a16[1]).toBeCloseTo(1);
    expect(a16[2]).toBeCloseTo(-1);
    expect(remuestrear(a48, 16_000, 16_000)).toBe(a48);
    expect(remuestrear(new Float32Array([0, 1]), 8_000, 16_000)).toHaveLength(4);
    expect(remuestrear(new Float32Array(44_100), 44_100, 16_000)).toHaveLength(16_000);
  });

  it("sube las grabaciones flojas (sin pasarse) y no toca las que suenan bien", () => {
    const floja = new Float32Array([0.1, -0.2]);
    expect(picoDe(normalizar(floja))).toBeCloseTo(0.9);
    expect(picoDe(normalizar(new Float32Array([0.01, -0.02])))).toBeCloseTo(0.16); // como mucho ×8
    const buena = new Float32Array([0.6, -0.7]);
    expect(normalizar(buena)).toBe(buena);
    const silencio = new Float32Array(4);
    expect(normalizar(silencio)).toBe(silencio);
  });

  it("escribe un WAV mono de 16 bits bien formado", () => {
    const wav = wavDePcm(new Float32Array([0, 1, -1, 0.5, 2]));
    const v = new DataView(wav.buffer);
    const ascii = (i: number, n: number) => String.fromCharCode(...wav.subarray(i, i + n));
    expect(wav).toHaveLength(44 + 10);
    expect([ascii(0, 4), ascii(8, 4), ascii(12, 4), ascii(36, 4)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(v.getUint32(4, true)).toBe(36 + 10);
    expect([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint32(28, true), v.getUint16(32, true), v.getUint16(34, true)]).toEqual([1, 1, FRECUENCIA_DICTADO, 32_000, 2, 16]);
    expect(v.getUint32(40, true)).toBe(10);
    expect([0, 1, 2, 3, 4].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 16384, 32767]);
  });

  it("explica por qué no hay micrófono y pinta el reloj", () => {
    expect(motivoSinMicro({ name: "NotAllowedError" })).toMatch(/no tiene permiso para usar el micrófono/);
    expect(motivoSinMicro({ name: "NotFoundError" })).toMatch(/No se ha encontrado ningún micrófono/);
    expect(motivoSinMicro({ name: "NotReadableError" })).toMatch(/otra aplicación/);
    expect(motivoSinMicro(new Error("raro"))).toBe("No se ha podido usar el micrófono.");
    expect([reloj(0), reloj(7.9), reloj(92), reloj(120)]).toEqual(["0:00", "0:07", "1:32", "2:00"]);
  });
});
