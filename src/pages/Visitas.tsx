import { CabeceraPagina } from "@/components/panel/CabeceraPagina";
import { useEffect, useState } from "react";
import { CalendarDays, Repeat, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { PestanasPagina } from "@/components/panel/PestanasPagina";
import { EtiquetaSoloLectura } from "@/components/panel/EtiquetaSoloLectura";
import { AgendaVisitas } from "@/components/visitas/AgendaVisitas";
import { PropuestasVisitas } from "@/components/visitas/PropuestasVisitas";
import { AjustesVisitas } from "@/components/visitas/AjustesVisitas";
import { useCanAccessSection } from "@/hooks/useUserRole";
import { useConfigVisitas, usePropuestas } from "@/hooks/useVisitas";

// ---------------------------------------------------------------------------
// Visitas técnicas (/visitas). Pestañas: «Agenda» (semana a semana, con las franjas, cada visita y su estado en
// Google Calendar; apuntar, cambiar, cancelar y optimizar la ruta de un día), «Cambios de hora» (las propuestas del
// optimizador y la respuesta de cada cliente; enviarlas por WhatsApp) y «Ajustes» (franjas, duraciones, antelación,
// optimizador, WhatsApp y Google Calendar). Sección de permisos «visitas»: «Ver» consulta; «Editar» todo lo demás.
// ---------------------------------------------------------------------------

const PESTANAS = ["agenda", "propuestas", "ajustes"] as const;
type Pestana = (typeof PESTANAS)[number];

const MENSAJES_GOOGLE: Record<string, [string, "ok" | "error"]> = {
  ok: ["Google Calendar conectado. Las visitas se irán añadiendo al calendario.", "ok"],
  cancelada: ["Has cancelado el permiso de Google: el calendario sigue sin conectar.", "error"],
  caducado: ["El enlace de conexión ha caducado. Pulsa otra vez «Conectar Google Calendar».", "error"],
  error: ["No se pudo conectar con Google. Mira el detalle en Ajustes y vuelve a intentarlo.", "error"],
};

export default function Visitas() {
  const params = typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(window.location.search);
  const [pestana, setPestana] = useState<Pestana>(() => {
    const p = params.get("pestana");
    return PESTANAS.includes(p as Pestana) ? (p as Pestana) : "agenda";
  });
  const [visitaInicial] = useState(() => params.get("id"));
  const { canAccess: puedeEditar, loading } = useCanAccessSection("visitas", "edit");
  const { data: config, isLoading: cargandoConfig } = useConfigVisitas();
  const { data: propuestas } = usePropuestas();
  const pendientes = (propuestas ?? []).filter((p) => p.estado === "pendiente").length;

  // Vuelta de «Conectar Google Calendar» (?google=ok|cancelada|caducado|error).
  useEffect(() => {
    const g = params.get("google");
    if (!g || !MENSAJES_GOOGLE[g]) return;
    const [texto, tipo] = MENSAJES_GOOGLE[g];
    if (tipo === "ok") toast.success(texto);
    else toast.error(texto);
    const u = new URL(window.location.href);
    u.searchParams.delete("google");
    window.history.replaceState(null, "", u.toString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-2">
        <CabeceraPagina titulo="Visitas técnicas" />
        {!cargandoConfig && config === null ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            Falta aplicar la migración de Visitas técnicas en la base de datos (20261130140000_visitas_tecnicas).
          </p>
        ) : (
          <Tabs value={pestana} onValueChange={(v) => setPestana(v as Pestana)} className="flex flex-col gap-2 sm:gap-3">
            <PestanasPagina
              pestanas={[
                { valor: "agenda", etiqueta: "Agenda", icono: <CalendarDays /> },
                { valor: "propuestas", etiqueta: "Cambios de hora", etiquetaCorta: "Cambios", icono: <Repeat />, contador: pendientes, tonoContador: "crema", etiquetaContador: `${pendientes} sin responder` },
                { valor: "ajustes", etiqueta: "Ajustes", icono: <Settings2 /> },
              ]}
              acciones={!loading && !puedeEditar ? <EtiquetaSoloLectura /> : undefined}
            />
            <TabsContent value="agenda" className="mt-0">
              <AgendaVisitas puedeEditar={puedeEditar} visitaInicial={visitaInicial} />
            </TabsContent>
            <TabsContent value="propuestas" className="mt-0">
              <PropuestasVisitas puedeEditar={puedeEditar} />
            </TabsContent>
            <TabsContent value="ajustes" className="mt-0">
              <AjustesVisitas puedeEditar={puedeEditar} />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </DashboardLayout>
  );
}
