import { Link } from "react-router-dom";
import { Calculator } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfigConta, useTraspasados, useTraspasarFactura } from "@/hooks/useContabilidad";
import { useCanAccessSection } from "@/hooks/useUserRole";
import type { DocumentoVenta } from "@/lib/ventas/tipos";

/**
 * Enlace de una factura emitida con ContaGlass, como el «traspaso a ContaSOL» de Factusol: dice si ya tiene su asiento
 * (y lo abre) o deja pasarla en el momento, con sus cobros. No pinta nada si ContaGlass no está en marcha o si quien
 * mira no puede ni verlo ni editarlo.
 */
export function EnlaceContaGlass({ documento: d }: { documento: DocumentoVenta }) {
  const { canAccess: puedeVer } = useCanAccessSection("contabilidad");
  const { canAccess: puedeEditar } = useCanAccessSection("contabilidad", "edit");
  const { data: config } = useConfigConta(puedeVer);
  const { data: traspasados } = useTraspasados([d.id]);
  const traspasar = useTraspasarFactura();
  const asiento = traspasados?.[d.id];
  const pendientes = Number(asiento?.cobros_pendientes ?? 0);

  if (!asiento && !(puedeEditar && config)) return null;

  async function pasar() {
    try {
      await traspasar.mutateAsync(d.id);
      toast.success(asiento ? "Cobros pasados a ContaGlass." : "Factura pasada a ContaGlass.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <section className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm">
      <Calculator className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      {asiento ? (
        <>
          <span>En ContaGlass: asiento {asiento.numero} de {asiento.ejercicio}.</span>
          {puedeVer && <Link to={`/contabilidad?asiento=${asiento.asiento_id}`} className="inline-flex items-center font-medium text-primary underline-offset-2 hover:underline pointer-coarse:min-h-11">Ver el asiento</Link>}
          {puedeEditar && config && pendientes > 0 && (
            <Button size="sm" variant="outline" className="ml-auto" onClick={pasar} disabled={traspasar.isPending}>
              {pendientes === 1 ? "Pasar el cobro que falta" : `Pasar los ${pendientes} cobros que faltan`}
            </Button>
          )}
        </>
      ) : (
        <>
          <span className="text-muted-foreground">Esta factura todavía no está en ContaGlass.</span>
          <Button size="sm" variant="outline" className="ml-auto" onClick={pasar} disabled={traspasar.isPending}>Pasar a ContaGlass</Button>
        </>
      )}
    </section>
  );
}
