import { useEffect, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Lock } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { CabeceraPagina } from "@/components/panel/CabeceraPagina";
import { cargarEstadoCandado, useCandadoVentas } from "@/lib/candadoVentas";
import { FormularioCandado } from "./FormularioCandado";

/** Claves de React Query de FactuGlass y ContaGlass (`CLAVE_VENTAS` y `CLAVE_CONTA` de sus hooks). */
const CLAVES_DATOS = [["ventas"], ["contabilidad"]] as const;

/**
 * Puerta de las páginas de «Ventas» (FactuGlass y ContaGlass): con el candado cerrado enseña el formulario de la
 * contraseña en vez de la página, y vacía lo que hubiera en memoria de los dos módulos. La página de verdad (`children`)
 * no se monta hasta que está abierto, así que tampoco pide datos.
 */
export function CandadoVentas({ titulo, children }: { titulo: string; children: ReactNode }) {
  const { cargando, hayClave, abierto } = useCandadoVentas();
  const qc = useQueryClient();
  const cerrado = !cargando && hayClave && !abierto;

  // Al entrar en la página se vuelve a preguntar: puede haber caducado mientras se estaba en otra parte del panel.
  useEffect(() => {
    void cargarEstadoCandado();
  }, []);
  useEffect(() => {
    if (!cerrado) return;
    for (const clave of CLAVES_DATOS) qc.removeQueries({ queryKey: clave });
  }, [cerrado, qc]);

  if (!cargando && !cerrado) return <>{children}</>;
  return (
    <DashboardLayout>
      <div className="flex flex-col gap-2">
        <CabeceraPagina titulo={titulo} />
        {cargando ? (
          <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Cargando…</div>
        ) : (
          <section className="mx-auto mt-6 w-full max-w-sm space-y-4 rounded-md border p-4 sm:p-6" data-testid="ventas-cerrado">
            <div className="space-y-1">
              <h2 className="flex items-center gap-2 text-lg font-semibold"><Lock className="h-5 w-5" aria-hidden="true" />{titulo} está cerrado</h2>
              <p className="text-sm text-muted-foreground">FactuGlass y ContaGlass piden una contraseña extra. Se cierran solos al rato de no usarse.</p>
            </div>
            <FormularioCandado id="candado-clave-pagina" />
          </section>
        )}
      </div>
    </DashboardLayout>
  );
}
