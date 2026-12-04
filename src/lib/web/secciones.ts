// ============================================================================
//  Web: secciones que se pueden apagar desde el panel (sin React)
// ----------------------------------------------------------------------------
//  Bloque 'secciones' de web_contenido. La web enseña cada sección salvo que
//  valga false: sin fila, o con un valor raro, todo sale como siempre.
//    · chat:         el botón flotante del asistente (Web › Asistente);
//    · presupuestos: la calculadora (/presupuesto), su enlace del menú, los
//                    botones que llevan a ella y la banda de la portada.
// ============================================================================

export type SeccionWeb = "chat" | "presupuestos";
export type SeccionesWeb = Record<SeccionWeb, boolean>;

export const SECCIONES_POR_DEFECTO: SeccionesWeb = { chat: true, presupuestos: true };

/** Lee el bloque tal como viene de la base: solo un false explícito apaga una sección. */
export function leerSecciones(valor: unknown): SeccionesWeb {
  const v = valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : {};
  return { chat: v.chat !== false, presupuestos: v.presupuestos !== false };
}

export const TEXTO_SECCION: Record<SeccionWeb, { titulo: string; encendida: string; apagada: string; aviso: (on: boolean) => string }> = {
  chat: {
    titulo: "Botón del chat en la web",
    encendida: "Se ve el botón del asistente abajo a la derecha de la web.",
    apagada: "Apagado: la web no enseña el botón del chat.",
    aviso: (on) => (on ? "Botón del chat encendido" : "Botón del chat apagado"),
  },
  presupuestos: {
    titulo: "Sección de presupuestos en la web",
    encendida: "La web enseña la calculadora de presupuestos, su enlace en el menú y los botones que llevan a ella.",
    apagada: "Apagada: la web no enseña la calculadora ni sus enlaces, y quien entre en /presupuesto va a Contacto.",
    aviso: (on) => (on ? "Sección de presupuestos encendida" : "Sección de presupuestos apagada"),
  },
};
