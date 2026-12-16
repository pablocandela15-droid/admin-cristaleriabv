import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BookOpen, BookText, FileBarChart, ListTree, Percent, Settings2 } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { CandadoVentas } from "@/components/candado/CandadoVentas";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { PestanasPagina } from "@/components/panel/PestanasPagina";
import { CabeceraPagina } from "@/components/panel/CabeceraPagina";
import { EtiquetaSoloLectura } from "@/components/panel/EtiquetaSoloLectura";
import { DiarioConta } from "@/components/contabilidad/DiarioConta";
import { CuentasConta } from "@/components/contabilidad/CuentasConta";
import { MayorConta } from "@/components/contabilidad/MayorConta";
import { INFORMES_CONTA, InformesConta, type InformeConta } from "@/components/contabilidad/InformesConta";
import { IvaConta } from "@/components/contabilidad/IvaConta";
import { AjustesConta } from "@/components/contabilidad/AjustesConta";
import { EditorAsiento } from "@/components/contabilidad/EditorAsiento";
import { SelectorEjercicio } from "@/components/contabilidad/comunes";
import { useCanAccessSection } from "@/hooks/useUserRole";
import { useConfigConta, useResumenConta } from "@/hooks/useContabilidad";
import { CONFIG_CONTA_POR_DEFECTO } from "@/lib/contabilidad/tipos";

// ---------------------------------------------------------------------------
// ContaGlass (/contabilidad): la contabilidad del panel, lo que antes se hacía en ContaSOL. Pestañas: «Diario» (los
// asientos; «Traer facturas» lista las facturas recibidas y emitidas por contabilizar, con sus cuentas (aprendidas o
// propuestas por la IA), y pasa los cobros), «Plan de cuentas», «Mayor», «Informes» (diario y extracto de movimientos,
// sumas y saldos, saldos mensuales, asientos descuadrados, pérdidas y ganancias y balance de situación, como en
// ContaSOL; `?informe=<clave>`), «IVA» (libros de facturas emitidas y recibidas) y «Ajustes» (enlace con FactuGlass, ejercicios e importar
// de ContaSOL). Sección de permisos «contabilidad»: «Ver» consulta; «Editar» cambia. `?asiento=<uuid>` abre ese
// asiento. Estructura de ContaSOL y decisiones: docs/CONTAGLASS-CONTASOL.md.
// ---------------------------------------------------------------------------

const PESTANAS = ["diario", "cuentas", "mayor", "informes", "iva", "ajustes"] as const;
type Pestana = (typeof PESTANAS)[number];

/** La página solo se monta (y solo pide datos) con el candado de «Ventas» abierto: `CandadoVentas`. */
export default function Contabilidad() {
  return (
    <CandadoVentas>
      <ContabilidadAbierto />
    </CandadoVentas>
  );
}

