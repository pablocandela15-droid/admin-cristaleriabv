import { useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useApuntarHoras, useBorrarHoras, useConfigProyectos, useFacturasProyecto, useGuardarProyecto, useHoras, useLineas } from "@/hooks/useProyectos";
import { euros, porcentaje, precioViaje, redondear, resumenCostes, veces } from "@/lib/proyectos/calculos";
import { CATEGORIAS_MO, CONFIG_POR_DEFECTO, etiquetaMo, type CategoriaMo, type Proyecto } from "@/lib/proyectos/tipos";
import { cn } from "@/lib/utils";
import { Selector, leerNumero, tono } from "./comunes";
import { ALTO_TABLA_CON_CABECERA_FIJA, CABECERA_FIJA } from "@/components/ui/table";

const hoy = () => new Date().toISOString().slice(0, 10);

/** Coste y beneficio: lo previsto (presupuesto) frente a lo real (facturas, horas y viajes). */
export function CosteProyecto({ proyecto: p, puedeEditar }: { proyecto: Proyecto; puedeEditar: boolean }) {
  const { data: config = CONFIG_POR_DEFECTO } = useConfigProyectos();
  const { data: lineas = [] } = useLineas(p.id);
  const { data: horas = [] } = useHoras(p.id);
  const { data: facturas = [] } = useFacturasProyecto(p.id);
  const apuntar = useApuntarHoras();
  const borrarHoras = useBorrarHoras();
  const guardar = useGuardarProyecto();
  const [nueva, setNueva] = useState({ categoria_mo: "oficial" as CategoriaMo, horas: "", fecha: hoy(), nota: "" });
  const [viajes, setViajes] = useState(String(p.viajes_reales));
  useEffect(() => setViajes(String(p.viajes_reales)), [p.viajes_reales]);

  const r = resumenCostes({ lineas, horas, facturas, viajesReales: p.viajes_reales, distanciaKm: p.distancia_km, config });
  const minimo = config.multiplicador_minimo;
  const materialBajo = r.multMaterialReal != null && r.multMaterialReal + 1e-9 < minimo;
  const filaMaterial = r.filas.find((f) => f.clave === "material");
  const faltan = materialBajo && filaMaterial ? redondear(filaMaterial.real * minimo - r.ventaMaterial) : 0;

  async function apuntarHoras() {
    const h = leerNumero(nueva.horas);
    if (h <= 0) return toast.error("Pon las horas.");
    try {
      await apuntar.mutateAsync({ proyecto_id: p.id, categoria_mo: nueva.categoria_mo, horas: h, fecha: nueva.fecha || hoy(), nota: nueva.nota || null });
      setNueva((x) => ({ ...x, horas: "", nota: "" }));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function guardarViajes() {
    try {
      await guardar.mutateAsync({ id: p.id, viajes_reales: Math.max(0, Math.round(leerNumero(viajes))) });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const dif = (a: number, b: number) => {
    const d = redondear(b - a);
    if (Math.abs(d) < 0.005) return <span className="text-muted-foreground">—</span>;
    return <span className={d > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}>{d > 0 ? "+" : "−"}{euros(Math.abs(d))}</span>;
  };

  return (
    <div className="space-y-4">
      <div className={`overflow-auto rounded-md border ${ALTO_TABLA_CON_CABECERA_FIJA}`}>
        <table className="w-full min-w-[560px] text-sm">
          <thead className={`${CABECERA_FIJA} text-left text-xs text-muted-foreground`}>
            <tr>
              <th className="px-2 py-2 font-medium">Concepto (sin IVA)</th>
              <th className="px-2 py-2 text-right font-medium">Previsto</th>
              <th className="px-2 py-2 text-right font-medium">Real</th>
              <th className="px-2 py-2 text-right font-medium">Diferencia</th>
            </tr>
          </thead>
          <tbody>
            {r.filas.map((f) => (
              <tr key={f.clave} className="border-t">
                <td className="px-2 py-2">
                  {f.etiqueta}
                  {f.clave === "mano_obra" && (
                    <span className="block text-xs text-muted-foreground">
                      Previstas: {CATEGORIAS_MO.filter((c) => r.horasPrevistas[c.valor]).map((c) => `${r.horasPrevistas[c.valor]} h ${c.etiqueta.toLowerCase()}`).join(", ") || "ninguna"}
                      {" · "}Reales: {CATEGORIAS_MO.filter((c) => r.horasReales[c.valor]).map((c) => `${r.horasReales[c.valor]} h ${c.etiqueta.toLowerCase()}`).join(", ") || "ninguna"}
                    </span>
                  )}
                  {f.clave === "desplazamiento" && (
                    <span className="block text-xs text-muted-foreground">{r.viajesPrevistos} viajes previstos · {p.viajes_reales} reales · {euros(precioViaje(p.distancia_km, config.euros_cada_10km))} por viaje</span>
                  )}
                </td>
                <td className="px-2 py-2 text-right">{euros(f.previsto)}</td>
                <td className="px-2 py-2 text-right">{euros(f.real)}</td>
                <td className="px-2 py-2 text-right">{dif(f.previsto, f.real)}</td>
              </tr>
            ))}
            <tr className="border-t-2 font-semibold">
              <td className="px-2 py-2">Coste total</td>
              <td className="px-2 py-2 text-right">{euros(r.costePrevisto)}</td>
              <td className="px-2 py-2 text-right">{euros(r.costeReal)}</td>
              <td className="px-2 py-2 text-right">{dif(r.costePrevisto, r.costeReal)}</td>
            </tr>
            <tr className="border-t">
              <td className="px-2 py-2">Precio al cliente</td>
              <td className="px-2 py-2 text-right">{euros(r.precio)}</td>
              <td className="px-2 py-2 text-right">{euros(r.precio)}</td>
              <td />
            </tr>
            <tr className="border-t font-semibold">
              <td className="px-2 py-2">Beneficio</td>
              <td className={cn("px-2 py-2 text-right", tono(r.precio ? r.beneficioPrevisto > 0 : null))}>{euros(r.beneficioPrevisto)} ({porcentaje(r.margenPrevisto)})</td>
              <td className={cn("px-2 py-2 text-right", tono(r.precio ? r.beneficioReal > 0 && !materialBajo : null))}>{euros(r.beneficioReal)} ({porcentaje(r.margenReal)})</td>
              <td className="px-2 py-2 text-right">{dif(r.beneficioReal, r.beneficioPrevisto)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className={cn("rounded-md border p-3 text-sm", materialBajo ? "border-red-300 bg-red-50/60 dark:bg-red-950/20" : "")}>
        <p className="font-medium">
          Material: venta a {veces(r.multMaterialPrevisto)} del coste previsto
          {r.multMaterialReal != null ? ` y a ${veces(r.multMaterialReal)} del coste real` : " (sin facturas asignadas todavía)"}
        </p>
        {materialBajo ? (
          <p className={tono(false)}>Con las facturas reales baja de tu mínimo ×{minimo}. Para cumplirlo habría que cobrar {euros(faltan)} más por el material, o repercutir el sobrecoste al cliente.</p>
        ) : (
          <p className="text-muted-foreground">Tu mínimo es ×{minimo}. El {config.material_general_pct} % de material general es fijo: no cuenta unidades.</p>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2 rounded-md border p-3" aria-label="Horas reales">
          <h3 className="text-sm font-medium">Horas reales</h3>
          {puedeEditar && (
            <div className="flex flex-wrap items-center gap-1">
              <Selector value={nueva.categoria_mo} onChange={(v) => setNueva((x) => ({ ...x, categoria_mo: v as CategoriaMo }))} className="h-9 w-28" id="ch-cat">
                {CATEGORIAS_MO.map((c) => <option key={c.valor} value={c.valor}>{c.etiqueta}</option>)}
              </Selector>
              <Input aria-label="Horas" className="h-9 w-20" inputMode="decimal" placeholder="h" value={nueva.horas} onChange={(e) => setNueva((x) => ({ ...x, horas: e.target.value }))} />
              <Input aria-label="Fecha" type="date" className="h-9 w-36" value={nueva.fecha} onChange={(e) => setNueva((x) => ({ ...x, fecha: e.target.value }))} />
              <Button size="sm" onClick={apuntarHoras} disabled={apuntar.isPending}>{apuntar.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Añadir</Button>
            </div>
          )}
          {horas.length === 0 ? <p className="text-sm text-muted-foreground">Sin horas apuntadas.</p> : (
            <ul className="divide-y text-sm">
              {horas.map((h) => (
                <li key={h.id} className="flex items-center gap-2 py-1.5">
                  <span className="flex-1">{new Date(`${h.fecha}T12:00:00`).toLocaleDateString("es-ES")} · {etiquetaMo(h.categoria_mo)} · {h.horas} h</span>
                  <span className="text-xs text-muted-foreground">{euros(h.horas * config.mano_obra[h.categoria_mo].coste)}</span>
                  {puedeEditar && (
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Quitar estas horas" onClick={() => borrarHoras.mutate({ id: h.id, proyecto_id: p.id })}><Trash2 className="h-4 w-4" /></Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="space-y-2 rounded-md border p-3" aria-label="Viajes reales">
          <h3 className="text-sm font-medium">Viajes reales a la obra</h3>
          <p className="text-xs text-muted-foreground">{euros(precioViaje(p.distancia_km, config.euros_cada_10km))} por viaje ({p.distancia_km} km de ida, {config.euros_cada_10km} € cada 10 km).</p>
          <div className="flex items-center gap-1">
            <Input aria-label="Viajes reales" className="h-9 w-24" inputMode="numeric" disabled={!puedeEditar} value={viajes} onChange={(e) => setViajes(e.target.value)} />
            {puedeEditar && <Button size="sm" variant="outline" onClick={guardarViajes} disabled={guardar.isPending}>Guardar</Button>}
          </div>
        </section>
      </div>
    </div>
  );
}
