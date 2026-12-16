import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Scale, Trash2, Wand2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { confirmar } from "@/components/ui/confirmar";
import { Campo, Selector } from "@/components/proyectos/comunes";
import { Etiqueta } from "@/components/ventas/comunes";
import { asegurarAuxiliarDeGrupo, useAsiento, useBorrarAsiento, useGuardarAsiento, useRefrescarConta } from "@/hooks/useContabilidad";
import { apuntesDeFactura, cuadre, cuentaCompleta, totalesIva } from "@/lib/contabilidad/calculos";
import {
  ORIGEN_ASIENTO, TIPOS_ASIENTO, TIPOS_OPERACION_IVA, type AsientoEntrada, type ConfigConta, type CuentaConta, type EjercicioConta, type IvaEntrada, type LibroIva,
  type TipoAsiento, type TipoOperacionIva,
} from "@/lib/contabilidad/tipos";
import { euros, fechaCorta, hoy } from "@/lib/ventas/calculos";
import { CajaCuenta, aNumero, aTexto } from "./comunes";
import { DialogoCuenta } from "./CuentasConta";

interface Fila { clave: number; cuenta: string; nombre: string | null; concepto: string; documento: string; debe: string; haber: string }
interface LineaIvaForm { base: string; iva_pct: string; recargo_pct: string }
interface IvaForm {
  libro: LibroIva; cuenta: string; nombreCuenta: string | null; nombre: string; nif: string; factura: string; tipo_operacion: TipoOperacionIva; lineas: LineaIvaForm[];
  retencion_pct: string; deducible: boolean; bien_inversion: boolean; en_347: boolean; contrapartida: string; nombreContrapartida: string | null;
}

let siguienteClave = 1;
const filaVacia = (previa?: Fila): Fila => ({ clave: siguienteClave++, cuenta: "", nombre: null, concepto: previa?.concepto ?? "", documento: previa?.documento ?? "", debe: "", haber: "" });
const ivaVacio = (libro: LibroIva, c: ConfigConta): IvaForm => ({
  libro, cuenta: "", nombreCuenta: null, nombre: "", nif: "", factura: "", tipo_operacion: "interior", lineas: [{ base: "", iva_pct: "21", recargo_pct: "" }], retencion_pct: "",
  deducible: true, bien_inversion: false, en_347: true, contrapartida: libro === "repercutido" ? cuentaCompleta(c.cuenta_ventas, c.digitos) : "", nombreContrapartida: null,
});

/**
 * Un asiento del diario: fecha, concepto y sus apuntes (cuenta, concepto, documento, debe o haber). No se guarda si no
 * cuadra. Puede llevar su registro en el libro de IVA (factura emitida o recibida): con «Proponer los apuntes» se
 * rellena el asiento entero a partir de la base y el tipo de IVA, como el asiento automático de IVA de ContaSOL.
 */
