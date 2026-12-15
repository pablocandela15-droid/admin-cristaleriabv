import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Campo, Selector, leerNumero } from "@/components/proyectos/comunes";
import { siguienteCodigo, useClientesVentas, useFormasPago, useGuardarClienteVentas, useSiguienteCodigo } from "@/hooks/useVentas";
import { useConfigConta } from "@/hooks/useContabilidad";
import { REGIMENES_IVA, type ClienteVentas, type RegimenIva } from "@/lib/ventas/tipos";
import { CajaBusqueda, Etiqueta, Paginacion, useRetrasado } from "./comunes";

/** Clientes con sus datos fiscales: los de Proyectos y los que llegan de Factusol, buscables y de 50 en 50. */
export function ClientesVentas({ puedeEditar }: { puedeEditar: boolean }) {
  const [busqueda, setBusqueda] = useState("");
  const [inactivos, setInactivos] = useState(false);
  const [pagina, setPagina] = useState(0);
  const [editar, setEditar] = useState<ClienteVentas | "nuevo" | null>(null);
  const texto = useRetrasado(busqueda);
  const { data, isLoading, isFetching, error } = useClientesVentas({ busqueda: texto, inactivos, pagina });
  const filas = data?.filas ?? [];
  useEffect(() => setPagina(0), [texto, inactivos]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <CajaBusqueda etiqueta="Buscar cliente por nombre, NIF, teléfono, población o código" valor={busqueda} onCambio={setBusqueda} className="min-w-[220px]" />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inactivos} onChange={(e) => setInactivos(e.target.checked)} />Ver también los desactivados</label>
        {puedeEditar && <Button onClick={() => setEditar("nuevo")}><Plus />Nuevo cliente</Button>}
      </div>
      {error ? <p className="text-sm text-destructive">{(error as Error).message}</p>
        : isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
        : filas.length === 0 ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{texto ? "Ningún cliente coincide." : "Todavía no hay clientes."}</p>
        : (
          <div className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
            <Table>
              <TableHeader>
                <TableRow>
                  {/* En el móvil solo el nombre, con el NIF y el teléfono debajo (sin scroll horizontal). */}
                  <TableHead className="hidden w-16 md:table-cell">Código</TableHead>
                  <TableHead>Nombre</TableHead>
                  <TableHead className="hidden md:table-cell">NIF</TableHead>
                  <TableHead className="hidden md:table-cell">Población</TableHead>
                  <TableHead className="hidden md:table-cell">Teléfono</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map((c) => (
                  <TableRow key={c.id} className={c.activo ? "cursor-pointer" : "cursor-pointer opacity-60"} onClick={() => setEditar(c)}>
                    <TableCell className="hidden tabular-nums text-muted-foreground md:table-cell">{c.codigo ?? "—"}</TableCell>
                    <TableCell className="w-full max-w-0">
                      <button type="button" className="block max-w-full truncate text-left font-medium underline-offset-2 hover:underline" onClick={(e) => { e.stopPropagation(); setEditar(c); }}>{c.nombre}</button>
                      <span className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                        {c.nombre_comercial && <span className="truncate">{c.nombre_comercial}</span>}
                        {!c.activo && <Etiqueta tono="gris">Desactivado</Etiqueta>}
                        {c.recargo_equivalencia && <Etiqueta tono="azul">Recargo de equivalencia</Etiqueta>}
                        {c.regimen_iva !== "general" && <Etiqueta tono="azul">{REGIMENES_IVA.find((r) => r.valor === c.regimen_iva)?.etiqueta}</Etiqueta>}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground md:hidden">
                        {[c.nif, c.poblacion, c.telefono ?? c.movil].filter(Boolean).join(" · ")}
                      </span>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap md:table-cell">{c.nif ?? "—"}</TableCell>
                    <TableCell className="hidden md:table-cell">{c.poblacion ?? "—"}</TableCell>
                    <TableCell className="hidden whitespace-nowrap md:table-cell">{c.telefono ?? c.movil ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      <Paginacion pagina={pagina} total={data?.total ?? 0} onCambio={setPagina} />
      {editar && <DialogoClienteVentas cliente={editar === "nuevo" ? undefined : editar} puedeEditar={puedeEditar} onCerrar={() => setEditar(null)} onGuardado={() => setEditar(null)} />}
    </div>
  );
}

/** Ficha fiscal del cliente: lo que hace falta para sus presupuestos, albaranes y facturas. */
export function DialogoClienteVentas({ cliente, nombreInicial, puedeEditar, onCerrar, onGuardado }: {
  cliente?: ClienteVentas; nombreInicial?: string; puedeEditar: boolean; onCerrar: () => void; onGuardado: (c: ClienteVentas) => void;
}) {
  const guardar = useGuardarClienteVentas();
  const { data: formas = [] } = useFormasPago();
  /** El código se pone al crearlo (o en uno que no lo tenía); el que trajo Factusol no se cambia. */
  const codigoEditable = puedeEditar && !(cliente?.codigo != null && cliente.importado_de === "factusol");
  const sinCodigo = cliente?.codigo == null;
  const { data: siguiente } = useSiguienteCodigo("cliente", puedeEditar && sinCodigo);
  const [f, setF] = useState({
    codigo: cliente?.codigo != null ? String(cliente.codigo) : "",
    nombre: cliente?.nombre ?? nombreInicial ?? "", nombre_comercial: cliente?.nombre_comercial ?? "", nif: cliente?.nif ?? "", direccion: cliente?.direccion ?? "",
    cp: cliente?.cp ?? "", poblacion: cliente?.poblacion ?? "", provincia: cliente?.provincia ?? "", pais: cliente?.pais ?? "", telefono: cliente?.telefono ?? "",
    movil: cliente?.movil ?? "", email: cliente?.email ?? "", contacto: cliente?.contacto ?? "", forma_pago_id: cliente?.forma_pago_id ?? "",
    regimen_iva: (cliente?.regimen_iva ?? "general") as RegimenIva, recargo_equivalencia: cliente?.recargo_equivalencia ?? false,
    retencion_pct: cliente?.retencion_pct ? String(cliente.retencion_pct) : "", descuento_pct: cliente?.descuento_pct ? String(cliente.descuento_pct) : "",
    iban: cliente?.iban ?? "", notas: cliente?.notas ?? "", activo: cliente?.activo ?? true, en_proyectos: cliente?.en_proyectos ?? true,
    cuenta_contable: cliente?.cuenta_contable ?? "",
  });
  /** La cuenta contable solo se enseña si ContaGlass está puesto en la base. */
  const hayConta = !!useConfigConta().data;
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const texto = (id: string, etiqueta: string, k: keyof typeof f, extra?: { className?: string; tipo?: string; modo?: "tel" | "email" | "decimal" }) => (
    <Campo id={id} etiqueta={etiqueta} className={extra?.className}>
      <Input id={id} type={extra?.tipo} inputMode={extra?.modo} disabled={!puedeEditar} value={f[k] as string} onChange={(e) => set(k)(e.target.value)} />
    </Campo>
  );

  async function guardarCliente() {
    if (!f.nombre.trim()) return toast.error("Pon el nombre o la razón social del cliente.");
    const retencion = leerNumero(f.retencion_pct);
    const descuento = leerNumero(f.descuento_pct);
    if (retencion < 0 || retencion > 100 || descuento < 0 || descuento > 100) return toast.error("La retención y el descuento van de 0 a 100 %.");
    const cuenta = f.cuenta_contable.replace(/\D/g, "");
    if (cuenta && (cuenta.length < 3 || cuenta.length > 12)) return toast.error("La cuenta contable tiene entre 3 y 12 dígitos.");
    const codigo = f.codigo.trim();
    if (codigo && (!/^\d{1,9}$/.test(codigo) || Number(codigo) <= 0)) return toast.error("El código de cliente es un número (1, 2, 3…).");
    // Vacío: el siguiente libre. Si otro lo coge a la vez, se pide otro (hasta 3 veces).
    const automatico = codigoEditable && !codigo && sinCodigo;
    try {
      for (let intento = 1; ; intento++) {
        const valor = automatico ? await siguienteCodigo("cliente") : codigo;
        try {
          const cambia = !!valor && codigoEditable && Number(valor) !== cliente?.codigo;
          const c = await guardarCon(cambia ? { codigo: Number(valor) } : {});
          toast.success(automatico && c.codigo ? `Cliente guardado con el código ${c.codigo}.` : "Cliente guardado.");
          onGuardado(c);
          return;
        } catch (e) {
          if (!(automatico && intento < 3 && /cliente con ese código/.test((e as Error).message))) throw e;
        }
      }
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  function guardarCon(extra: { codigo?: number }) {
    const retencion = leerNumero(f.retencion_pct);
    const descuento = leerNumero(f.descuento_pct);
    const o = (v: string) => v.trim() || null;
    const cuenta = f.cuenta_contable.replace(/\D/g, "");
    return guardar.mutateAsync({
      ...extra,
      ...(hayConta ? { cuenta_contable: cuenta || null } : {}),
      id: cliente?.id, nombre: f.nombre.trim(), nombre_comercial: o(f.nombre_comercial), nif: o(f.nif), direccion: o(f.direccion), cp: o(f.cp), poblacion: o(f.poblacion),
      provincia: o(f.provincia), pais: o(f.pais), telefono: o(f.telefono), movil: o(f.movil), email: o(f.email), contacto: o(f.contacto),
      forma_pago_id: f.forma_pago_id || null, regimen_iva: f.regimen_iva, recargo_equivalencia: f.recargo_equivalencia, retencion_pct: retencion, descuento_pct: descuento,
      iban: o(f.iban.replace(/\s+/g, "")), notas: o(f.notas), activo: f.activo, en_proyectos: f.en_proyectos,
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{cliente ? "Ficha del cliente" : "Nuevo cliente"}</DialogTitle>
          <DialogDescription>
            {cliente?.codigo != null && cliente.importado_de === "factusol" ? `Código ${cliente.codigo} de Factusol. ` : ""}Estos datos se copian a cada documento al elegir el cliente; cambiarlos aquí no toca los documentos ya hechos.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-6">
          <Campo id="cv-codigo" etiqueta="Código" className="sm:col-span-1"
            ayuda={codigoEditable && sinCodigo ? "Vacío: el siguiente libre." : undefined}>
            <Input id="cv-codigo" inputMode="numeric" maxLength={9} disabled={!codigoEditable} value={f.codigo}
              placeholder={codigoEditable && sinCodigo && siguiente ? siguiente : undefined}
              onChange={(e) => set("codigo")(e.target.value.replace(/\D/g, ""))} />
          </Campo>
          {texto("cv-nombre", "Nombre o razón social", "nombre", { className: "sm:col-span-3" })}
          {texto("cv-nif", "NIF / CIF", "nif", { className: "sm:col-span-2" })}
          {texto("cv-comercial", "Nombre comercial", "nombre_comercial", { className: "sm:col-span-3" })}
          {texto("cv-contacto", "Persona de contacto", "contacto", { className: "sm:col-span-3" })}
          {texto("cv-dir", "Dirección", "direccion", { className: "sm:col-span-4" })}
          {texto("cv-cp", "Código postal", "cp", { className: "sm:col-span-2" })}
          {texto("cv-pob", "Población", "poblacion", { className: "sm:col-span-2" })}
          {texto("cv-prov", "Provincia", "provincia", { className: "sm:col-span-2" })}
          {texto("cv-pais", "País", "pais", { className: "sm:col-span-2" })}
          {texto("cv-tel", "Teléfono", "telefono", { className: "sm:col-span-2", modo: "tel" })}
          {texto("cv-movil", "Móvil", "movil", { className: "sm:col-span-2", modo: "tel" })}
          {texto("cv-email", "Email", "email", { className: "sm:col-span-2", tipo: "email" })}
          <fieldset className="grid gap-3 rounded-md border p-3 sm:col-span-6 sm:grid-cols-6">
            <legend className="px-1 text-sm font-medium">Facturación</legend>
            <Campo id="cv-fp" etiqueta="Forma de pago" className="sm:col-span-3">
              <Selector id="cv-fp" disabled={!puedeEditar} value={f.forma_pago_id} onChange={set("forma_pago_id")}>
                <option value="">Sin indicar</option>
                {formas.filter((x) => x.activo || x.id === f.forma_pago_id).map((x) => <option key={x.id} value={x.id}>{x.descripcion}</option>)}
              </Selector>
            </Campo>
            <Campo id="cv-regimen" etiqueta="IVA" className="sm:col-span-3">
              <Selector id="cv-regimen" disabled={!puedeEditar} value={f.regimen_iva} onChange={(v) => setF((x) => ({ ...x, regimen_iva: v as RegimenIva }))}>
                {REGIMENES_IVA.map((r) => <option key={r.valor} value={r.valor}>{r.etiqueta}</option>)}
              </Selector>
            </Campo>
            {texto("cv-dto", "Descuento habitual (%)", "descuento_pct", { className: "sm:col-span-2", modo: "decimal" })}
            {texto("cv-ret", "Retención IRPF (%)", "retencion_pct", { className: "sm:col-span-2", modo: "decimal" })}
            {texto("cv-iban", "IBAN del cliente", "iban", { className: "sm:col-span-2" })}
            {hayConta && (
              <Campo id="cv-cuenta" etiqueta="Cuenta contable (ContaGlass)" className="sm:col-span-3" ayuda="Vacía: se crea sola al pasar su primera factura a la contabilidad.">
                <Input id="cv-cuenta" inputMode="numeric" maxLength={12} disabled={!puedeEditar} value={f.cuenta_contable} onChange={(e) => set("cuenta_contable")(e.target.value.replace(/\D/g, ""))} />
              </Campo>
            )}
            <label className="flex items-center gap-2 text-sm sm:col-span-6">
              <input type="checkbox" disabled={!puedeEditar} checked={f.recargo_equivalencia} onChange={(e) => setF((x) => ({ ...x, recargo_equivalencia: e.target.checked }))} />
              Recargo de equivalencia (comercio minorista)
            </label>
          </fieldset>
          <Campo id="cv-notas" etiqueta="Notas" className="sm:col-span-6"><Textarea id="cv-notas" rows={2} disabled={!puedeEditar} value={f.notas} onChange={(e) => set("notas")(e.target.value)} /></Campo>
          {cliente && !cliente.en_proyectos && (
            <label className="flex items-center gap-2 text-sm sm:col-span-6">
              <input type="checkbox" disabled={!puedeEditar} checked={f.en_proyectos} onChange={(e) => setF((x) => ({ ...x, en_proyectos: e.target.checked }))} />
              Que salga también en Proyectos (los que llegan de Factusol no salen hasta marcarlo)
            </label>
          )}
          {cliente && (
            <label className="flex items-center gap-2 text-sm sm:col-span-6">
              <input type="checkbox" disabled={!puedeEditar} checked={f.activo} onChange={(e) => setF((x) => ({ ...x, activo: e.target.checked }))} /> Activo (los desactivados no salen al buscar cliente)
            </label>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onCerrar}>{puedeEditar ? "Cancelar" : "Cerrar"}</Button>
          {puedeEditar && <Button onClick={guardarCliente} disabled={guardar.isPending}>Guardar</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
