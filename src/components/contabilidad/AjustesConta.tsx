import { useEffect, useState } from "react";
import { Lock, LockOpen, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { confirmar } from "@/components/ui/confirmar";
import { Campo, Selector } from "@/components/proyectos/comunes";
import { Etiqueta } from "@/components/ventas/comunes";
import { useGuardarConfigConta, useGuardarEjercicio } from "@/hooks/useContabilidad";
import type { ConfigConta, DesgloseEnlace, EjercicioConta } from "@/lib/contabilidad/tipos";
import { fechaCorta } from "@/lib/ventas/calculos";
import { ImportarContasol } from "./ImportarContasol";
import { SeguridadVentas } from "@/components/candado/SeguridadVentas";

const CUENTAS: { clave: keyof ConfigConta; etiqueta: string; ayuda?: string; opcional?: boolean }[] = [
  { clave: "raiz_clientes", etiqueta: "Raíz de las cuentas de clientes", ayuda: "La cuenta de cada cliente es esta raíz más su código: 430 + 12 = 43000012." },
  { clave: "cuenta_ventas", etiqueta: "Ventas" },
  { clave: "cuenta_devoluciones", etiqueta: "Devoluciones de ventas", ayuda: "Para las rectificativas. Vacía: van a la cuenta de ventas, en negativo.", opcional: true },
  { clave: "cuenta_iva_repercutido", etiqueta: "IVA repercutido" },
  { clave: "cuenta_recargo_repercutido", etiqueta: "Recargo de equivalencia", ayuda: "Vacía: va a la cuenta del IVA repercutido.", opcional: true },
  { clave: "cuenta_retenciones", etiqueta: "Retenciones que nos practican" },
  { clave: "cuenta_caja", etiqueta: "Caja (cobros en efectivo)" },
  { clave: "cuenta_banco", etiqueta: "Banco (el resto de cobros)", ayuda: "Cada forma de pago de FactuGlass puede llevar su propia cuenta." },
];

// Facturas recibidas de proveedor («Traer facturas»): solo si la base ya las tiene (migración 20261216200000).
const CUENTAS_COMPRAS: { clave: keyof ConfigConta; etiqueta: string; ayuda?: string }[] = [
  { clave: "raiz_proveedores", etiqueta: "Raíz de las cuentas de proveedores", ayuda: "Un proveedor nuevo es esta raíz más el siguiente número libre: 40000001." },
  { clave: "raiz_acreedores", etiqueta: "Raíz de las cuentas de acreedores", ayuda: "Para quien presta servicios (gestoría, luz, teléfono…)." },
  { clave: "cuenta_compras", etiqueta: "Gasto si no hay otra propuesta", ayuda: "Compras de mercaderías. La lista propone antes la usada con el proveedor o la de la IA." },
  { clave: "cuenta_iva_soportado", etiqueta: "IVA soportado" },
  { clave: "cuenta_retenciones_practicadas", etiqueta: "Retenciones que practicamos", ayuda: "IRPF de profesionales (4751)." },
];

type Form = Record<keyof ConfigConta, string>;
const aForm = (c: ConfigConta): Form => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v == null ? "" : String(v)])) as Form;

