import { useState } from "react";
import { Calculator, FileText, Receipt, TrendingUp, Truck } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useClientes, useListaProyectos } from "@/hooks/useProyectos";

import { ResumenProyecto } from "./ResumenProyecto";
import { PresupuestoProyecto } from "./PresupuestoProyecto";
import { FacturasProyecto } from "./FacturasProyecto";
import { CosteProyecto } from "./CosteProyecto";
import { PasosProyecto } from "./PasosProyecto";
import { ProveedoresProyecto } from "./ProveedoresProyecto";

type Pestana = "resumen" | "proveedores" | "presupuesto" | "facturas" | "coste";

/** Ficha de un proyecto: todo en el mismo sitio (datos, presupuesto al cliente, facturas y coste y beneficio). */
export function FichaProyecto({ id, puedeEditar, onCerrar }: { id: string; puedeEditar: boolean; onCerrar: () => void }) {
  const { data: proyectos = [] } = useListaProyectos();
  const { data: clientes = [] } = useClientes();
  const [pestana, setPestana] = useState<Pestana>("resumen");
  const p = proyectos.find((x) => x.id === id);
  const cliente = clientes.find((c) => c.id === p?.cliente_id);

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="flex max-h-[94vh] flex-col gap-3 overflow-hidden sm:max-w-5xl">
        <DialogHeader className="shrink-0">
          <DialogTitle className="pr-6">{p ? `${p.nombre}` : "Proyecto"}</DialogTitle>
          <DialogDescription>
            {p ? `${p.numero} · ${cliente?.nombre ?? "Cliente"}` : "Cargando…"}
          </DialogDescription>
        </DialogHeader>
        {p && <PasosProyecto proyecto={p} cliente={cliente} puedeEditar={puedeEditar} />}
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
              <TabsContent value="resumen" className="mt-0"><ResumenProyecto proyecto={p} puedeEditar={puedeEditar} onBorrado={onCerrar} /></TabsContent>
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
