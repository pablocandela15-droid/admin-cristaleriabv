import { useEffect, useRef, useState } from "react";
import { Calculator, FileText, Receipt, TrendingUp, Truck } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useClientes, useConfigProyectos, useLineas, useListaProyectos } from "@/hooks/useProyectos";
import { PESTANA_PASO, pendientesPaso, type CampoPendiente, type Pendiente, type PestanaFicha } from "@/lib/proyectos/pasos";
import { CONFIG_POR_DEFECTO, type EstadoProyecto } from "@/lib/proyectos/tipos";

import { ResumenProyecto } from "./ResumenProyecto";
import { PresupuestoProyecto } from "./PresupuestoProyecto";
import { FacturasProyecto } from "./FacturasProyecto";
import { CosteProyecto } from "./CosteProyecto";
import { PasosProyecto } from "./PasosProyecto";
import { ProveedoresProyecto } from "./ProveedoresProyecto";

type Pestana = PestanaFicha;

/** Ficha de un proyecto: todo en el mismo sitio (datos, presupuesto al cliente, facturas y coste y beneficio). */
export function FichaProyecto({ id, puedeEditar, onCerrar }: { id: string; puedeEditar: boolean; onCerrar: () => void }) {
  const { data: proyectos = [] } = useListaProyectos();
  const { data: clientes = [] } = useClientes();
  const [pestana, setPestana] = useState<Pestana>("resumen");
  const p = proyectos.find((x) => x.id === id);
  const cliente = clientes.find((c) => c.id === p?.cliente_id);
  const { data: lineas = [] } = useLineas(p ? p.id : null);
  const { data: config = CONFIG_POR_DEFECTO } = useConfigProyectos();
  // Campos de Resumen que faltan en este paso: se resaltan. «enfocar» lleva el cursor al pulsado en «Falta».
  const faltan = p && p.estado !== "perdido"
    ? pendientesPaso(p.estado as EstadoProyecto, { proyecto: p, cliente, lineas, multiplicadorMinimo: config.multiplicador_minimo })
    : [];
  const marcados = new Set(faltan.map((x) => x.campo).filter((c): c is CampoPendiente => !!c));
  const [enfocar, setEnfocar] = useState<{ campo: CampoPendiente; n: number } | null>(null);
  const ir = (x: Pendiente) => {
    setPestana(x.pestana);
    if (x.campo) setEnfocar((a) => ({ campo: x.campo!, n: (a?.n ?? 0) + 1 }));
  };
  // Al cambiar de paso, la ficha lleva a lo primero que falta del paso nuevo o, si no falta nada, a su pestaña.
  const estado = p?.estado as EstadoProyecto | undefined;
  const estadoAnterior = useRef(estado);
  useEffect(() => {
    if (!estado || estadoAnterior.current === estado) return;
    const habia = estadoAnterior.current;
    estadoAnterior.current = estado;
    if (!habia) return; // recién abierta: se queda en Resumen
    if (faltan[0]) ir(faltan[0]);
    else setPestana(PESTANA_PASO[estado]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al cambiar de paso
  }, [estado]);

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="flex max-h-[94vh] flex-col gap-3 overflow-hidden sm:max-w-5xl">
        <DialogHeader className="shrink-0">
          <DialogTitle className="pr-6">{p ? `${p.nombre}` : "Proyecto"}</DialogTitle>
          <DialogDescription>
            {p ? `${p.numero} · ${cliente?.nombre ?? "Cliente"}` : "Cargando…"}
          </DialogDescription>
        </DialogHeader>
        {p && <PasosProyecto proyecto={p} cliente={cliente} puedeEditar={puedeEditar} onIr={ir} />}
        {!p ? (
          <p className="text-sm text-muted-foreground">No se encuentra el proyecto (puede que se haya borrado).</p>
        ) : (
          <Tabs value={pestana} onValueChange={(v) => setPestana(v as Pestana)} className="flex min-h-0 flex-1 flex-col">
            {/* shrink-0: dentro de la columna flexible el listado de pestañas no se aplasta (antes se cortaba por abajo). */}
            <TabsList className="h-auto w-full shrink-0 justify-start">
              <TabsTrigger value="resumen"><FileText className="mr-1 h-4 w-4" />Resumen</TabsTrigger>
              <TabsTrigger value="proveedores"><Truck className="mr-1 h-4 w-4" />Proveedores</TabsTrigger>
              <TabsTrigger value="presupuesto"><Calculator className="mr-1 h-4 w-4" />Presupuesto al cliente</TabsTrigger>
              <TabsTrigger value="facturas"><Receipt className="mr-1 h-4 w-4" />Facturas</TabsTrigger>
              <TabsTrigger value="coste"><TrendingUp className="mr-1 h-4 w-4" />Coste y beneficio</TabsTrigger>
            </TabsList>
            <div className="min-h-0 flex-1 overflow-y-auto pt-3">
              <TabsContent value="resumen" className="mt-0"><ResumenProyecto proyecto={p} puedeEditar={puedeEditar} onBorrado={onCerrar} marcados={marcados} enfocar={enfocar} /></TabsContent>
              <TabsContent value="proveedores" className="mt-0"><ProveedoresProyecto proyecto={p} puedeEditar={puedeEditar} /></TabsContent>
              <TabsContent value="presupuesto" className="mt-0"><PresupuestoProyecto proyecto={p} cliente={cliente} puedeEditar={puedeEditar} /></TabsContent>
              <TabsContent value="facturas" className="mt-0"><FacturasProyecto proyecto={p} puedeEditar={puedeEditar} /></TabsContent>
              <TabsContent value="coste" className="mt-0"><CosteProyecto proyecto={p} puedeEditar={puedeEditar} /></TabsContent>
            </div>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