/** Ajustes de ContaGlass: el enlace con FactuGlass (lo que en Factusol es «Enlace contable»), los ejercicios y la importación de ContaSOL. */
export function AjustesConta({ config, ejercicios, puedeEditar }: { config: ConfigConta; ejercicios: EjercicioConta[]; puedeEditar: boolean }) {
  const guardar = useGuardarConfigConta();
  const [f, setF] = useState<Form>(() => aForm(config));
  const [inicial, setInicial] = useState(() => JSON.stringify(aForm(config)));
  useEffect(() => {
    const nuevo = aForm(config);
    setF(nuevo);
    setInicial(JSON.stringify(nuevo));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando llega una configuración distinta de la base
  }, [JSON.stringify(config)]);
  const sucio = JSON.stringify(f) !== inicial;
  const conCompras = config.raiz_proveedores !== undefined;

  async function guardarAjustes() {
    const digitos = Math.round(Number(f.digitos));
    if (!(digitos >= 5 && digitos <= 12)) return toast.error("Las cuentas auxiliares tienen entre 5 y 12 dígitos.");
    const cambios: Record<string, string | number | boolean | null> = {
      digitos, enlace_iva: f.enlace_iva === "true", enlace_desglose: f.enlace_desglose, concepto_con_nombre: f.concepto_con_nombre === "true",
      texto_factura: f.texto_factura.trim(), texto_cobro: f.texto_cobro.trim(),
    };
    for (const c of CUENTAS) {
      const v = f[c.clave].replace(/\D/g, "");
      if (!v && !c.opcional) return toast.error(`Falta la cuenta de «${c.etiqueta}».`);
      if (v && (v.length < 3 || v.length > digitos)) return toast.error(`La cuenta de «${c.etiqueta}» tiene que tener entre 3 y ${digitos} dígitos.`);
      cambios[c.clave] = v || null;
    }
    if (conCompras) {
      for (const c of CUENTAS_COMPRAS) {
        const v = (f[c.clave] ?? "").replace(/\D/g, "");
        const raiz = c.clave.startsWith("raiz_");
        if (!v) return toast.error(`Falta la cuenta de «${c.etiqueta}».`);
        if (v.length < 3 || v.length > (raiz ? 4 : digitos)) return toast.error(`La cuenta de «${c.etiqueta}» tiene que tener entre 3 y ${raiz ? 4 : digitos} dígitos.`);
        cambios[c.clave] = v;
      }
      cambios.texto_factura_recibida = (f.texto_factura_recibida ?? "").trim();
    }
    try {
      await guardar.mutateAsync(cambios as Partial<ConfigConta>);
      toast.success("Ajustes guardados.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-md border p-3 sm:p-4">
        <div>
          <h3 className="font-medium">Enlace con FactuGlass</h3>
          <p className="text-sm text-muted-foreground">
            Con qué cuentas pasan a la contabilidad las facturas emitidas y los cobros de FactuGlass («Traer facturas» en el Diario, o «Pasar a ContaGlass» en cada factura).
            Se pueden escribir cortas: «700» es la cuenta 700 completada con ceros.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CUENTAS.map((c) => (
            <Campo key={c.clave} id={`ac-${c.clave}`} etiqueta={c.etiqueta} ayuda={c.ayuda}>
              <Input id={`ac-${c.clave}`} inputMode="numeric" maxLength={12} disabled={!puedeEditar} value={f[c.clave]} onChange={(e) => setF((x) => ({ ...x, [c.clave]: e.target.value.replace(/\D/g, "") }))} />
            </Campo>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Campo id="ac-desglose" etiqueta="Las ventas se apuntan" className="lg:col-span-2"
            ayuda="Por familia o por artículo: cada línea va a la cuenta de ventas de su familia o de su artículo (se pone en FactuGlass › Artículos); las que no tengan, a la general.">
            <Selector id="ac-desglose" disabled={!puedeEditar} value={f.enlace_desglose} onChange={(v) => setF((x) => ({ ...x, enlace_desglose: v as DesgloseEnlace }))}>
              <option value="ninguno">Todas en la cuenta de ventas</option>
              <option value="familia">En la cuenta de la familia de cada artículo</option>
              <option value="articulo">En la cuenta de cada artículo</option>
            </Selector>
          </Campo>
          <Campo id="ac-tfac" etiqueta="Concepto del asiento de una factura"><Input id="ac-tfac" maxLength={40} disabled={!puedeEditar} value={f.texto_factura} onChange={(e) => setF((x) => ({ ...x, texto_factura: e.target.value }))} /></Campo>
          <Campo id="ac-tcob" etiqueta="Concepto del asiento de un cobro"><Input id="ac-tcob" maxLength={40} disabled={!puedeEditar} value={f.texto_cobro} onChange={(e) => setF((x) => ({ ...x, texto_cobro: e.target.value }))} /></Campo>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" disabled={!puedeEditar} checked={f.enlace_iva === "true"} onChange={(e) => setF((x) => ({ ...x, enlace_iva: String(e.target.checked) }))} />Apuntar cada factura en el libro de IVA repercutido</label>
          <label className="flex items-center gap-2"><input type="checkbox" disabled={!puedeEditar} checked={f.concepto_con_nombre === "true"} onChange={(e) => setF((x) => ({ ...x, concepto_con_nombre: String(e.target.checked) }))} />Añadir el nombre del cliente al concepto</label>
        </div>
      </section>

      {conCompras && (
        <section className="space-y-3 rounded-md border p-3 sm:p-4">
          <div>
            <h3 className="font-medium">Facturas de proveedor</h3>
            <p className="text-sm text-muted-foreground">
              Con qué cuentas pasan a la contabilidad las facturas recibidas («Traer facturas» en el Diario). La cuenta de gasto de cada factura sale de lo usado antes con
              ese proveedor o de la IA; estas son las de partida.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {CUENTAS_COMPRAS.map((c) => (
              <Campo key={c.clave} id={`ac-${c.clave}`} etiqueta={c.etiqueta} ayuda={c.ayuda}>
                <Input id={`ac-${c.clave}`} inputMode="numeric" maxLength={12} disabled={!puedeEditar} value={f[c.clave] ?? ""} onChange={(e) => setF((x) => ({ ...x, [c.clave]: e.target.value.replace(/\D/g, "") }))} />
              </Campo>
            ))}
            <Campo id="ac-tfrec" etiqueta="Concepto del asiento de una factura recibida">
              <Input id="ac-tfrec" maxLength={40} disabled={!puedeEditar} value={f.texto_factura_recibida ?? ""} onChange={(e) => setF((x) => ({ ...x, texto_factura_recibida: e.target.value }))} />
            </Campo>
          </div>
        </section>
      )}

      <section className="space-y-3 rounded-md border p-3 sm:p-4">
        <h3 className="font-medium">Cuentas</h3>
        <div className="grid gap-3 sm:grid-cols-4">
          <Campo id="ac-digitos" etiqueta="Dígitos de las cuentas auxiliares" ayuda="Las que admiten apuntes. Solo se puede cambiar mientras no haya ninguno.">
            <Input id="ac-digitos" inputMode="numeric" className="text-right" maxLength={2} disabled={!puedeEditar} value={f.digitos} onChange={(e) => setF((x) => ({ ...x, digitos: e.target.value.replace(/\D/g, "") }))} />
          </Campo>
        </div>
      </section>

      {puedeEditar && (
        <div className="flex items-center gap-3">
          <Button onClick={guardarAjustes} disabled={!sucio || guardar.isPending}>Guardar los ajustes</Button>
          {sucio && <span className="text-sm text-muted-foreground">Hay cambios sin guardar.</span>}
        </div>
      )}

      <EjerciciosConta ejercicios={ejercicios} puedeEditar={puedeEditar} />
      <ImportarContasol puedeEditar={puedeEditar} />
      <SeguridadVentas />
    </div>
  );
}

/** Ejercicios: sus fechas y si están cerrados. En uno cerrado no se añade, cambia ni borra nada. */
function EjerciciosConta({ ejercicios, puedeEditar }: { ejercicios: EjercicioConta[]; puedeEditar: boolean }) {
  const guardar = useGuardarEjercicio();
  const [nuevo, setNuevo] = useState<{ ejercicio: string; inicio: string; fin: string } | null>(null);

  async function cambiar(e: EjercicioConta, cerrado: boolean) {
    if (cerrado && !(await confirmar({ titulo: `Cerrar el ejercicio ${e.ejercicio}`, descripcion: "Sus asientos quedarán bloqueados: no se podrá añadir, cambiar ni borrar nada hasta que lo vuelvas a abrir.", accion: "Cerrar ejercicio" }))) return;
    try {
      await guardar.mutateAsync({ ...e, cerrado });
      toast.success(cerrado ? `Ejercicio ${e.ejercicio} cerrado.` : `Ejercicio ${e.ejercicio} abierto otra vez.`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function crear() {
    if (!nuevo) return;
    const anio = Number(nuevo.ejercicio);
    if (!(anio >= 1990 && anio <= 2999)) return toast.error("Pon el año del ejercicio.");
    if (!nuevo.inicio || !nuevo.fin || nuevo.fin <= nuevo.inicio) return toast.error("El fin del ejercicio tiene que ser posterior al inicio.");
    try {
      await guardar.mutateAsync({ ejercicio: anio, inicio: nuevo.inicio, fin: nuevo.fin, cerrado: false });
      toast.success(`Ejercicio ${anio} creado.`);
      setNuevo(null);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  const siguiente = (ejercicios[0]?.ejercicio ?? new Date().getFullYear() - 1) + 1;

  return (
    <section className="space-y-3 rounded-md border p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[14rem] flex-1">
          <h3 className="font-medium">Ejercicios</h3>
          <p className="text-sm text-muted-foreground">Cada año se crea solo, de enero a diciembre, al apuntar su primer asiento. Cierra un ejercicio cuando esté presentado para que nadie lo cambie sin querer.</p>
        </div>
        {puedeEditar && !nuevo && <Button variant="outline" onClick={() => setNuevo({ ejercicio: String(siguiente), inicio: `${siguiente}-01-01`, fin: `${siguiente}-12-31` })}><Plus />Nuevo ejercicio</Button>}
      </div>
      {ejercicios.length === 0 && !nuevo && <p className="text-sm text-muted-foreground">Todavía no hay ejercicios.</p>}
      <ul className="divide-y text-sm">
        {ejercicios.map((e) => (
          <li key={e.ejercicio} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="w-12 font-medium tabular-nums">{e.ejercicio}</span>
            <span className="min-w-0 flex-1 text-muted-foreground">Del {fechaCorta(e.inicio)} al {fechaCorta(e.fin)}</span>
            {e.cerrado ? <Etiqueta tono="ambar">Cerrado</Etiqueta> : <Etiqueta tono="verde">Abierto</Etiqueta>}
            {puedeEditar && (
              <Button size="sm" variant="outline" disabled={guardar.isPending} onClick={() => cambiar(e, !e.cerrado)}>
                {e.cerrado ? <><LockOpen />Abrir</> : <><Lock />Cerrar</>}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {nuevo && (
        <div className="grid items-end gap-2 sm:grid-cols-12">
          <Campo id="ej-anio" etiqueta="Ejercicio" className="sm:col-span-2"><Input id="ej-anio" inputMode="numeric" maxLength={4} value={nuevo.ejercicio} onChange={(e) => setNuevo({ ...nuevo, ejercicio: e.target.value.replace(/\D/g, "") })} /></Campo>
          <Campo id="ej-inicio" etiqueta="Empieza" className="sm:col-span-3"><Input id="ej-inicio" type="date" value={nuevo.inicio} onChange={(e) => setNuevo({ ...nuevo, inicio: e.target.value })} /></Campo>
          <Campo id="ej-fin" etiqueta="Termina" className="sm:col-span-3"><Input id="ej-fin" type="date" value={nuevo.fin} onChange={(e) => setNuevo({ ...nuevo, fin: e.target.value })} /></Campo>
          <div className="flex gap-2 sm:col-span-4">
            <Button onClick={crear} disabled={guardar.isPending}>Crear</Button>
            <Button variant="ghost" onClick={() => setNuevo(null)}>Cancelar</Button>
          </div>
        </div>
      )}
    </section>
  );
}