function ContabilidadAbierto() {
  const [params, setParams] = useSearchParams();
  // «balance» era la pestaña de sumas y saldos: ahora es un informe más.
  const pedidaUrl = params.get("pestana");
  const pedida = (pedidaUrl === "balance" ? "informes" : pedidaUrl) as Pestana | null;
  const informeUrl = params.get("informe") ?? (pedidaUrl === "balance" ? "sumas" : null);
  const [informe, setInforme] = useState<InformeConta>(INFORMES_CONTA.some((i) => i.valor === informeUrl) ? (informeUrl as InformeConta) : "sumas");
  const [pestana, setPestana] = useState<Pestana>(pedida && PESTANAS.includes(pedida) ? pedida : "diario");
  useEffect(() => {
    if (pedida && PESTANAS.includes(pedida)) setPestana(pedida);
  }, [pedida]);
  const abierto = params.get("asiento");
  const [nuevo, setNuevo] = useState(false);
  const [cuentaMayor, setCuentaMayor] = useState("");
  const { canAccess: puedeEditar, loading } = useCanAccessSection("contabilidad", "edit");
  const { data: configLeida, isLoading: cargandoConfig } = useConfigConta();
  const { data: resumen } = useResumenConta();
  const config = configLeida ?? CONFIG_CONTA_POR_DEFECTO;
  const ejercicios = resumen?.ejercicios ?? [];
  const [ejercicioElegido, setEjercicio] = useState<number | null>(null);
  const ejercicio = ejercicioElegido ?? resumen?.ejercicio ?? new Date().getFullYear();

  const abrir = (id: string | null) => {
    setNuevo(false);
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      if (id) p.set("asiento", id);
      else p.delete("asiento");
      return p;
    });
  };
  const verMayor = (cuenta: string) => {
    setCuentaMayor(cuenta);
    setPestana("mayor");
  };

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-2">
        <CabeceraPagina titulo="ContaGlass" />
        {!cargandoConfig && configLeida === null ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            Falta aplicar la migración de ContaGlass en la base de datos (20261210200000_contaglass).
          </p>
        ) : (
          <Tabs value={pestana} onValueChange={(v) => setPestana(v as Pestana)} className="flex flex-col gap-2 sm:gap-3">
            <PestanasPagina
              pestanas={[
                {
                  valor: "diario", etiqueta: "Diario", icono: <BookText />, contador: resumen?.facturas_sin_traspasar, tonoContador: "crema",
                  etiquetaContador: `${resumen?.facturas_sin_traspasar ?? 0} facturas de FactuGlass sin pasar a la contabilidad`,
                },
                { valor: "cuentas", etiqueta: "Plan de cuentas", icono: <ListTree /> },
                { valor: "mayor", etiqueta: "Mayor", icono: <BookOpen /> },
                { valor: "informes", etiqueta: "Informes", icono: <FileBarChart /> },
                { valor: "iva", etiqueta: "IVA", icono: <Percent /> },
                { valor: "ajustes", etiqueta: "Ajustes", icono: <Settings2 /> },
              ]}
              acciones={
                <>
                  <span className="ml-auto" aria-hidden="true" />
                  {pestana !== "cuentas" && pestana !== "ajustes" && <SelectorEjercicio ejercicios={ejercicios} valor={ejercicio} onCambio={setEjercicio} />}
                  {!loading && !puedeEditar && <EtiquetaSoloLectura />}
                </>
              }
            />
            <TabsContent value="diario" className="mt-0">
              <DiarioConta ejercicio={ejercicio} resumen={resumen} puedeEditar={puedeEditar} onAbrir={abrir} onNuevo={() => setNuevo(true)} />
            </TabsContent>
            <TabsContent value="cuentas" className="mt-0">
              <CuentasConta puedeEditar={puedeEditar} digitos={config.digitos} onVerMayor={verMayor} />
            </TabsContent>
            <TabsContent value="mayor" className="mt-0">
              <MayorConta ejercicio={ejercicio} digitos={config.digitos} cuenta={cuentaMayor} onCuenta={setCuentaMayor} puedeEditar={puedeEditar} onAbrirAsiento={abrir} />
            </TabsContent>
            <TabsContent value="informes" className="mt-0">
              <InformesConta informe={informe} onInforme={setInforme} ejercicio={ejercicio} digitos={config.digitos} onVerMayor={verMayor} onAbrirAsiento={abrir} />
            </TabsContent>
            <TabsContent value="iva" className="mt-0">
              <IvaConta ejercicio={ejercicio} onAbrirAsiento={abrir} />
            </TabsContent>
            <TabsContent value="ajustes" className="mt-0">
              <AjustesConta config={config} ejercicios={ejercicios} puedeEditar={puedeEditar} />
            </TabsContent>
          </Tabs>
        )}
      </div>
      {(abierto || nuevo) && (
        <EditorAsiento key={abierto ?? "nuevo"} id={abierto} config={config} ejercicios={ejercicios} puedeEditar={puedeEditar} onCerrar={() => abrir(null)} />
      )}
    </DashboardLayout>
  );
}
