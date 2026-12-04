import { useState } from "react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { useAlturaDisponible } from "@/hooks/useAlturaDisponible";
import { useIsBelow } from "@/hooks/use-mobile";
import { useAuth } from "@/hooks/useAuth";
import { nombreVisible } from "@/lib/usuario-actual";

import { AvisosDashboard } from "@/components/dashboard/widgets/AvisosDashboard";
import { ResumenDashboard } from "@/components/dashboard/widgets/ResumenDashboard";

/**
 * DASHBOARD COMPACTO (04/12/2026, petición del dueño: «quita los accesos rápidos y quita mucho hueco»).
 * Arriba un saludo de una línea con la fecha; debajo «Hoy en la cristalería» (visitas, solicitudes, proyectos y
 * gasto) y, al final, «Avisos». Los accesos rápidos ya no están: repetían el menú lateral.
 *
 * SIN HUECOS: ningún bloque se estira para llenar la pantalla. Cada uno ocupa lo que necesita.
 *   · Tablet y escritorio: el bloque mide como mucho el alto que queda de pantalla (`useAlturaDisponible`, regla
 *     del panel: sin scroll de página). Si hay muchos avisos, la lista de avisos hace scroll por dentro; si hay
 *     pocos, la tarjeta se queda pequeña y no deja espacio vacío.
 *   · Móvil (< 768 px): todo en una columna con su alto natural y la página hace scroll, como en el resto del panel.
 *
 * SUELO (px): en una ventana muy baja el tope no baja de aquí y, solo entonces, la página hace scroll.
 */
export const ALTURA_MINIMA_DASHBOARD = 360;

function fechaDeHoy(d = new Date()): string {
  const t = d.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function Saludo() {
  const { user } = useAuth();
  const nombre = user ? nombreVisible(user) : null;
  return (
    <header data-testid="dashboard-saludo" className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <h1 className="min-w-0 truncate text-lg font-semibold leading-tight sm:text-xl">{nombre ? `Hola, ${nombre}` : "Hola"}</h1>
      <p className="text-sm text-muted-foreground">{fechaDeHoy()}</p>
    </header>
  );
}

export default function Dashboard() {
  // Sin medida (jsdom, primer pintado sin layout) o en el móvil: cada bloque con su alto natural.
  const [raiz, setRaiz] = useState<HTMLDivElement | null>(null);
  const movil = useIsBelow(768);
  const alto = useAlturaDisponible(raiz, ALTURA_MINIMA_DASHBOARD);
  const tope = alto !== null && !movil ? alto : null;

  return (
    <DashboardLayout>
      <div
        ref={setRaiz}
        data-testid="dashboard"
        data-altura-maxima={tope !== null ? String(tope) : undefined}
        className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-3"
        style={tope !== null ? { maxHeight: tope } : undefined}
      >
        <div className="flex-none">
          <Saludo />
        </div>
        <div data-testid="dashboard-resumen" className="min-h-0 flex-none">
          <ResumenDashboard />
        </div>
        <div data-testid="modulo-avisos" className="flex min-h-0 min-w-0 flex-initial flex-col">
          <AvisosDashboard />
        </div>
      </div>
    </DashboardLayout>
  );
}
