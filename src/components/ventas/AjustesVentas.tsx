import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { confirmar } from "@/components/ui/confirmar";
import { Campo, leerNumero } from "@/components/proyectos/comunes";
import { useBorrarFormaPago, useConfigVentas, useFormasPago, useGuardarConfigVentas, useGuardarFormaPago } from "@/hooks/useVentas";
import { useConfigConta } from "@/hooks/useContabilidad";
import { CONFIG_VENTAS_POR_DEFECTO, type ConfigVentas, type FormaPago } from "@/lib/ventas/tipos";
import { Etiqueta } from "./comunes";
import { ImportarFactusol } from "./ImportarFactusol";
import { SeriesFactusol } from "./SeriesFactusol";
import { SeguridadVentas } from "@/components/candado/SeguridadVentas";

type Form = Record<keyof ConfigVentas, string>;
const aForm = (c: ConfigVentas): Form => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v == null ? "" : typeof v === "number" ? String(v).replace(".", ",") : String(v)])) as Form;
const NUMERICOS: (keyof ConfigVentas)[] = ["iva_general", "iva_reducido", "iva_superreducido", "recargo_general", "recargo_reducido", "recargo_superreducido"];
const SERIES: (keyof ConfigVentas)[] = ["serie_presupuesto", "serie_albaran", "serie_factura", "serie_rectificativa"];

