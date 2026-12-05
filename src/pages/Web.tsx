import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bot, Calculator, Clock, FileText, Globe, ImageUp, Images, Inbox } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { PestanasPagina } from "@/components/panel/PestanasPagina";
import { CabeceraPagina } from "@/components/panel/CabeceraPagina";
import { EtiquetaSoloLectura } from "@/components/panel/EtiquetaSoloLectura";
import { TabFotos } from "@/components/web/fotos/TabFotos";
import { TabTarifas } from "@/components/web/tarifas/TabTarifas";
import { TabContenido } from "@/components/web/contenido/TabContenido";
import { TabAsistente } from "@/components/web/asistente/TabAsistente";
import { TabSimulador } from "@/components/web/simulador/TabSimulador";
import { TabPresupuestosWeb } from "@/components/web/presupuestos/TabPresupuestosWeb";
import { usePermisosWeb } from "@/hooks/usePermisosWeb";
import { PESTANAS_WEB, permisoPestanaWeb, pestanaWebPermitida, pestanasWeb, type PestanaWeb } from "@/lib/web/permisos";
import { AVISO_PUBLICACION_WEB } from "@/lib/web/fotos";

// ---------------------------------------------------------------------------
// Web (/web): lo que se edita de la web de la cristalería. Una pestaña por
// sección de permisos: «Fotos» (por tipo de trabajo), «Tarifas» (precios y
// opciones de la calculadora), «Contenido» (textos e imágenes), «Asistente» (el chat de
// la web con IA; va con el permiso de Contenido), «Simulador» («Así quedará tu baño»; también con Contenido) y «Presupuestos» (las solicitudes que mandan los clientes desde la
// calculadora, con «Pasar a proyecto»; va con el permiso de Presupuestos). Con solo
// «Ver» la pestaña sale en solo lectura. La web lee los cambios cada minuto.
// ---------------------------------------------------------------------------

const ICONOS: Record<PestanaWeb, JSX.Element> = { fotos: <Images />, tarifas: <Calculator />, contenido: <FileText />, asistente: <Bot />, simulador: <ImageUp />, presupuestos: <Inbox /> };

const Web = () => {
  const permisos = usePermisosWeb();
  const visibles = pestanasWeb(permisos);
  const [searchParams, setSearchParams] = useSearchParams();
  const tabUrl = pestanaWebPermitida(searchParams.get("tab"), permisos) ?? "fotos";
  const [activa, setActiva] = useState<PestanaWeb>(tabUrl);
  useEffect(() => setActiva(tabUrl), [tabUrl]);

  const cambiar = (v: string) => {
    setActiva(v as PestanaWeb);
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      p.set("tab", v);
      return p;
    }, { replace: true });
  };

  // Presupuestos no publica nada en la web ni tiene «Solo lectura»: «Pasar a proyecto» va con el permiso de Proyectos.
  const enPresupuestos = activa === "presupuestos";
  const soloLectura = !enPresupuestos && !permisos.cargando && visibles.includes(activa) && !permisoPestanaWeb(permisos, activa).editar;

  return (
    <DashboardLayout>
      <CabeceraPagina icono={<Globe />} titulo="Web" descripcion="Fotos, tarifas, textos, asistente, simulador y presupuestos de la web de la cristalería." className="mb-3" />
      <Tabs value={activa} onValueChange={cambiar} className="flex flex-col">
        <PestanasPagina
          scrollEnMovil
          accionesDebajoEnMovil
          pestanas={PESTANAS_WEB.filter((p) => visibles.includes(p.valor)).map((p) => ({
            valor: p.valor,
            etiqueta: p.etiqueta,
            icono: ICONOS[p.valor],
          }))}
          acciones={
            <>
              <span className="ml-auto" aria-hidden="true" />
              {!enPresupuestos && (
                <span className="hidden items-center gap-1.5 text-xs text-muted-foreground xl:inline-flex" data-testid="aviso-publicacion">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  {AVISO_PUBLICACION_WEB}
                </span>
              )}
              {soloLectura && <EtiquetaSoloLectura />}
            </>
          }
        />
        {!enPresupuestos && <p className="mb-3 text-xs text-muted-foreground xl:hidden">{AVISO_PUBLICACION_WEB}</p>}
        {visibles.includes("fotos") && (
          <TabsContent value="fotos" className="m-0 outline-none">
            <TabFotos puedeEditar={permisos.fotos.editar} />
          </TabsContent>
        )}
        {visibles.includes("tarifas") && (
          <TabsContent value="tarifas" className="m-0 outline-none">
            <TabTarifas puedeEditar={permisos.tarifas.editar} />
          </TabsContent>
        )}
        {visibles.includes("contenido") && (
          <TabsContent value="contenido" className="m-0 outline-none">
            <TabContenido puedeEditar={permisos.contenido.editar} />
          </TabsContent>
        )}
        {visibles.includes("asistente") && (
          <TabsContent value="asistente" className="m-0 outline-none">
            <TabAsistente puedeEditar={permisos.contenido.editar} />
          </TabsContent>
        )}
        {visibles.includes("simulador") && (
          <TabsContent value="simulador" className="m-0 outline-none">
            <TabSimulador puedeEditar={permisos.contenido.editar} />
          </TabsContent>
        )}
        {visibles.includes("presupuestos") && (
          <TabsContent value="presupuestos" className="m-0 outline-none">
            <TabPresupuestosWeb puedeEditarSeccion={permisos.contenido.editar} />
          </TabsContent>
        )}
      </Tabs>
    </DashboardLayout>
  );
};

export default Web;
