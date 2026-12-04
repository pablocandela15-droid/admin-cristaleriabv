import { Suspense, lazy, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BookOpen, Briefcase, Loader2, MessageSquare, Receipt, Settings2, Users } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { PestanasPagina } from "@/components/panel/PestanasPagina";
import { CabeceraPagina } from "@/components/panel/CabeceraPagina";
import { EtiquetaSoloLectura } from "@/components/panel/EtiquetaSoloLectura";
import { TableroProyectos } from "@/components/proyectos/TableroProyectos";
import { ClientesProyectos } from "@/components/proyectos/ClientesProyectos";
import { AjustesProyectos } from "@/components/proyectos/AjustesProyectos";
import { FichaProyecto } from "@/components/proyectos/FichaProyecto";
import { ChatProyectos } from "@/components/proyectos/ChatProyectos";
import { ConocimientoChat } from "@/components/proyectos/ConocimientoChat";
import { Button } from "@/components/ui/button";
import { useCanAccessSection } from "@/hooks/useUserRole";
import { usePermisosFacturas } from "@/hooks/usePermisosFacturas";
import { useConfigProyectos, useListaProyectos } from "@/hooks/useProyectos";

// ---------------------------------------------------------------------------
// Proyectos (/proyectos). Pestañas: «Proyectos» (tablero por estados: futuros, en curso, hechos y perdidos; al abrir
// uno, su ficha con resumen, presupuesto al cliente, facturas y coste y beneficio), «Clientes» (fichas con descuento
// por tipo de trabajo), «Chat» (pregunta a la IA por catálogos de proveedores, facturas y proyectos; con la vista
// «Conocimiento»: proveedores y sus catálogos), «Facturas» (el mismo contenido que /facturas, si se tiene permiso) y «Ajustes» (mano de obra, desplazamiento, mínimo ×2, material general y cobro del
// presupuesto). Sección de permisos «proyectos»: «Ver» consulta; «Editar» cambia. `?id=<uuid>` abre esa ficha.
// ---------------------------------------------------------------------------

const PESTANAS = ["proyectos", "clientes", "chat", "facturas", "ajustes"] as const;
type Pestana = (typeof PESTANAS)[number];

// Facturas es pesada: se carga al abrir su pestaña.
const ContenidoFacturas = lazy(() => import("./Facturas").then((m) => ({ default: m.ContenidoFacturas })));

export default function Proyectos() {
  const [params, setParams] = useSearchParams();
  const pedida = params.get("pestana") as Pestana | null;
  const [pestana, setPestana] = useState<Pestana>(pedida && PESTANAS.includes(pedida) ? pedida : "proyectos");
  // Un enlace a /proyectos?pestana=… estando ya aquí (p. ej. /facturas?tab=cargar, que redirige) cambia de pestaña.
  useEffect(() => {
    if (pedida && PESTANAS.includes(pedida)) setPestana(pedida);
  }, [pedida]);
  const abierto = params.get("id");
  const { canAccess: puedeEditar, loading } = useCanAccessSection("proyectos", "edit");
  const { data: config, isLoading: cargandoConfig } = useConfigProyectos();
  const { data: proyectos = [] } = useListaProyectos();
  const permisosFacturas = usePermisosFacturas();
  const veFacturas = permisosFacturas.consultar || permisosFacturas.subir;
  const [vistaChat, setVistaChat] = useState<"chat" | "conocimiento">(params.get("vista") === "conocimiento" ? "conocimiento" : "chat");
  const enCurso = proyectos.filter((p) => ["esperando_material", "en_curso", "instalacion"].includes(p.estado)).length;

  const abrir = (id: string | null) =>
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      if (id) p.set("id", id);
      else p.delete("id");
      return p;
    });

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-2">
        <CabeceraPagina icono={<Briefcase />} titulo="Proyectos" descripcion="Obras con su cliente, presupuesto, facturas y beneficio." className="mb-2" />
        {!cargandoConfig && config === null ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            Falta aplicar la migración de Proyectos en la base de datos (20261201100000_proyectos).
          </p>
        ) : (
          <Tabs value={pestana} onValueChange={(v) => setPestana(v as Pestana)} className="flex flex-col gap-2 sm:gap-3">
            <PestanasPagina
              pestanas={[
                { valor: "proyectos", etiqueta: "Proyectos", icono: <Briefcase />, contador: enCurso, etiquetaContador: `${enCurso} en curso` },
                { valor: "clientes", etiqueta: "Clientes", icono: <Users /> },
                { valor: "chat", etiqueta: "Chat", icono: <MessageSquare /> },
                ...(veFacturas ? [{ valor: "facturas", etiqueta: "Facturas", icono: <Receipt /> }] : []),
                { valor: "ajustes", etiqueta: "Ajustes", icono: <Settings2 /> },
              ]}
              acciones={
                <>
                  <span className="ml-auto" aria-hidden="true" />
                  {!loading && !puedeEditar && <EtiquetaSoloLectura />}
                </>
              }
            />
            <TabsContent value="proyectos" className="mt-0">
              <TableroProyectos puedeEditar={puedeEditar} onAbrir={abrir} />
            </TabsContent>
            <TabsContent value="clientes" className="mt-0">
              <ClientesProyectos puedeEditar={puedeEditar} onAbrirProyecto={abrir} />
            </TabsContent>
            <TabsContent value="chat" className="mt-0 space-y-2">
              <div className="flex gap-1" role="group" aria-label="Vista del chat">
                <Button size="sm" variant={vistaChat === "chat" ? "secondary" : "ghost"} aria-pressed={vistaChat === "chat"} onClick={() => setVistaChat("chat")}>
                  <MessageSquare className="mr-1 h-4 w-4" />Chat
                </Button>
                <Button size="sm" variant={vistaChat === "conocimiento" ? "secondary" : "ghost"} aria-pressed={vistaChat === "conocimiento"} onClick={() => setVistaChat("conocimiento")}>
                  <BookOpen className="mr-1 h-4 w-4" />Conocimiento
                </Button>
              </div>
              {/* El chat sigue montado al mirar Conocimiento: no se pierde la conversación. */}
              <div className={vistaChat === "chat" ? "" : "hidden"}><ChatProyectos /></div>
              {vistaChat === "conocimiento" && <ConocimientoChat puedeEditar={puedeEditar} />}
            </TabsContent>
            {veFacturas && (
              <TabsContent value="facturas" className="mt-0">
                {pestana === "facturas" && (
                  <Suspense fallback={<p className="flex items-center gap-1 p-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Cargando facturas…</p>}>
                    <ContenidoFacturas />
                  </Suspense>
                )}
              </TabsContent>
            )}
            <TabsContent value="ajustes" className="mt-0">
              <AjustesProyectos puedeEditar={puedeEditar} />
            </TabsContent>
          </Tabs>
        )}
      </div>
      {abierto && <FichaProyecto id={abierto} puedeEditar={puedeEditar} onCerrar={() => abrir(null)} />}
    </DashboardLayout>
  );
}