export function EditorAsiento({ id, config, ejercicios, puedeEditar, onCerrar }: {
  id: string | null; config: ConfigConta; ejercicios: EjercicioConta[]; puedeEditar: boolean; onCerrar: () => void;
}) {
  const { data: asiento, isLoading, error } = useAsiento(id);
  const guardar = useGuardarAsiento();
  const borrar = useBorrarAsiento();
  const refrescar = useRefrescarConta();
  const [fecha, setFecha] = useState(hoy());
  const [concepto, setConcepto] = useState("");
  const [tipo, setTipo] = useState<TipoAsiento>("normal");
  const [filas, setFilas] = useState<Fila[]>(() => [filaVacia(), filaVacia()]);
  const [iva, setIva] = useState<IvaForm | null>(null);
  const [crearCuenta, setCrearCuenta] = useState<{ codigo: string; fila: number } | null>(null);
  const cargado = useRef<string | null>(null);

  useEffect(() => {
    if (!asiento || cargado.current === asiento.id) return;
    cargado.current = asiento.id;
    setFecha(asiento.fecha);
    setConcepto(asiento.concepto);
    setTipo(asiento.tipo);
    setFilas(asiento.apuntes.map((a) => ({
      clave: siguienteClave++, cuenta: a.cuenta, nombre: asiento.cuentas[a.cuenta] ?? null, concepto: a.concepto, documento: a.documento ?? "", debe: aTexto(a.debe), haber: aTexto(a.haber),
    })));
    const r = asiento.iva;
    setIva(r ? {
      libro: r.libro, cuenta: r.cuenta ?? "", nombreCuenta: r.cuenta ? asiento.cuentas[r.cuenta] ?? null : null, nombre: r.nombre, nif: r.nif ?? "", factura: r.factura ?? "",
      tipo_operacion: r.tipo_operacion, lineas: r.lineas.length ? r.lineas.map((l) => ({ base: aTexto(l.base), iva_pct: aTexto(l.iva_pct) || "0", recargo_pct: aTexto(l.recargo_pct) })) : [{ base: "", iva_pct: "21", recargo_pct: "" }],
      retencion_pct: aTexto(r.retencion_pct), deducible: r.deducible, bien_inversion: r.bien_inversion, en_347: r.en_347, contrapartida: "", nombreContrapartida: null,
    } : null);
  }, [asiento]);

  const cerrado = ejercicios.some((e) => e.cerrado && fecha >= e.inicio && fecha <= e.fin) || (!!asiento && ejercicios.some((e) => e.cerrado && e.ejercicio === asiento.ejercicio));
  const editable = puedeEditar && !cerrado;
  const apuntes = useMemo(() => filas.map((f) => ({ debe: aNumero(f.debe), haber: aNumero(f.haber) })), [filas]);
  const sumas = cuadre(apuntes);
  const tIva = iva ? totalesIva(iva.lineas.map((l) => ({ base: aNumero(l.base), iva_pct: aNumero(l.iva_pct), recargo_pct: aNumero(l.recargo_pct) })), aNumero(iva.retencion_pct)) : null;

  const cambiar = (clave: number, cambios: Partial<Fila>) => setFilas((fs) => fs.map((f) => (f.clave === clave ? { ...f, ...cambios } : f)));
  const quitar = (clave: number) => setFilas((fs) => (fs.length > 1 ? fs.filter((f) => f.clave !== clave) : fs));
  const anadir = () => setFilas((fs) => [...fs, filaVacia(fs[fs.length - 1])]);

  /** Pone lo que falta para cuadrar en el primer apunte sin importe (o en uno nuevo). */
  function cuadrar() {
    if (sumas.diferencia === 0) return;
    const falta = Math.abs(sumas.diferencia);
    const lado = sumas.diferencia > 0 ? "haber" : "debe";
    setFilas((fs) => {
      const libre = fs.find((f) => !aNumero(f.debe) && !aNumero(f.haber));
      if (libre) return fs.map((f) => (f.clave === libre.clave ? { ...f, debe: "", haber: "", [lado]: aTexto(falta) } : f));
      return [...fs, { ...filaVacia(fs[fs.length - 1]), [lado]: aTexto(falta) }];
    });
  }

  /** Rellena el asiento a partir del registro de IVA: tercero, contrapartida (venta o gasto), IVA y retención. */
  async function proponer() {
    if (!iva || !tIva) return;
    if (!iva.cuenta) return toast.error(iva.libro === "repercutido" ? "Pon la cuenta del cliente." : "Pon la cuenta del proveedor o acreedor.");
    if (!iva.contrapartida) return toast.error(iva.libro === "repercutido" ? "Pon la cuenta de ventas." : "Pon la cuenta de compra o de gasto.");
    if (tIva.base === 0) return toast.error("Pon al menos una base imponible.");
    const emitida = iva.libro === "repercutido";
    const grupoIva = emitida ? config.cuenta_iva_repercutido : "472";
    const grupoRet = emitida ? config.cuenta_retenciones : "4751";
    try {
      const cuentaIva = tIva.cuota + tIva.recargo !== 0 ? await asegurarAuxiliarDeGrupo(grupoIva, config.digitos) : null;
      const cuentaRet = tIva.retencion !== 0 ? await asegurarAuxiliarDeGrupo(grupoRet, config.digitos) : null;
      refrescar();
      const texto = concepto.trim() || `${emitida ? config.texto_factura : "S/ Fra."} ${iva.factura} ${iva.nombre}`.replace(/\s+/g, " ").trim();
      const nombres: Record<string, string | null> = {
        [iva.cuenta]: iva.nombreCuenta, [iva.contrapartida]: iva.nombreContrapartida,
        ...(cuentaIva ? { [cuentaIva.codigo]: cuentaIva.descripcion } : {}), ...(cuentaRet ? { [cuentaRet.codigo]: cuentaRet.descripcion } : {}),
      };
      const propuestos = apuntesDeFactura(iva.libro, tIva, {
        tercero: iva.cuenta, contrapartida: iva.contrapartida, iva: cuentaIva?.codigo ?? cuentaCompleta(grupoIva, config.digitos), retencion: cuentaRet?.codigo ?? cuentaCompleta(grupoRet, config.digitos),
      }, texto, iva.factura.trim() || null);
      if (!concepto.trim()) setConcepto(texto);
      setFilas(propuestos.map((a) => ({
        clave: siguienteClave++, cuenta: a.cuenta, nombre: nombres[a.cuenta] ?? null, concepto: a.concepto, documento: a.documento ?? "", debe: aTexto(a.debe), haber: aTexto(a.haber),
      })));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function guardarAsiento() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return toast.error("Pon la fecha del asiento.");
    const utiles = filas.filter((f) => f.cuenta.trim() || aNumero(f.debe) || aNumero(f.haber));
    if (utiles.length < 2) return toast.error("Un asiento necesita al menos dos apuntes.");
    if (utiles.some((f) => !f.cuenta.trim())) return toast.error("Hay un apunte sin cuenta.");
    if (utiles.some((f) => aNumero(f.debe) !== 0 && aNumero(f.haber) !== 0)) return toast.error("Un apunte va al debe o al haber, no a los dos.");
    if (utiles.some((f) => aNumero(f.debe) === 0 && aNumero(f.haber) === 0)) return toast.error("Hay un apunte sin importe.");
    const s = cuadre(utiles.map((f) => ({ debe: aNumero(f.debe), haber: aNumero(f.haber) })));
    if (s.diferencia !== 0) return toast.error(`El asiento no cuadra: el debe suma ${euros(s.debe)} y el haber ${euros(s.haber)}.`);
    const texto = concepto.trim() || utiles.find((f) => f.concepto.trim())?.concepto.trim() || "";
    let registro: IvaEntrada | null | undefined;
    if (iva) {
      if (!tIva || tIva.lineas.length === 0) return toast.error("El registro de IVA necesita al menos una base.");
      if (!iva.nombre.trim()) return toast.error("Pon el nombre que sale en el libro de IVA.");
      registro = {
        libro: iva.libro, cuenta: iva.cuenta || null, nombre: iva.nombre.trim(), nif: iva.nif.trim() || null, factura: iva.factura.trim() || null, tipo_operacion: iva.tipo_operacion,
        lineas: tIva.lineas.map((l) => ({ base: l.base, iva_pct: l.iva_pct, recargo_pct: l.recargo_pct })), retencion_pct: aNumero(iva.retencion_pct),
        deducible: iva.deducible, bien_inversion: iva.bien_inversion, en_347: iva.en_347,
      };
    } else if (asiento?.iva) registro = null;
    const entrada: AsientoEntrada = {
      fecha, concepto: texto, tipo,
      apuntes: utiles.map((f) => ({ cuenta: f.cuenta.trim(), concepto: f.concepto.trim() || texto, documento: f.documento.trim() || null, debe: aNumero(f.debe), haber: aNumero(f.haber) })),
      ...(registro !== undefined ? { iva: registro } : {}),
    };
    try {
      await guardar.mutateAsync({ id, asiento: entrada });
      toast.success(id ? "Asiento guardado." : "Asiento creado.");
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function borrarAsiento() {
    if (!asiento) return;
    const deVentas = asiento.ventas_documento_id || asiento.ventas_cobro_id;
    if (!(await confirmar({
      titulo: `Borrar el asiento ${asiento.numero} de ${asiento.ejercicio}`,
      descripcion: `Se borran sus apuntes${asiento.iva ? " y su registro de IVA" : ""}.${deVentas ? " Viene de FactuGlass: la factura o el cobro quedará sin traspasar y se podrá volver a pasar." : ""}`,
      accion: "Borrar",
    }))) return;
    try {
      await borrar.mutateAsync(asiento.id);
      toast.success("Asiento borrado.");
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const alElegirTercero = (codigo: string, c: CuentaConta | null) =>
    setIva((x) => x && { ...x, cuenta: codigo, nombreCuenta: c?.descripcion ?? null, nombre: x.nombre || c?.descripcion || "", nif: x.nif || c?.nif || "" });

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[94dvh] max-w-5xl">
        <DialogHeader>
          <DialogTitle>{asiento ? `Asiento ${asiento.numero} de ${asiento.ejercicio}` : "Nuevo asiento"}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {asiento ? <span>{fechaCorta(asiento.fecha)}{asiento.diario !== 1 ? ` · diario ${asiento.diario}` : ""}</span> : <span>El número lo pone ContaGlass al guardar.</span>}
              {asiento && asiento.origen !== "manual" && <Etiqueta tono={asiento.origen === "factuglass" || asiento.origen === "facturas" ? "azul" : "gris"}>{ORIGEN_ASIENTO[asiento.origen]}</Etiqueta>}
              {asiento?.ventas_documento_id && <Link className="underline underline-offset-2" to={`/ventas?pestana=facturas&id=${asiento.ventas_documento_id}`}>Ver la factura en FactuGlass</Link>}
              {cerrado && <Etiqueta tono="ambar">Ejercicio cerrado: solo se consulta</Etiqueta>}
            </div>
          </DialogDescription>
        </DialogHeader>

        {id && isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
          : id && (error || asiento === null) ? <p className="text-sm text-destructive">{error ? (error as Error).message : "Ese asiento ya no existe."}</p>
          : (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-12">
                <Campo id="as-fecha" etiqueta="Fecha" className="sm:col-span-3"><Input id="as-fecha" type="date" disabled={!editable} value={fecha} onChange={(e) => setFecha(e.target.value)} /></Campo>
                <Campo id="as-concepto" etiqueta="Concepto" className="sm:col-span-6"><Input id="as-concepto" disabled={!editable} maxLength={200} value={concepto} onChange={(e) => setConcepto(e.target.value)} /></Campo>
                <Campo id="as-tipo" etiqueta="Tipo" className="sm:col-span-3">
                  <Selector id="as-tipo" disabled={!editable} value={tipo} onChange={(v) => setTipo(v as TipoAsiento)}>
                    {TIPOS_ASIENTO.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
                  </Selector>
                </Campo>
              </div>

              <section className="space-y-2" aria-label="Apuntes">
                <div className="hidden grid-cols-[minmax(0,11rem)_minmax(0,1fr)_7rem_7rem_7rem_2.5rem] gap-2 text-xs font-medium text-muted-foreground md:grid">
                  <span>Cuenta</span><span>Concepto</span><span>Documento</span><span className="text-right">Debe</span><span className="text-right">Haber</span><span />
                </div>
                {filas.map((f, i) => (
                  // En el móvil cada apunte es una ficha: cuenta y concepto a lo ancho; documento, debe y haber en una fila.
                  <div key={f.clave} className="grid grid-cols-6 items-start gap-2 rounded-md border p-2 md:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_7rem_7rem_7rem_2.5rem] md:rounded-none md:border-0 md:p-0">
                    <CajaCuenta className="col-span-5 md:col-span-1" etiqueta={`Cuenta del apunte ${i + 1}`} valor={f.cuenta} nombreInicial={f.nombre} digitos={config.digitos} disabled={!editable} puedeCrear={editable}
                      onCambio={(codigo, c) => cambiar(f.clave, { cuenta: codigo, nombre: c?.descripcion ?? null })} onCrear={(codigo) => setCrearCuenta({ codigo, fila: f.clave })} />
                    <Button size="icon" variant="ghost" className="col-span-1 justify-self-end text-muted-foreground md:order-last md:col-span-1" aria-label={`Quitar el apunte ${i + 1}`} disabled={!editable || filas.length <= 1} onClick={() => quitar(f.clave)}><X /></Button>
                    <Input className="col-span-6 md:col-span-1" aria-label={`Concepto del apunte ${i + 1}`} placeholder="Concepto" disabled={!editable} maxLength={200} value={f.concepto} onChange={(e) => cambiar(f.clave, { concepto: e.target.value })} />
                    <Input className="col-span-2 md:col-span-1" aria-label={`Documento del apunte ${i + 1}`} placeholder="Documento" disabled={!editable} maxLength={40} value={f.documento} onChange={(e) => cambiar(f.clave, { documento: e.target.value })} />
                    <Input className="col-span-2 text-right md:col-span-1" inputMode="decimal" aria-label={`Debe del apunte ${i + 1}`} placeholder="Debe" disabled={!editable} value={f.debe}
                      onChange={(e) => cambiar(f.clave, { debe: e.target.value, ...(e.target.value.trim() ? { haber: "" } : {}) })} />
                    <Input className="col-span-2 text-right md:col-span-1" inputMode="decimal" aria-label={`Haber del apunte ${i + 1}`} placeholder="Haber" disabled={!editable} value={f.haber}
                      onChange={(e) => cambiar(f.clave, { haber: e.target.value, ...(e.target.value.trim() ? { debe: "" } : {}) })}
                      onKeyDown={(e) => { if (e.key === "Enter" && i === filas.length - 1) anadir(); }} />
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  {editable && <Button size="sm" variant="outline" onClick={anadir}><Plus />Añadir apunte</Button>}
                  {editable && sumas.diferencia !== 0 && <Button size="sm" variant="outline" onClick={cuadrar}><Scale />Cuadrar ({euros(Math.abs(sumas.diferencia))} al {sumas.diferencia > 0 ? "haber" : "debe"})</Button>}
                  <p className="ml-auto text-sm tabular-nums" role="status">
                    Debe <span className="font-medium">{euros(sumas.debe)}</span> · Haber <span className="font-medium">{euros(sumas.haber)}</span>{" "}
                    {sumas.diferencia === 0 ? (sumas.debe !== 0 && <Etiqueta tono="verde">Cuadra</Etiqueta>) : <Etiqueta tono="rojo">Descuadre {euros(sumas.diferencia)}</Etiqueta>}
                  </p>
                </div>
              </section>

              <section className="space-y-3 rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <h3 className="text-sm font-medium">Libro de IVA</h3>
                  {iva ? (
                    <>
                      <Selector value={iva.libro} disabled={!editable} className="w-auto max-w-full" onChange={(v) => setIva((x) => x && { ...x, libro: v as LibroIva })}>
                        <option value="repercutido">Factura emitida (IVA repercutido)</option>
                        <option value="soportado">Factura recibida (IVA soportado)</option>
                      </Selector>
                      {editable && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setIva(null)}><Trash2 />Quitar del libro de IVA</Button>}
                    </>
                  ) : (
                    <>
                      <p className="text-sm text-muted-foreground">Este asiento no está en ningún libro de IVA.</p>
                      {editable && (
                        <span className="ml-auto flex flex-wrap gap-2">
                          <Button size="sm" variant="outline" onClick={() => setIva(ivaVacio("soportado", config))}><Plus />Factura recibida</Button>
                          <Button size="sm" variant="outline" onClick={() => setIva(ivaVacio("repercutido", config))}><Plus />Factura emitida</Button>
                        </span>
                      )}
                    </>
                  )}
                </div>
                {iva && tIva && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-12">
                      <Campo etiqueta={iva.libro === "repercutido" ? "Cuenta del cliente" : "Cuenta del proveedor o acreedor"} className="sm:col-span-3">
                        <CajaCuenta etiqueta="Cuenta del tercero" valor={iva.cuenta} nombreInicial={iva.nombreCuenta} digitos={config.digitos} disabled={!editable} puedeCrear={editable}
                          onCambio={alElegirTercero} onCrear={(codigo) => setCrearCuenta({ codigo, fila: -1 })} />
                      </Campo>
                      <Campo id="iv-nombre" etiqueta="Nombre" className="sm:col-span-4"><Input id="iv-nombre" disabled={!editable} maxLength={200} value={iva.nombre} onChange={(e) => setIva({ ...iva, nombre: e.target.value })} /></Campo>
                      <Campo id="iv-nif" etiqueta="NIF" className="sm:col-span-2"><Input id="iv-nif" disabled={!editable} maxLength={20} value={iva.nif} onChange={(e) => setIva({ ...iva, nif: e.target.value })} /></Campo>
                      <Campo id="iv-fac" etiqueta="N.º de factura" className="sm:col-span-3"><Input id="iv-fac" disabled={!editable} maxLength={40} value={iva.factura} onChange={(e) => setIva({ ...iva, factura: e.target.value })} /></Campo>
                    </div>
                    <div className="space-y-2">
                      {iva.lineas.map((l, i) => (
                        <div key={i} className="grid grid-cols-12 items-end gap-2">
                          <Campo id={`iv-base-${i}`} etiqueta={i === 0 ? "Base imponible" : <span className="sr-only">Base imponible {i + 1}</span>} className="col-span-5 sm:col-span-3">
                            <Input id={`iv-base-${i}`} inputMode="decimal" className="text-right" disabled={!editable} value={l.base}
                              onChange={(e) => setIva({ ...iva, lineas: iva.lineas.map((x, j) => (j === i ? { ...x, base: e.target.value } : x)) })} />
                          </Campo>
                          <Campo id={`iv-pct-${i}`} etiqueta={i === 0 ? "% IVA" : <span className="sr-only">% de IVA {i + 1}</span>} className="col-span-3 sm:col-span-2">
                            <Input id={`iv-pct-${i}`} inputMode="decimal" className="text-right" disabled={!editable} value={l.iva_pct}
                              onChange={(e) => setIva({ ...iva, lineas: iva.lineas.map((x, j) => (j === i ? { ...x, iva_pct: e.target.value } : x)) })} />
                          </Campo>
                          <Campo id={`iv-re-${i}`} etiqueta={i === 0 ? "% recargo" : <span className="sr-only">% de recargo {i + 1}</span>} className="col-span-3 sm:col-span-2">
                            <Input id={`iv-re-${i}`} inputMode="decimal" className="text-right" disabled={!editable} value={l.recargo_pct}
                              onChange={(e) => setIva({ ...iva, lineas: iva.lineas.map((x, j) => (j === i ? { ...x, recargo_pct: e.target.value } : x)) })} />
                          </Campo>
                          <div className="col-span-1 sm:col-span-1">
                            {editable && iva.lineas.length > 1 && <Button size="icon" variant="ghost" aria-label={`Quitar la base ${i + 1}`} onClick={() => setIva({ ...iva, lineas: iva.lineas.filter((_, j) => j !== i) })}><X /></Button>}
                          </div>
                        </div>
                      ))}
                      {editable && iva.lineas.length < 6 && <Button size="sm" variant="ghost" onClick={() => setIva({ ...iva, lineas: [...iva.lineas, { base: "", iva_pct: "10", recargo_pct: "" }] })}><Plus />Otra base con otro tipo de IVA</Button>}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-12">
                      <Campo id="iv-ret" etiqueta="% retención" className="sm:col-span-2"><Input id="iv-ret" inputMode="decimal" className="text-right" disabled={!editable} value={iva.retencion_pct} onChange={(e) => setIva({ ...iva, retencion_pct: e.target.value })} /></Campo>
                      <Campo id="iv-tipo" etiqueta="Operación" className="sm:col-span-4">
                        <Selector id="iv-tipo" disabled={!editable} value={iva.tipo_operacion} onChange={(v) => setIva({ ...iva, tipo_operacion: v as TipoOperacionIva })}>
                          {TIPOS_OPERACION_IVA.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
                        </Selector>
                      </Campo>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm sm:col-span-6 sm:pt-6">
                        {iva.libro === "soportado" && <label className="flex items-center gap-2"><input type="checkbox" disabled={!editable} checked={iva.deducible} onChange={(e) => setIva({ ...iva, deducible: e.target.checked })} />Deducible</label>}
                        {iva.libro === "soportado" && <label className="flex items-center gap-2"><input type="checkbox" disabled={!editable} checked={iva.bien_inversion} onChange={(e) => setIva({ ...iva, bien_inversion: e.target.checked })} />Bien de inversión</label>}
                        <label className="flex items-center gap-2"><input type="checkbox" disabled={!editable} checked={iva.en_347} onChange={(e) => setIva({ ...iva, en_347: e.target.checked })} />Cuenta para el 347</label>
                      </div>
                    </div>
                    <p className="text-sm tabular-nums" role="status">
                      Base <span className="font-medium">{euros(tIva.base)}</span> · IVA <span className="font-medium">{euros(tIva.cuota)}</span>
                      {tIva.recargo !== 0 && <> · Recargo <span className="font-medium">{euros(tIva.recargo)}</span></>}
                      {tIva.retencion !== 0 && <> · Retención <span className="font-medium">{euros(tIva.retencion)}</span></>}
                      {" "}· Total <span className="font-medium">{euros(tIva.total)}</span>
                    </p>
                    {editable && (
                      <div className="grid items-end gap-3 border-t pt-3 sm:grid-cols-12">
                        <Campo etiqueta={iva.libro === "repercutido" ? "Cuenta de ventas" : "Cuenta de compra o de gasto"} className="sm:col-span-4"
                          ayuda="Para proponer los apuntes: el tercero, esta cuenta, el IVA y la retención.">
                          <CajaCuenta etiqueta="Cuenta de contrapartida" valor={iva.contrapartida} nombreInicial={iva.nombreContrapartida} digitos={config.digitos} puedeCrear
                            onCambio={(codigo, c) => setIva((x) => x && { ...x, contrapartida: codigo, nombreContrapartida: c?.descripcion ?? null })} onCrear={(codigo) => setCrearCuenta({ codigo, fila: -2 })} />
                        </Campo>
                        <div className="sm:col-span-8"><Button variant="outline" onClick={proponer}><Wand2 />Proponer los apuntes</Button></div>
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          )}

        {/* En táctil el pie va pegado al borde de abajo del diálogo: el `-bottom-6` compensa su relleno (si no, se ve contenido por debajo). */}
        <DialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between pointer-coarse:-mx-6 pointer-coarse:-mb-6 pointer-coarse:-bottom-6 pointer-coarse:border-t pointer-coarse:px-6 pointer-coarse:pb-3">
          {asiento && editable ? <Button variant="ghost" className="text-destructive" onClick={borrarAsiento} disabled={borrar.isPending}><Trash2 /><span className="hidden sm:inline">Borrar</span><span className="sr-only sm:hidden">Borrar el asiento</span></Button> : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onCerrar}>{editable ? "Cancelar" : "Cerrar"}</Button>
            {editable && <Button onClick={guardarAsiento} disabled={guardar.isPending || (!!id && isLoading)}>Guardar</Button>}
          </div>
        </DialogFooter>
      </DialogContent>
      {crearCuenta && (
        <DialogoCuenta codigoNuevo={crearCuenta.codigo} digitos={config.digitos} puedeEditar onCerrar={() => setCrearCuenta(null)}
          onGuardada={(c) => {
            if (crearCuenta.fila === -1) alElegirTercero(c.codigo, c);
            else if (crearCuenta.fila === -2) setIva((x) => x && { ...x, contrapartida: c.codigo, nombreContrapartida: c.descripcion });
            else cambiar(crearCuenta.fila, { cuenta: c.codigo, nombre: c.descripcion });
          }} />
      )}
    </Dialog>
  );
}