/** Ajustes de Ventas: datos de la empresa que salen en los documentos, IVA, series, textos al pie, formas de pago e importación de Factusol. */
export function AjustesVentas({ puedeEditar }: { puedeEditar: boolean }) {
  const { data: configLeida } = useConfigVentas();
  const guardar = useGuardarConfigVentas();
  const config = configLeida ?? CONFIG_VENTAS_POR_DEFECTO;
  const [f, setF] = useState<Form>(() => aForm(config));
  const [inicial, setInicial] = useState(() => JSON.stringify(aForm(config)));
  useEffect(() => {
    const nuevo = aForm(config);
    setF(nuevo);
    setInicial(JSON.stringify(nuevo));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando llega una configuración distinta de la base
  }, [JSON.stringify(config)]);
  const sucio = JSON.stringify(f) !== inicial;
  const campo = (id: string, etiqueta: string, k: keyof ConfigVentas, extra?: { className?: string; modo?: "decimal" | "numeric" | "tel" | "email"; max?: number; derecha?: boolean; ayuda?: string }) => (
    <Campo id={id} etiqueta={etiqueta} className={extra?.className} ayuda={extra?.ayuda}>
      <Input id={id} inputMode={extra?.modo} maxLength={extra?.max} disabled={!puedeEditar} className={extra?.derecha ? "text-right" : undefined} value={f[k]}
        onChange={(e) => setF((x) => ({ ...x, [k]: SERIES.includes(k) ? e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") : e.target.value }))} />
    </Campo>
  );

  async function guardarAjustes() {
    const cambios: Record<string, string | number | null> = {};
    for (const k of Object.keys(f) as (keyof ConfigVentas)[]) {
      if (NUMERICOS.includes(k)) {
        const v = leerNumero(f[k]);
        if (v < 0 || v > 100) return toast.error("Los tipos de IVA y de recargo van de 0 a 100 %.");
        cambios[k] = v;
      } else if (k === "validez_presupuesto_dias") {
        const v = Math.round(leerNumero(f[k]));
        if (v < 1 || v > 365) return toast.error("La validez de los presupuestos va de 1 a 365 días.");
        cambios[k] = v;
      } else if (SERIES.includes(k)) {
        if (!f[k].trim()) return toast.error("Las series no pueden quedar vacías.");
        cambios[k] = f[k].trim();
      } else cambios[k] = f[k].trim() || null;
    }
    if (cambios.serie_rectificativa === cambios.serie_factura) return toast.error("Las rectificativas necesitan una serie distinta de la de las facturas.");
    try {
      await guardar.mutateAsync(cambios as Partial<ConfigVentas>);
      toast.success("Ajustes guardados.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-md border p-3 sm:p-4">
        <div>
          <h3 className="font-medium">Datos de la empresa</h3>
          <p className="text-sm text-muted-foreground">Salen en la cabecera de presupuestos, albaranes y facturas.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-6">
          {campo("aj-razon", "Razón social", "razon_social", { className: "sm:col-span-3" })}
          {campo("aj-comercial", "Nombre comercial", "nombre_comercial", { className: "sm:col-span-2" })}
          {campo("aj-nif", "NIF", "nif", { className: "sm:col-span-1", max: 20 })}
          {campo("aj-dir", "Dirección", "direccion", { className: "sm:col-span-3" })}
          {campo("aj-cp", "C. P.", "cp", { className: "sm:col-span-1", max: 12 })}
          {campo("aj-pob", "Población", "poblacion", { className: "sm:col-span-1" })}
          {campo("aj-prov", "Provincia", "provincia", { className: "sm:col-span-1" })}
          {campo("aj-tel", "Teléfono", "telefono", { className: "sm:col-span-2", modo: "tel" })}
          {campo("aj-mail", "Email", "email", { className: "sm:col-span-2", modo: "email" })}
          {campo("aj-web", "Web", "web", { className: "sm:col-span-2" })}
          {campo("aj-reg", "Registro mercantil (si es una sociedad)", "registro_mercantil", { className: "sm:col-span-3" })}
          {campo("aj-iban", "IBAN para los cobros por transferencia", "iban", { className: "sm:col-span-3" })}
        </div>
      </section>

      <section className="space-y-3 rounded-md border p-3 sm:p-4">
        <h3 className="font-medium">IVA, series y presupuestos</h3>
        <div className="grid gap-3 sm:grid-cols-6">
          {campo("aj-iva1", "IVA general %", "iva_general", { modo: "decimal", derecha: true })}
          {campo("aj-iva2", "IVA reducido %", "iva_reducido", { modo: "decimal", derecha: true })}
          {campo("aj-iva3", "IVA superreducido %", "iva_superreducido", { modo: "decimal", derecha: true })}
          {campo("aj-re1", "Recargo general %", "recargo_general", { modo: "decimal", derecha: true })}
          {campo("aj-re2", "Recargo reducido %", "recargo_reducido", { modo: "decimal", derecha: true })}
          {campo("aj-re3", "Recargo superreducido %", "recargo_superreducido", { modo: "decimal", derecha: true })}
          {campo("aj-s1", "Serie de presupuestos", "serie_presupuesto", { max: 4 })}
          {campo("aj-s2", "Serie de albaranes", "serie_albaran", { max: 4 })}
          {campo("aj-s3", "Serie de facturas", "serie_factura", { max: 4 })}
          {campo("aj-s4", "Serie de rectificativas", "serie_rectificativa", { max: 4 })}
          {campo("aj-val", "Validez del presupuesto (días)", "validez_presupuesto_dias", { modo: "numeric", derecha: true, className: "sm:col-span-2" })}
        </div>
        <p className="text-xs text-muted-foreground">
          Cada serie lleva su propia numeración por año. Si vas a seguir usando Factusol a la vez, pon aquí series que Factusol no use, para que los números no choquen.
        </p>
      </section>

      <section className="space-y-3 rounded-md border p-3 sm:p-4">
        <div>
          <h3 className="font-medium">Textos al pie</h3>
          <p className="text-sm text-muted-foreground">Condiciones, plazos, protección de datos… Lo que pongas sale al final de cada documento de ese tipo.</p>
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          {(["pie_presupuesto", "pie_albaran", "pie_factura"] as const).map((k) => (
            <Campo key={k} id={`aj-${k}`} etiqueta={k === "pie_presupuesto" ? "Presupuestos" : k === "pie_albaran" ? "Albaranes" : "Facturas"}>
              <Textarea id={`aj-${k}`} rows={4} disabled={!puedeEditar} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} />
            </Campo>
          ))}
        </div>
      </section>

      {puedeEditar && (
        <div className="sticky bottom-2 z-10 flex justify-end">
          <Button onClick={guardarAjustes} disabled={!sucio || guardar.isPending} className="shadow">{sucio ? "Guardar los ajustes" : "Ajustes guardados"}</Button>
        </div>
      )}

      <FormasDePago puedeEditar={puedeEditar} />
      <ImportarFactusol puedeEditar={puedeEditar} />
      <SeriesFactusol />
      <SeguridadVentas />
    </div>
  );
}

function FormasDePago({ puedeEditar }: { puedeEditar: boolean }) {
  const { data: formas = [] } = useFormasPago();
  const guardar = useGuardarFormaPago();
  const borrar = useBorrarFormaPago();
  const [nueva, setNueva] = useState({ codigo: "", descripcion: "", dias: "" });
  const [cuentas, setCuentas] = useState<Record<string, string>>({});
  /** La cuenta de cobro solo se enseña si ContaGlass está puesto en la base. */
  const hayConta = !!useConfigConta().data;

  /** «30, 60» → [30, 60]; vacío = al contado. null si hay algo que no es un número de días. */
  const leerDias = (t: string): number[] | null => {
    const partes = t.split(/[\s,;/]+/).filter(Boolean);
    const dias = partes.map((p) => Number(p));
    return dias.every((d) => Number.isInteger(d) && d >= 0 && d <= 720) && dias.length <= 12 ? dias : null;
  };

  async function anadir() {
    const dias = leerDias(nueva.dias);
    if (!nueva.codigo.trim() || !nueva.descripcion.trim()) return toast.error("Pon el código y el nombre de la forma de pago.");
    if (!dias) return toast.error("Los vencimientos son días separados por comas: «30, 60». Déjalo vacío si es al contado.");
    try {
      await guardar.mutateAsync({ codigo: nueva.codigo.trim().toUpperCase(), descripcion: nueva.descripcion.trim(), dias, efectivo: false, activo: true });
      setNueva({ codigo: "", descripcion: "", dias: "" });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function cambiar(fp: FormaPago, cambios: Partial<FormaPago>) {
    try {
      await guardar.mutateAsync({ ...fp, ...cambios });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function cambiarCuenta(fp: FormaPago) {
    const cuenta = cuentas[fp.id];
    if (cuenta === undefined || cuenta === (fp.cuenta_cobro ?? "")) return;
    if (cuenta && (cuenta.length < 3 || cuenta.length > 12)) return toast.error("La cuenta tiene entre 3 y 12 dígitos.");
    await cambiar(fp, { cuenta_cobro: cuenta || null });
    setCuentas(({ [fp.id]: _q, ...resto }) => resto);
  }
  async function quitar(fp: FormaPago) {
    if (!(await confirmar({ titulo: `Borrar «${fp.descripcion}»`, descripcion: "Los documentos y clientes que la usan se quedan sin forma de pago. Si solo quieres que deje de ofrecerse, desactívala.", accion: "Borrar" }))) return;
    try {
      await borrar.mutateAsync(fp.id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <section className="space-y-3 rounded-md border p-3 sm:p-4">
      <div>
        <h3 className="font-medium">Formas de pago</h3>
        <p className="text-sm text-muted-foreground">
          Los vencimientos son los días desde la fecha de la factura («30, 60» son dos plazos). Sin días, es al contado.
          {hayConta && " La cuenta es la de caja o banco de ContaGlass a la que van sus cobros (vacía: la caja si es en efectivo y el banco si no)."}
        </p>
      </div>
      {formas.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no hay formas de pago. Añade las tuyas o tráelas de Factusol.</p> : (
        <ul className="divide-y text-sm">
          {formas.map((fp) => (
            <li key={fp.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
              <span className="w-14 shrink-0 text-xs text-muted-foreground">{fp.codigo}</span>
              <span className={fp.activo ? "min-w-0 flex-1 truncate" : "min-w-0 flex-1 truncate text-muted-foreground line-through"}>{fp.descripcion}</span>
              <span className="text-muted-foreground">{fp.dias.length ? `a ${fp.dias.join(", ")} días` : "al contado"}</span>
              {fp.origen === "factusol" && <Etiqueta tono="gris">De Factusol</Etiqueta>}
              {puedeEditar && hayConta && (
                <Input aria-label={`Cuenta de cobro de ${fp.descripcion}`} placeholder="Cuenta" inputMode="numeric" maxLength={12} className="h-9 w-28" value={cuentas[fp.id] ?? fp.cuenta_cobro ?? ""}
                  onChange={(e) => setCuentas((x) => ({ ...x, [fp.id]: e.target.value.replace(/\D/g, "") }))} onBlur={() => cambiarCuenta(fp)} onKeyDown={(e) => e.key === "Enter" && cambiarCuenta(fp)} />
              )}
              {puedeEditar && (
                <>
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={fp.efectivo} onChange={(e) => cambiar(fp, { efectivo: e.target.checked })} />Efectivo</label>
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={fp.activo} onChange={(e) => cambiar(fp, { activo: e.target.checked })} />Activa</label>
                  <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label={`Borrar ${fp.descripcion}`} onClick={() => quitar(fp)}><Trash2 /></Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {puedeEditar && (
        <div className="grid items-end gap-2 border-t pt-3 sm:grid-cols-12">
          <Campo id="fp-cod" etiqueta="Código" className="sm:col-span-2"><Input id="fp-cod" maxLength={10} value={nueva.codigo} onChange={(e) => setNueva({ ...nueva, codigo: e.target.value })} /></Campo>
          <Campo id="fp-des" etiqueta="Nombre" className="sm:col-span-5"><Input id="fp-des" value={nueva.descripcion} onChange={(e) => setNueva({ ...nueva, descripcion: e.target.value })} /></Campo>
          <Campo id="fp-dias" etiqueta="Vencimientos (días)" className="sm:col-span-3"><Input id="fp-dias" placeholder="30, 60" value={nueva.dias} onChange={(e) => setNueva({ ...nueva, dias: e.target.value })} onKeyDown={(e) => e.key === "Enter" && anadir()} /></Campo>
          <Button className="sm:col-span-2" onClick={anadir} disabled={guardar.isPending}><Plus />Añadir</Button>
        </div>
      )}
    </section>
  );
}
