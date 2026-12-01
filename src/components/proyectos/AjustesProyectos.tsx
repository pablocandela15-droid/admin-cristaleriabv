import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfigProyectos, useGuardarConfigProyectos } from "@/hooks/useProyectos";
import { CATEGORIAS_MO, COMPLEJIDADES, CONFIG_POR_DEFECTO, type CategoriaMo, type Complejidad, type ConfigProyectos } from "@/lib/proyectos/tipos";
import { Campo, leerNumero } from "./comunes";

const aTexto = (c: ConfigProyectos) => ({
  mano_obra: Object.fromEntries(CATEGORIAS_MO.map((m) => [m.valor, { coste: String(c.mano_obra[m.valor].coste), venta: String(c.mano_obra[m.valor].venta) }])) as Record<CategoriaMo, { coste: string; venta: string }>,
  euros_cada_10km: String(c.euros_cada_10km),
  multiplicador_minimo: String(c.multiplicador_minimo),
  material_general_pct: String(c.material_general_pct),
  cobro_presupuesto: Object.fromEntries(COMPLEJIDADES.map((x) => [x.valor, String(c.cobro_presupuesto[x.valor])])) as Record<Complejidad, string>,
  validez_dias: String(c.validez_dias),
});

/** Reglas de precio de Proyectos: mano de obra, desplazamiento, mínimo ×2, material general y cobro del presupuesto. */
export function AjustesProyectos({ puedeEditar }: { puedeEditar: boolean }) {
  const { data: config = CONFIG_POR_DEFECTO } = useConfigProyectos();
  const guardar = useGuardarConfigProyectos();
  const [f, setF] = useState(() => aTexto(config));
  useEffect(() => setF(aTexto(config)), [config]);
  const ro = !puedeEditar;

  async function guardarAjustes() {
    try {
      await guardar.mutateAsync({
        mano_obra: Object.fromEntries(CATEGORIAS_MO.map((m) => [m.valor, { coste: leerNumero(f.mano_obra[m.valor].coste), venta: leerNumero(f.mano_obra[m.valor].venta) }])) as ConfigProyectos["mano_obra"],
        euros_cada_10km: leerNumero(f.euros_cada_10km),
        multiplicador_minimo: leerNumero(f.multiplicador_minimo),
        material_general_pct: leerNumero(f.material_general_pct),
        cobro_presupuesto: Object.fromEntries(COMPLEJIDADES.map((x) => [x.valor, leerNumero(f.cobro_presupuesto[x.valor])])) as ConfigProyectos["cobro_presupuesto"],
        validez_dias: Math.round(leerNumero(f.validez_dias)),
      });
      toast.success("Ajustes guardados. Se usan en los presupuestos nuevos y en el coste real.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="max-w-3xl space-y-4">
      <fieldset className="rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">Mano de obra (€ por hora)</legend>
        <div className="grid grid-cols-3 gap-2 text-sm">
          <span className="text-xs text-muted-foreground">Categoría</span><span className="text-xs text-muted-foreground">Coste</span><span className="text-xs text-muted-foreground">Venta al cliente</span>
          {CATEGORIAS_MO.map((m) => (
            <div key={m.valor} className="contents">
              <span className="self-center">{m.etiqueta}</span>
              <Input aria-label={`Coste por hora de ${m.etiqueta}`} disabled={ro} inputMode="decimal" value={f.mano_obra[m.valor].coste}
                onChange={(e) => setF((x) => ({ ...x, mano_obra: { ...x.mano_obra, [m.valor]: { ...x.mano_obra[m.valor], coste: e.target.value } } }))} />
              <Input aria-label={`Venta por hora de ${m.etiqueta}`} disabled={ro} inputMode="decimal" value={f.mano_obra[m.valor].venta}
                onChange={(e) => setF((x) => ({ ...x, mano_obra: { ...x.mano_obra, [m.valor]: { ...x.mano_obra[m.valor], venta: e.target.value } } }))} />
            </div>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo id="aj-km" etiqueta="Desplazamiento: € cada 10 km (por viaje)" ayuda="Cuenta los km de ida desde el taller, por cada 10 km o fracción.">
          <Input id="aj-km" disabled={ro} inputMode="decimal" value={f.euros_cada_10km} onChange={(e) => setF((x) => ({ ...x, euros_cada_10km: e.target.value }))} />
        </Campo>
        <Campo id="aj-mult" etiqueta="Material: mínimo de veces su coste" ayuda="El presupuesto avisa si el material se vende por debajo.">
          <Input id="aj-mult" disabled={ro} inputMode="decimal" value={f.multiplicador_minimo} onChange={(e) => setF((x) => ({ ...x, multiplicador_minimo: e.target.value }))} />
        </Campo>
        <Campo id="aj-gen" etiqueta="Material general (% fijo)" ayuda="Siliconas, tornillos… sobre el material de cada proyecto.">
          <Input id="aj-gen" disabled={ro} inputMode="decimal" value={f.material_general_pct} onChange={(e) => setF((x) => ({ ...x, material_general_pct: e.target.value }))} />
        </Campo>
        <Campo id="aj-val" etiqueta="Validez de los presupuestos (días)">
          <Input id="aj-val" disabled={ro} inputMode="numeric" value={f.validez_dias} onChange={(e) => setF((x) => ({ ...x, validez_dias: e.target.value }))} />
        </Campo>
      </div>
      <fieldset className="rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">Cobro del presupuesto según su complejidad (€, sin IVA)</legend>
        <p className="mb-2 text-xs text-muted-foreground">Se suma al desplazamiento de la visita. Si el cliente acepta, se descuenta del precio final.</p>
        <div className="grid grid-cols-3 gap-2">
          {COMPLEJIDADES.map((c) => (
            <Campo key={c.valor} id={`aj-c-${c.valor}`} etiqueta={c.etiqueta}>
              <Input id={`aj-c-${c.valor}`} disabled={ro} inputMode="decimal" value={f.cobro_presupuesto[c.valor]}
                onChange={(e) => setF((x) => ({ ...x, cobro_presupuesto: { ...x.cobro_presupuesto, [c.valor]: e.target.value } }))} />
            </Campo>
          ))}
        </div>
      </fieldset>
      {puedeEditar && <Button onClick={guardarAjustes} disabled={guardar.isPending}>{guardar.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Guardar ajustes</Button>}
    </div>
  );
}
