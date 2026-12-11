import { useEffect } from "react";
import { toast } from "sonner";
import { EVENTO_ACTIVIDAD_VENTAS, bloquearCandado, cargarEstadoCandado, latidoCandado, useCandadoVentas } from "@/lib/candadoVentas";

/** Cada cuánto, como mucho, se avisa al servidor de que hay alguien usando el panel. */
const CADA_LATIDO_MS = 30_000;
const CADA_REVISION_MS = 10_000;
const ACTIVIDAD = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

/**
 * Cierre automático de «Ventas» (FactuGlass y ContaGlass). Mientras está abierto con contraseña:
 *  · cualquier uso del panel (ratón, teclado, dedo) cuenta como actividad y se le dice al servidor («latido»);
 *  · una importación en marcha también cuenta (avisarActividadVentas): no se corta a medias;
 *  · pasados los minutos configurados sin tocar nada, se cierra y queda apuntado como cierre automático.
 * El servidor lleva su propia cuenta: si el navegador se cierra o el equipo se duerme, allí caduca igual.
 * Se monta una vez, en el menú lateral del panel.
 */
export function useCierreAutomaticoVentas(): void {
  const { hayClave, abierto, minutos } = useCandadoVentas();
  const vigilar = hayClave && abierto;

  useEffect(() => {
    if (!vigilar) return;
    // Medio minuto antes que el servidor: el último latido puede llevar hasta 30 s de retraso.
    const limite = Math.max(60_000, minutos * 60_000 - CADA_LATIDO_MS);
    let ultima = Date.now();
    let ultimoLatido = 0;
    let cerrando = false;
    let vivo = true;

    const latir = () => {
      ultimoLatido = Date.now();
      void latidoCandado().then((sigue) => {
        if (vivo && sigue === false) void cargarEstadoCandado();
      });
    };
    const actividad = () => {
      ultima = Date.now();
      if (ultima - ultimoLatido >= CADA_LATIDO_MS) latir();
    };
    const revisar = async () => {
      if (cerrando || Date.now() - ultima < limite) return;
      cerrando = true;
      // En otra pestaña pueden haber seguido trabajando: manda lo que diga el servidor.
      const e = await cargarEstadoCandado();
      if (!vivo) return;
      if (e.abierto && e.caduca && new Date(e.caduca).getTime() - Date.now() > CADA_LATIDO_MS + CADA_REVISION_MS) {
        ultima = new Date(e.caduca).getTime() - minutos * 60_000;
        cerrando = false;
        return;
      }
      await bloquearCandado("inactividad");
      toast.info("Ventas se ha cerrado por inactividad.");
    };
    const alVolver = () => {
      if (document.visibilityState === "visible") void revisar();
    };

    latir(); // abrir la página ya es actividad
    for (const tipo of ACTIVIDAD) window.addEventListener(tipo, actividad, { passive: true, capture: true });
    window.addEventListener(EVENTO_ACTIVIDAD_VENTAS, actividad);
    document.addEventListener("visibilitychange", alVolver);
    const reloj = window.setInterval(() => void revisar(), CADA_REVISION_MS);
    return () => {
      vivo = false;
      for (const tipo of ACTIVIDAD) window.removeEventListener(tipo, actividad, { capture: true });
      window.removeEventListener(EVENTO_ACTIVIDAD_VENTAS, actividad);
      document.removeEventListener("visibilitychange", alVolver);
      window.clearInterval(reloj);
    };
  }, [vigilar, minutos]);
}
