import { useEffect, useState } from "react";
import { BookOpen, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { confirmar } from "@/components/ui/confirmar";
import { Campo, Selector } from "@/components/proyectos/comunes";
import { CajaBusqueda, Etiqueta, Paginacion, useRetrasado } from "@/components/ventas/comunes";
import { useBorrarCuenta, useCuentas, useGuardarCuenta, type FiltroCuentas } from "@/hooks/useContabilidad";
import { cuentaCompleta } from "@/lib/contabilidad/calculos";
import type { CuentaConta } from "@/lib/contabilidad/tipos";

const ORIGEN: Record<CuentaConta["origen"], string> = { panel: "", plan: "Plan General", factuglass: "FactuGlass", contasol: "ContaSOL" };

/** Plan de cuentas: las de grupo (1, 2, 3… dígitos) y las auxiliares (las que admiten apuntes), con los datos del tercero. */
export function CuentasConta({ puedeEditar, digitos, onVerMayor }: { puedeEditar: boolean; digitos: number; onVerMayor: (cuenta: string) => void }) {
  const [busqueda, setBusqueda] = useState("");
  const [solo, setSolo] = useState<FiltroCuentas["solo"]>("todas");
  const [pagina, setPagina] = useState(0);
  const [editar, setEditar] = useState<CuentaConta | "nueva" | null>(null);
  const texto = useRetrasado(busqueda);
  const { data, isLoading, isFetching, error } = useCuentas({ busqueda: texto, solo, pagina });
  const filas = data?.filas ?? [];
  useEffect(() => setPagina(0), [texto, solo]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <CajaBusqueda etiqueta="Buscar cuenta por código, nombre o NIF" valor={busqueda} onCambio={setBusqueda} className="min-w-[220px]" />
        <Selector value={solo} onChange={(v) => setSolo(v as FiltroCuentas["solo"])} className="w-auto">
          <option value="todas">Todas</option>
          <option value="auxiliares">Solo auxiliares</option>
          <option value="grupos">Solo de grupo</option>
        </Selector>
        {puedeEditar && <Button onClick={() => setEditar("nueva")}><Plus />Nueva cuenta</Button>}
      </div>
      {error ? <p className="text-sm text-destructive">{(error as Error).message}</p>
        : isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
        : filas.length === 0 ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Ninguna cuenta coincide.</p>
        : (
          <div className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">Cuenta</TableHead>
                  <TableHead>Descripción</TableHead>
                  <TableHead className="hidden md:table-cell">NIF</TableHead>
                  <TableHead className="hidden md:table-cell">Origen</TableHead>
                  <TableHead className="w-12"><span className="sr-only">Mayor</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map((c) => (
                  <TableRow key={c.codigo} className="cursor-pointer" onClick={() => setEditar(c)}>
                    <TableCell className={c.auxiliar ? "whitespace-nowrap tabular-nums" : "whitespace-nowrap font-semibold tabular-nums"}>{c.codigo}</TableCell>
                    <TableCell className="w-full max-w-0">
                      <button type="button" className={`block max-w-full truncate text-left underline-offset-2 hover:underline ${c.auxiliar ? "" : "font-semibold"}`}
                        onClick={(e) => { e.stopPropagation(); setEditar(c); }}>{c.descripcion}</button>
                      {(c.nif || ORIGEN[c.origen]) && <span className="block truncate text-xs text-muted-foreground md:hidden">{[c.nif, ORIGEN[c.origen]].filter(Boolean).join(" · ")}</span>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap md:table-cell">{c.nif ?? ""}</TableCell>
                    <TableCell className="hidden md:table-cell">{ORIGEN[c.origen] && <Etiqueta tono="gris">{ORIGEN[c.origen]}</Etiqueta>}</TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Button size="icon" variant="ghost" aria-label={`Ver el mayor de la cuenta ${c.codigo}`} title="Ver el mayor" onClick={() => onVerMayor(c.codigo)}><BookOpen /></Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      <Paginacion pagina={pagina} total={data?.total ?? 0} onCambio={setPagina} />
      {editar && <DialogoCuenta cuenta={editar === "nueva" ? undefined : editar} digitos={digitos} puedeEditar={puedeEditar} onCerrar={() => setEditar(null)} />}
    </div>
  );
}

/** Alta o ficha de una cuenta. `codigoNuevo` propone el código (al crearla desde un apunte). */
export function DialogoCuenta({ cuenta, codigoNuevo, digitos, puedeEditar, onCerrar, onGuardada }: {
  cuenta?: CuentaConta; codigoNuevo?: string; digitos: number; puedeEditar: boolean; onCerrar: () => void; onGuardada?: (c: CuentaConta) => void;
}) {
  const guardar = useGuardarCuenta();
  const borrar = useBorrarCuenta();
  const [f, setF] = useState({
    codigo: cuenta?.codigo ?? codigoNuevo ?? "", descripcion: cuenta?.descripcion ?? "", nif: cuenta?.nif ?? "", direccion: cuenta?.direccion ?? "", cp: cuenta?.cp ?? "",
    poblacion: cuenta?.poblacion ?? "", provincia: cuenta?.provincia ?? "", telefono: cuenta?.telefono ?? "", email: cuenta?.email ?? "", observaciones: cuenta?.observaciones ?? "",
  });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const codigo = f.codigo.includes(".") ? cuentaCompleta(f.codigo, digitos) : f.codigo.trim();
  const auxiliar = codigo.length === digitos;

  async function guardarCuenta() {
    if (!/^\d{1,12}$/.test(codigo)) return toast.error("El código de la cuenta solo lleva cifras.");
    if (codigo.length > digitos) return toast.error(`Las cuentas tienen como mucho ${digitos} dígitos.`);
    if (!f.descripcion.trim()) return toast.error("Pon la descripción de la cuenta.");
    const o = (v: string) => v.trim() || null;
    try {
      const guardada = await guardar.mutateAsync({
        nueva: !cuenta, codigo, descripcion: f.descripcion.trim(), nif: o(f.nif), direccion: o(f.direccion), cp: o(f.cp), poblacion: o(f.poblacion), provincia: o(f.provincia),
        telefono: o(f.telefono), email: o(f.email), observaciones: o(f.observaciones),
      });
      toast.success("Cuenta guardada.");
      onGuardada?.(guardada);
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function borrarCuenta() {
    if (!cuenta) return;
    if (!(await confirmar({ titulo: `Borrar la cuenta ${cuenta.codigo}`, descripcion: `«${cuenta.descripcion}». Solo se puede borrar si no tiene apuntes.`, accion: "Borrar" }))) return;
    try {
      await borrar.mutateAsync(cuenta.codigo);
      toast.success("Cuenta borrada.");
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92dvh] max-w-2xl">
        <DialogHeader>
          <DialogTitle>{cuenta ? `${cuenta.codigo} · ${cuenta.descripcion}` : "Nueva cuenta"}</DialogTitle>
          <DialogDescription>
            {cuenta
              ? cuenta.auxiliar ? "Cuenta auxiliar: admite apuntes." : "Cuenta de grupo: agrupa a las que empiezan por su código y no admite apuntes."
              : `Con ${digitos} dígitos es una cuenta auxiliar (admite apuntes); con menos, una de grupo. Puedes escribirla corta: «430.12» es ${cuentaCompleta("430.12", digitos)}.`}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-6">
          <Campo id="cu-cod" etiqueta="Cuenta" className="sm:col-span-2" ayuda={!cuenta && codigo ? `${codigo} · ${auxiliar ? "auxiliar" : "de grupo"}` : undefined}>
            <Input id="cu-cod" inputMode="decimal" disabled={!!cuenta || !puedeEditar} maxLength={13} value={f.codigo} onChange={(e) => set("codigo")(e.target.value.replace(/[^\d.]/g, ""))} />
          </Campo>
          <Campo id="cu-des" etiqueta="Descripción" className="sm:col-span-4"><Input id="cu-des" disabled={!puedeEditar} maxLength={200} value={f.descripcion} onChange={(e) => set("descripcion")(e.target.value)} /></Campo>
          {(auxiliar || cuenta?.auxiliar) && (
            <>
              <p className="text-xs text-muted-foreground sm:col-span-6">Si es un cliente, un proveedor o un acreedor, sus datos salen en los libros de IVA.</p>
              <Campo id="cu-nif" etiqueta="NIF" className="sm:col-span-2"><Input id="cu-nif" disabled={!puedeEditar} maxLength={20} value={f.nif} onChange={(e) => set("nif")(e.target.value)} /></Campo>
              <Campo id="cu-tel" etiqueta="Teléfono" className="sm:col-span-2"><Input id="cu-tel" inputMode="tel" disabled={!puedeEditar} value={f.telefono} onChange={(e) => set("telefono")(e.target.value)} /></Campo>
              <Campo id="cu-mail" etiqueta="Email" className="sm:col-span-2"><Input id="cu-mail" inputMode="email" disabled={!puedeEditar} value={f.email} onChange={(e) => set("email")(e.target.value)} /></Campo>
              <Campo id="cu-dir" etiqueta="Dirección" className="sm:col-span-3"><Input id="cu-dir" disabled={!puedeEditar} value={f.direccion} onChange={(e) => set("direccion")(e.target.value)} /></Campo>
              <Campo id="cu-cp" etiqueta="C. P." className="sm:col-span-1"><Input id="cu-cp" disabled={!puedeEditar} maxLength={12} value={f.cp} onChange={(e) => set("cp")(e.target.value)} /></Campo>
              <Campo id="cu-pob" etiqueta="Población" className="sm:col-span-1"><Input id="cu-pob" disabled={!puedeEditar} value={f.poblacion} onChange={(e) => set("poblacion")(e.target.value)} /></Campo>
              <Campo id="cu-prov" etiqueta="Provincia" className="sm:col-span-1"><Input id="cu-prov" disabled={!puedeEditar} value={f.provincia} onChange={(e) => set("provincia")(e.target.value)} /></Campo>
            </>
          )}
          <Campo id="cu-obs" etiqueta="Observaciones" className="sm:col-span-6"><Textarea id="cu-obs" rows={2} disabled={!puedeEditar} value={f.observaciones} onChange={(e) => set("observaciones")(e.target.value)} /></Campo>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          {cuenta && puedeEditar ? <Button variant="ghost" className="text-destructive" onClick={borrarCuenta} disabled={borrar.isPending}><Trash2 />Borrar</Button> : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onCerrar}>{puedeEditar ? "Cancelar" : "Cerrar"}</Button>
            {puedeEditar && <Button onClick={guardarCuenta} disabled={guardar.isPending}>Guardar</Button>}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
