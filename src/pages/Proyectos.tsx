import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Briefcase, MessageSquare, Receipt, Settings2, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { PestanasPagina } from "@/components/panel/PestanasPagina";
import { EtiquetaSoloLectura } from "@/components/panel/EtiquetaSoloLectura";
import { TableroProyectos } from "@/components/proyectos/TableroProyectos";
import { ClientesProyectos } from "@/components/proyectos/ClientesProyectos";
import { AjustesProyectos } from "@/components/proyectos/AjustesProyectos";
import { FichaProyecto } from "@/components/proyectos/FichaProyecto";
import { ChatProyectos } from "@/components/proyectos/ChatProyectos";
import { Button } from "@/components/ui/button";
import { useCanAccessSection } from "@/hooks/useUserRole";
import { useConfigProyectos, useListaProyectos } from "@/hooks/useProyectos";

// ---------------------------------------------------------------------------
// Proyectos (/proyectos). Pestañas: «Proyectos» (tablero por estados: futuros, en curso, hechos y perdidos; al abrir
// uno, su ficha con resumen, presupuesto al cliente, facturas y coste y beneficio), «Clientes» (fichas con descuento
// por tipo de trabajo), «Chat» (pregunta a la IA por catálogos de proveedores, facturas y proyectos) y «Ajustes» (mano de obra, desplazamiento, mínimo ×2, material general y cobro del
// presupuesto). Sección de permisos «proyectos»: «Ver» consulta; «Editar» cambia. `?id=<uuid>` abre esa ficha.
// ---------------------------------------------------------------------------

const PESTANAS = ["proyectos", "clientes", "chat", "ajustes"] as const;
type Pestana = (typeof PESTANAS)[number];

export default function Proyectos() {
  const [params, setParams] = useSearchParams();
  const pedida = params.get("pestana") as Pestana | null;
  const [pestana, setPestana] = useState<Pestana>(pedida && PESTANAS.includes(pedida) ? pedida : "proyectos");
  const abierto = params.get("id");
  const { canAccess: puedeEditar, loading } = useCanAccessSection("proyectos", "edit");
  const { data: config, isLoading: cargandoConfig } = useConfigProyectos();
  const { data: proyectos = [] } = useListaProyectos();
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
        <h1 className="text-xl font-semibold">Proyectos</h1>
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
                { valor: "ajustes", etiqueta: "Ajustes", icono: <Settings2 /> },
              ]}
              acciones={
                <>
                  <span className="ml-auto" aria-hidden="true" />
                  <Button asChild variant="outline" size="sm"><Link to="/facturas"><Receipt className="mr-1 h-4 w-4" />Facturas y proveedores</Link></Button>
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
            <TabsContent value="chat" className="mt-0">
              <ChatProyectos />
            </TabsContent>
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
