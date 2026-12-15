import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FileBarChart, FileText, Package, Receipt, Settings2, Truck, Users } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { CandadoVentas } from "@/components/candado/CandadoVentas";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { PestanasPagina } from "@/components/panel/PestanasPagina";
import { CabeceraPagina } from "@/components/panel/CabeceraPagina";
import { EtiquetaSoloLectura } from "@/components/panel/EtiquetaSoloLectura";
import { DocumentosVentas } from "@/components/ventas/DocumentosVentas";
import { ClientesVentas } from "@/components/ventas/ClientesVentas";
import { ArticulosVentas } from "@/components/ventas/ArticulosVentas";
import { AjustesVentas } from "@/components/ventas/AjustesVentas";
import { InformesVentas } from "@/components/ventas/InformesVentas";
import { EditorDocumento } from "@/components/ventas/EditorDocumento";
import { useCanAccessSection } from "@/hooks/useUserRole";
import { useConfigVentas, useResumenVentas } from "@/hooks/useVentas";
import { euros } from "@/lib/ventas/calculos";
import type { TipoDocumento } from "@/lib/ventas/tipos";

// ---------------------------------------------------------------------------
// Ventas (/ventas): lo que antes se hacía en Factusol. Pestañas: «Presupuestos», «Albaranes» y «Facturas» (listas
// por ejercicio; al abrir un documento, su editor con líneas, totales, cobros y PDF), «Clientes», «Artículos»
// (con familias y tarifa), «Informes» (extracto de cobros por cliente o por facturas, con PDF) y «Ajustes» (datos de la empresa, IVA, series, formas de pago e importar de Factusol).
// Sección de permisos «ventas»: «Ver» consulta; «Editar» cambia. `?id=<uuid>` abre ese documento.
// Estructura de Factusol y decisiones: docs/VENTAS-FACTUSOL.md.
// ---------------------------------------------------------------------------

const PESTANAS = ["presupuestos", "albaranes", "facturas", "clientes", "articulos", "informes", "ajustes"] as const;
type Pestana = (typeof PESTANAS)[number];
const TIPO_DE_PESTANA: Partial<Record<Pestana, TipoDocumento>> = { presupuestos: "presupuesto", albaranes: "albaran", facturas: "factura" };

/** La página solo se monta (y solo pide datos) con el candado de «Ventas» abierto: `CandadoVentas`. */
export default function Ventas() {
  return (
    <CandadoVentas>
      <VentasAbierto />
    </CandadoVentas>
  );
}

function VentasAbierto() {
  const [params, setParams] = useSearchParams();
  const pedida = params.get("pestana") as Pestana | null;
  const [pestana, setPestana] = useState<Pestana>(pedida && PESTANAS.includes(pedida) ? pedida : "presupuestos");
  useEffect(() => {
    if (pedida && PESTANAS.includes(pedida)) setPestana(pedida);
  }, [pedida]);
  const abierto = params.get("id");
  /** Documento nuevo que se está escribiendo (aún sin guardar, así que no tiene `id`). */
  const [nuevo, setNuevo] = useState<TipoDocumento | null>(null);
  const { canAccess: puedeEditar, loading } = useCanAccessSection("ventas", "edit");
  const { data: config, isLoading: cargandoConfig } = useConfigVentas();
  const { data: resumen } = useResumenVentas();
  const ejercicios = resumen?.ejercicios ?? [];

  const abrir = (id: string | null) => {
    setNuevo(null);
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      if (id) p.set("id", id);
      else p.delete("id");
      return p;
    });
  };

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-2">
        <CabeceraPagina titulo="FactuGlass" />
        {!cargandoConfig && config === null ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            Falta aplicar la migración de FactuGlass en la base de datos (20261210100000_ventas).
          </p>
        ) : (
          <Tabs value={pestana} onValueChange={(v) => setPestana(v as Pestana)} className="flex flex-col gap-2 sm:gap-3">
            <PestanasPagina
              pestanas={[
                {
                  valor: "presupuestos", etiqueta: "Presupuestos", icono: <FileText />, contador: resumen?.presupuestos_pendientes,
                  etiquetaContador: `${resumen?.presupuestos_pendientes ?? 0} pendientes de respuesta`,
                },
                {
                  valor: "albaranes", etiqueta: "Albaranes", icono: <Truck />, contador: resumen?.albaranes_pendientes,
                  etiquetaContador: `${resumen?.albaranes_pendientes ?? 0} sin facturar`,
                },
                {
                  valor: "facturas", etiqueta: "Facturas", icono: <Receipt />, contador: resumen?.facturas_pendientes_cobro, tonoContador: "crema",
                  etiquetaContador: `${resumen?.facturas_pendientes_cobro ?? 0} pendientes de cobro`,
                },
                { valor: "clientes", etiqueta: "Clientes", icono: <Users /> },
                { valor: "articulos", etiqueta: "Artículos", icono: <Package /> },
                { valor: "informes", etiqueta: "Informes", icono: <FileBarChart /> },
                { valor: "ajustes", etiqueta: "Ajustes", icono: <Settings2 /> },
              ]}
              acciones={
                <>
                  <span className="ml-auto" aria-hidden="true" />
                  {!loading && !puedeEditar && <EtiquetaSoloLectura />}
                </>
              }
            />
            {(["presupuestos", "albaranes", "facturas"] as const).map((p) => (
              <TabsContent key={p} value={p} className="mt-0 space-y-2">
                {p === "facturas" && resumen && resumen.pendiente_cobro > 0 && (
                  <p className="text-sm text-muted-foreground">
                    Pendiente de cobro: <span className="font-medium text-foreground">{euros(resumen.pendiente_cobro)}</span>
                    {resumen.facturas_borrador > 0 && <> · {resumen.facturas_borrador} en borrador, sin emitir</>}
                  </p>
                )}
                <DocumentosVentas tipo={TIPO_DE_PESTANA[p]!} ejercicios={ejercicios} puedeEditar={puedeEditar} onAbrir={abrir} onNuevo={setNuevo} />
              </TabsContent>
            ))}
            <TabsContent value="clientes" className="mt-0">
              <ClientesVentas puedeEditar={puedeEditar} />
            </TabsContent>
            <TabsContent value="articulos" className="mt-0">
              <ArticulosVentas puedeEditar={puedeEditar} />
            </TabsContent>
            <TabsContent value="informes" className="mt-0">
              <InformesVentas onAbrir={abrir} />
            </TabsContent>
            <TabsContent value="ajustes" className="mt-0">
              <AjustesVentas puedeEditar={puedeEditar} />
            </TabsContent>
          </Tabs>
        )}
      </div>
      {(abierto || nuevo) && (
        <EditorDocumento
          // Otra clave al cambiar de documento: el formulario empieza limpio (p. ej. al pasar un presupuesto a factura).
          key={abierto ?? `nuevo-${nuevo}`}
          id={abierto}
          tipoNuevo={nuevo ?? "presupuesto"}
          puedeEditar={puedeEditar}
          onCerrar={() => abrir(null)}
          onAbrir={abrir}
        />
      )}
    </DashboardLayout>
  );
}
