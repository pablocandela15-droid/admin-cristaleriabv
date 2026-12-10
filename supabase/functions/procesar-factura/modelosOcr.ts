// ============================================================================
//  Modelos del OCR con el reparto de IA aplicado (10-dic-2026)
// ----------------------------------------------------------------------------
//  Lo comparten procesar-factura (camino síncrono) y ocr-trabajo (piezas en
//  segundo plano). Orden de mando, como siempre:
//    1. ia_modelo_funcion (Super Admin › Servicios › Modelos): «procesar-factura»
//       hace de OCR_MODELO y «ocr-trabajo» de OCR_MODELO_PIEZAS.
//    2. Sin modelo en la tabla: el de Claude del reparto (_shared/ia/modelos.ts)
//       si existe ANTHROPIC_API_KEY; si no, los secretos OCR_MODELO* o el de
//       OpenAI por defecto, como antes.
//  Con Claude de principal, el modelo de OpenAI de siempre queda de respaldo
//  (config.respaldo) mientras su clave exista. El resto (detail, techos,
//  esquema) lo sigue decidiendo modelo.ts.
// ============================================================================

import { configModeloIA, type OpcionesModeloIA } from "../_shared/ia/modelos.ts";
import { type ConfigModelo, configModelo } from "./modelo.ts";

export type EnvModeloOcr = Parameters<typeof configModelo>[0];

export async function configuracionesOcr(
  envModelo: EnvModeloOcr,
  opciones: Pick<OpcionesModeloIA, "cliente" | "env">,
): Promise<{ unico: ConfigModelo; piezas: ConfigModelo }> {
  const op = { ...opciones, proceso: "ocr" as const };
  const [unico, piezas] = await Promise.all([
    configModeloIA("procesar-factura", configModelo(envModelo, "unico").modelo, op),
    configModeloIA("ocr-trabajo", configModelo(envModelo, "piezas").modelo, op),
  ]);
  const env = { ...envModelo, OCR_MODELO: unico.modelo, OCR_MODELO_PIEZAS: piezas.modelo };
  return {
    unico: { ...configModelo(env, "unico"), respaldo: unico.respaldo },
    piezas: { ...configModelo(env, "piezas"), respaldo: piezas.respaldo },
  };
}
