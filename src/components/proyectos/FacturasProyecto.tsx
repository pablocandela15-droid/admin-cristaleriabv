import { useEffect, useState } from "react";
import { Boxes, Link2, Search, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAsignarFactura, useBuscarFacturas, useFacturasProyecto, useMarcarStock, useQuitarFactura } from "@/hooks/useProyectos";
import { euros } from "@/lib/proyectos/calculos";
import type { FacturaBuscada, Proyecto } from "@/lib/proyectos/tipos";
import { leerNumero } from "./comunes";
import { rutaDocumentoFactura } from "@/lib/facturas/rutas";
import { useSuperAdmin } from "@/hooks/useSuperAdmin";
import { ALTO_TABLA_CON_CABECERA_FIJA, CABECERA_FIJA } from "@/components/ui/table";

const fechaCorta = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("es-ES");

/** Facturas del proyecto: las asignadas (enteras o una parte) y un buscador para asignar o marcar como stock. */
export function FacturasProyecto({ proyecto: p, puedeEditar }: { proyecto: Proyecto; puedeEditar: boolean }) {
  const { data: facturas = [], isLoading } = useFacturasProyecto(p.id);
  const quitar = useQuitarFactura();
  // El documento se abre en Super Admin › Facturas: el enlace solo para el super admin (09/12/2026).
  const { isSuperAdmin } = useSuperAdmin();
  const total = facturas.reduce((s, f) => s + f.importe_proyecto, 0);

  async function quitarAsignacion(id: string) {
    try {
      await quitar.mutateAsync(id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <div className={`overflow-auto rounded-md border ${ALTO_TABLA_CON_CABECERA_FIJA}`}>
        <table className="w-full min-w-[600px] text-sm">
          <thead className={`${CABECERA_FIJA} text-left text-xs text-muted-foreground`}>
            <tr>
              <th className="px-2 py-2 font-medium">Proveedor</th>
              <th className="px-2 py-2 font-medium">Documento</th>
              <th className="px-2 py-2 font-medium">Fecha</th>
              <th className="px-2 py-2 text-right font-medium">Base factura</th>
              <th className="px-2 py-2 text-right font-medium">A este proyecto</th>
              {puedeEditar && <th className="w-10" />}
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={6} className="px-2 py-3 text-muted-foreground">Cargando…</td></tr>}
            {!isLoading && facturas.length === 0 && (
              <tr><td colSpan={6} className="px-2 py-3 text-muted-foreground">Aún no hay facturas asignadas. Búscalas abajo.</td></tr>
            )}
            {facturas.map((f) => (
              <tr key={f.asignacion_id} className="border-t">
                <td className="px-2 py-2 font-medium">{f.proveedor ?? "—"}</td>
                <td className="px-2 py-2">
                  {isSuperAdmin ? (
                    <a className="text-primary underline-offset-2 hover:underline" href={rutaDocumentoFactura(f.factura_id)}>{f.numero_documento}</a>
                  ) : (
                    <span>{f.numero_documento}</span>
                  )}
                  {f.compartida && <span className="ml-1 text-xs text-muted-foreground">(repartida)</span>}
                </td>
                <td className="px-2 py-2">{fechaCorta(f.fecha)}</td>
                <td className="px-2 py-2 text-right">{euros(f.subtotal ?? f.total)}</td>
                <td className="px-2 py-2 text-right font-medium">{euros(f.importe_proyecto)}{f.importe != null && <span className="block text-xs font-normal text-muted-foreground">una parte</span>}</td>
                {puedeEditar && (
                  <td className="px-1 text-right">
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Quitar ${f.numero_documento} del proyecto`} onClick={() => quitarAsignacion(f.asignacion_id)}><X className="h-4 w-4" /></Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          {facturas.length > 0 && (
            <tfoot><tr className="border-t font-semibold"><td colSpan={4} className="px-2 py-2">Material real del proyecto (sin IVA)</td><td className="px-2 py-2 text-right">{euros(total)}</td>{puedeEditar && <td />}</tr></tfoot>
          )}
        </table>
      </div>
      {puedeEditar && <BuscadorFacturas proyectoId={p.id} />}
    </div>
  );
}

function BuscadorFacturas({ proyectoId }: { proyectoId: string }) {
  const [texto, setTexto] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [soloSin, setSoloSin] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setBusqueda(texto.trim()), 300);
    return () => clearTimeout(t);
  }, [texto]);
  const { data: resultados = [], isFetching } = useBuscarFacturas(busqueda, soloSin, true);

  return (
    <section className="space-y-2 rounded-md border p-3" aria-label="Asignar facturas">
      <h3 className="text-sm font-medium">Asignar facturas</h3>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Buscar factura" className="pl-8" placeholder="Proveedor, número o fecha" value={texto} onChange={(e) => setTexto(e.target.value)} />
        </div>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={soloSin} onChange={(e) => setSoloSin(e.target.checked)} /> Solo sin asignar
        </label>
      </div>
      {isFetching && resultados.length === 0 ? <p className="text-sm text-muted-foreground">Buscando…</p> : resultados.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hay facturas que coincidan.</p>
      ) : (
        <ul className="divide-y">
          {resultados.map((f) => <FilaFactura key={f.factura_id} f={f} proyectoId={proyectoId} />)}
        </ul>
      )}
    </section>
  );
}

function FilaFactura({ f, proyectoId }: { f: FacturaBuscada; proyectoId: string }) {
  const asignar = useAsignarFactura();
  const stock = useMarcarStock();
  const [parte, setParte] = useState(false);
  const [importe, setImporte] = useState("");
  const base = f.subtotal ?? f.total ?? 0;

  async function asignarla(entera: boolean) {
    const valor = entera ? null : leerNumero(importe);
    if (!entera && !valor) return toast.error("Pon qué parte de la base va a este proyecto.");
    try {
      await asignar.mutateAsync({ proyecto_id: proyectoId, factura_id: f.factura_id, importe: valor });
      toast.success(`Factura ${f.numero_documento} asignada.`);
      setParte(false);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function marcarStock() {
    try {
      await stock.mutateAsync({ factura_id: f.factura_id, stock: !f.stock });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <li className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <span className="font-medium">{f.proveedor ?? "—"}</span> · {f.numero_documento} · {fechaCorta(f.fecha)}
        <span className="block text-xs text-muted-foreground">
          Base {euros(base)}
          {f.proyectos.length > 0 && ` · ya en ${f.proyectos.join(", ")} (${euros(f.asignada)})`}
          {f.stock && " · marcada como stock"}
        </span>
      </div>
      {parte ? (
        <div className="flex items-center gap-1">
          <Input aria-label="Parte de la base" className="h-9 w-28" inputMode="decimal" placeholder="€ sin IVA" value={importe} onChange={(e) => setImporte(e.target.value)} />
          <Button size="sm" onClick={() => asignarla(false)} disabled={asignar.isPending}>Asignar</Button>
          <Button size="sm" variant="ghost" onClick={() => setParte(false)}>Cancelar</Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1">
          <Button size="sm" onClick={() => asignarla(true)} disabled={asignar.isPending}><Link2 className="mr-1 h-4 w-4" />Entera</Button>
          <Button size="sm" variant="outline" onClick={() => setParte(true)}>Una parte</Button>
          <Button size="sm" variant="ghost" onClick={marcarStock} disabled={stock.isPending}><Boxes className="mr-1 h-4 w-4" />{f.stock ? "No es de stock" : "Es de stock"}</Button>
        </div>
      )}
    </li>
  );
}
