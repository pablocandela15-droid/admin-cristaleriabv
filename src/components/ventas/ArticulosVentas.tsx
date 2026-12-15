import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { confirmar } from "@/components/ui/confirmar";
import { Campo, Selector, leerNumero } from "@/components/proyectos/comunes";
import { siguienteCodigo, useArticulos, useBorrarArticulo, useConfigVentas, useFamilias, useGuardarArticulo, useGuardarFamilia, useSiguienteCodigo } from "@/hooks/useVentas";
import { useConfigConta } from "@/hooks/useContabilidad";
import { cantidad, euros, ivaDeTipo } from "@/lib/ventas/calculos";
import { CONFIG_VENTAS_POR_DEFECTO, type Articulo, type Familia, type IvaTipo } from "@/lib/ventas/tipos";
import { CajaBusqueda, Etiqueta, Paginacion, useRetrasado } from "./comunes";

const TIPOS_IVA: { valor: IvaTipo; etiqueta: string }[] = [
  { valor: "general", etiqueta: "General" }, { valor: "reducido", etiqueta: "Reducido" }, { valor: "superreducido", etiqueta: "Superreducido" }, { valor: "exento", etiqueta: "Exento" },
];
const n = (v: number | null | undefined) => (v ? String(v).replace(".", ",") : "");

/** Artículos con su precio de tarifa: lo que se añade a las líneas de un documento. */
export function ArticulosVentas({ puedeEditar }: { puedeEditar: boolean }) {
  const [busqueda, setBusqueda] = useState("");
  const [familia, setFamilia] = useState("");
  const [inactivos, setInactivos] = useState(false);
  const [pagina, setPagina] = useState(0);
  const [editar, setEditar] = useState<Articulo | "nuevo" | null>(null);
  const [verFamilias, setVerFamilias] = useState(false);
  const texto = useRetrasado(busqueda);
  const { data: familias = [] } = useFamilias();
  const { data, isLoading, isFetching, error } = useArticulos({ busqueda: texto, familia, inactivos, pagina });
  const filas = data?.filas ?? [];
  useEffect(() => setPagina(0), [texto, familia, inactivos]);
  const nombreFamilia = (id: string | null) => familias.find((f) => f.id === id)?.descripcion ?? "";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <CajaBusqueda etiqueta="Buscar artículo por código, descripción o referencia" valor={busqueda} onCambio={setBusqueda} className="min-w-[220px]" />
        <Selector value={familia} onChange={setFamilia} className="w-auto min-w-[160px]">
          <option value="">Todas las familias</option>
          <option value="sin">Sin familia</option>
          {familias.map((f) => <option key={f.id} value={f.id}>{f.descripcion}</option>)}
        </Selector>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inactivos} onChange={(e) => setInactivos(e.target.checked)} />Ver también los desactivados</label>
        {puedeEditar && <Button variant="outline" onClick={() => setVerFamilias(true)}>Familias</Button>}
        {puedeEditar && <Button onClick={() => setEditar("nuevo")}><Plus />Nuevo artículo</Button>}
      </div>
      {error ? <p className="text-sm text-destructive">{(error as Error).message}</p>
        : isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
        : filas.length === 0 ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{texto || familia ? "Ningún artículo coincide." : "Todavía no hay artículos. Puedes darlos de alta aquí o traerlos de Factusol desde Ajustes."}</p>
        : (
          <div className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
            <Table>
              <TableHeader>
                <TableRow>
                  {/* En el móvil solo la descripción (con el código debajo) y el precio (sin scroll horizontal). */}
                  <TableHead className="hidden w-28 md:table-cell">Código</TableHead>
                  <TableHead>Descripción</TableHead>
                  <TableHead className="hidden md:table-cell">Familia</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Coste</TableHead>
                  <TableHead className="text-right">Precio</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Stock</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map((a) => (
                  <TableRow key={a.id} className={a.activo ? "cursor-pointer" : "cursor-pointer opacity-60"} onClick={() => setEditar(a)}>
                    <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">{a.codigo}</TableCell>
                    <TableCell className="w-full max-w-0">
                      <button type="button" className="block max-w-full truncate text-left font-medium underline-offset-2 hover:underline" onClick={(e) => { e.stopPropagation(); setEditar(a); }}>{a.descripcion}</button>
                      <span className="block truncate text-xs text-muted-foreground md:hidden">{[a.codigo, nombreFamilia(a.familia_id)].filter(Boolean).join(" · ")}</span>
                      {!a.activo && <Etiqueta tono="gris">Desactivado</Etiqueta>}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{nombreFamilia(a.familia_id) || "—"}</TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">{a.coste ? euros(a.coste) : "—"}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{euros(a.precio)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">{a.controla_stock ? cantidad(a.stock) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      <Paginacion pagina={pagina} total={data?.total ?? 0} onCambio={setPagina} />
      {editar && <DialogoArticulo articulo={editar === "nuevo" ? undefined : editar} familias={familias} puedeEditar={puedeEditar} onCerrar={() => setEditar(null)} />}
      {verFamilias && <DialogoFamilias familias={familias} onCerrar={() => setVerFamilias(false)} />}
    </div>
  );
}

function DialogoArticulo({ articulo, familias, puedeEditar, onCerrar }: { articulo?: Articulo; familias: Familia[]; puedeEditar: boolean; onCerrar: () => void }) {
  const guardar = useGuardarArticulo();
  const borrar = useBorrarArticulo();
  const { data: configLeida } = useConfigVentas();
  const config = configLeida ?? CONFIG_VENTAS_POR_DEFECTO;
  /** Al crearlo, el código vacío es el siguiente libre (el mayor código de solo números + 1). */
  const { data: siguiente } = useSiguienteCodigo("articulo", puedeEditar && !articulo);
  const [f, setF] = useState({
    codigo: articulo?.codigo ?? "", descripcion: articulo?.descripcion ?? "", descripcion_larga: articulo?.descripcion_larga ?? "", familia_id: articulo?.familia_id ?? "",
    iva_tipo: (articulo?.iva_tipo ?? "general") as IvaTipo, coste: n(articulo?.coste), precio: n(articulo?.precio), unidad: articulo?.unidad ?? "ud",
    referencia_proveedor: articulo?.referencia_proveedor ?? "", codigo_barras: articulo?.codigo_barras ?? "", controla_stock: articulo?.controla_stock ?? false,
    stock: n(articulo?.stock), ubicacion: articulo?.ubicacion ?? "", observaciones: articulo?.observaciones ?? "", activo: articulo?.activo ?? true,
    cuenta_ventas: articulo?.cuenta_ventas ?? "",
  });
  /** La cuenta de ventas solo se enseña si ContaGlass está puesto en la base. */
  const hayConta = !!useConfigConta().data;
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const coste = leerNumero(f.coste);
  const precio = leerNumero(f.precio);
  const iva = ivaDeTipo(f.iva_tipo, config);

  async function guardarArticulo() {
    if (articulo && !f.codigo.trim()) return toast.error("Pon el código del artículo.");
    if (!f.descripcion.trim()) return toast.error("Pon la descripción.");
    if (coste < 0 || precio < 0) return toast.error("El coste y el precio no pueden ser negativos.");
    if (f.cuenta_ventas && (f.cuenta_ventas.length < 3 || f.cuenta_ventas.length > 12)) return toast.error("La cuenta de ventas tiene entre 3 y 12 dígitos.");
    // Vacío al crearlo: el siguiente libre. Si otro lo coge a la vez, se pide otro (hasta 3 veces).
    const automatico = !articulo && !f.codigo.trim();
    try {
      for (let intento = 1; ; intento++) {
        const codigo = automatico ? await siguienteCodigo("articulo") : f.codigo.trim();
        if (!codigo) return toast.error("Pon el código del artículo (el automático aún no está disponible).");
        try {
          await guardarCon(codigo);
          toast.success(automatico ? `Artículo guardado con el código ${codigo}.` : "Artículo guardado.");
          break;
        } catch (e) {
          if (!(automatico && intento < 3 && /artículo con ese código/.test((e as Error).message))) throw e;
        }
      }
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  function guardarCon(codigo: string) {
    const o = (v: string) => v.trim() || null;
    return guardar.mutateAsync({
      ...(hayConta ? { cuenta_ventas: f.cuenta_ventas || null } : {}),
      id: articulo?.id, codigo, descripcion: f.descripcion.trim(), descripcion_larga: o(f.descripcion_larga), familia_id: f.familia_id || null,
      iva_tipo: f.iva_tipo, coste, precio, unidad: f.unidad.trim() || "ud", referencia_proveedor: o(f.referencia_proveedor), codigo_barras: o(f.codigo_barras),
      controla_stock: f.controla_stock, stock: leerNumero(f.stock), ubicacion: o(f.ubicacion), observaciones: o(f.observaciones), activo: f.activo,
    });
  }

  async function borrarArticulo() {
    if (!articulo) return;
    if (!(await confirmar({ titulo: `Borrar «${articulo.descripcion}»`, descripcion: "Los documentos que ya lo usan conservan su línea. Si solo quieres que deje de salir en el buscador, desactívalo.", accion: "Borrar" }))) return;
    try {
      await borrar.mutateAsync(articulo.id);
      toast.success("Artículo borrado.");
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92dvh] max-w-3xl">
        <DialogHeader>
          <DialogTitle>{articulo ? articulo.descripcion : "Nuevo artículo"}</DialogTitle>
          <DialogDescription>{articulo?.origen === "factusol" ? "Llegó de Factusol. Si lo cambias aquí, una nueva importación no lo pisa." : "Lo que pongas aquí es lo que propone el documento al añadirlo; en cada línea se puede cambiar."}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-6">
          <Campo id="ar-cod" etiqueta="Código" className="sm:col-span-2" ayuda={!articulo && puedeEditar ? "Vacío: el siguiente libre." : undefined}>
            <Input id="ar-cod" disabled={!puedeEditar} maxLength={30} value={f.codigo} placeholder={!articulo && siguiente ? siguiente : undefined} onChange={(e) => set("codigo")(e.target.value)} />
          </Campo>
          <Campo id="ar-des" etiqueta="Descripción" className="sm:col-span-4"><Input id="ar-des" disabled={!puedeEditar} value={f.descripcion} onChange={(e) => set("descripcion")(e.target.value)} /></Campo>
          <Campo id="ar-larga" etiqueta="Texto para el documento (si es distinto de la descripción)" className="sm:col-span-6">
            <Textarea id="ar-larga" rows={2} disabled={!puedeEditar} value={f.descripcion_larga} onChange={(e) => set("descripcion_larga")(e.target.value)} />
          </Campo>
          <Campo id="ar-fam" etiqueta="Familia" className="sm:col-span-3">
            <Selector id="ar-fam" disabled={!puedeEditar} value={f.familia_id} onChange={set("familia_id")}>
              <option value="">Sin familia</option>
              {familias.map((x) => <option key={x.id} value={x.id}>{x.descripcion}</option>)}
            </Selector>
          </Campo>
          <Campo id="ar-iva" etiqueta="IVA" className="sm:col-span-2">
            <Selector id="ar-iva" disabled={!puedeEditar} value={f.iva_tipo} onChange={(v) => setF((x) => ({ ...x, iva_tipo: v as IvaTipo }))}>
              {TIPOS_IVA.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta} ({cantidad(ivaDeTipo(t.valor, config), 2)} %)</option>)}
            </Selector>
          </Campo>
          <Campo id="ar-ud" etiqueta="Unidad" className="sm:col-span-1"><Input id="ar-ud" disabled={!puedeEditar} maxLength={10} value={f.unidad} onChange={(e) => set("unidad")(e.target.value)} /></Campo>
          <Campo id="ar-coste" etiqueta="Coste (sin IVA)" className="sm:col-span-2"><Input id="ar-coste" inputMode="decimal" className="text-right" disabled={!puedeEditar} value={f.coste} onChange={(e) => set("coste")(e.target.value)} /></Campo>
          <Campo id="ar-precio" etiqueta="Precio de venta (sin IVA)" className="sm:col-span-2"
            ayuda={precio > 0 ? `${euros(Math.round(precio * (100 + iva)) / 100)} con IVA${coste > 0 ? ` · margen ${cantidad(Math.round(((precio - coste) / precio) * 1000) / 10, 1)} %` : ""}` : undefined}>
            <Input id="ar-precio" inputMode="decimal" className="text-right" disabled={!puedeEditar} value={f.precio} onChange={(e) => set("precio")(e.target.value)} />
          </Campo>
          <Campo id="ar-ref" etiqueta="Referencia del proveedor" className="sm:col-span-2"><Input id="ar-ref" disabled={!puedeEditar} value={f.referencia_proveedor} onChange={(e) => set("referencia_proveedor")(e.target.value)} /></Campo>
          <Campo id="ar-ean" etiqueta="Código de barras" className="sm:col-span-2"><Input id="ar-ean" disabled={!puedeEditar} value={f.codigo_barras} onChange={(e) => set("codigo_barras")(e.target.value)} /></Campo>
          {hayConta && (
            <Campo id="ar-cuenta" etiqueta="Cuenta de ventas (ContaGlass)" className="sm:col-span-2" ayuda="Vacía: la de su familia o la general.">
              <Input id="ar-cuenta" inputMode="numeric" maxLength={12} disabled={!puedeEditar} value={f.cuenta_ventas} onChange={(e) => set("cuenta_ventas")(e.target.value.replace(/\D/g, ""))} />
            </Campo>
          )}
          <Campo id="ar-ubi" etiqueta="Ubicación" className="sm:col-span-2"><Input id="ar-ubi" disabled={!puedeEditar} value={f.ubicacion} onChange={(e) => set("ubicacion")(e.target.value)} /></Campo>
          <div className="space-y-1 sm:col-span-2">
            <label className="flex items-center gap-2 pt-1 text-sm"><input type="checkbox" disabled={!puedeEditar} checked={f.controla_stock} onChange={(e) => setF((x) => ({ ...x, controla_stock: e.target.checked }))} />Llevar el stock</label>
            {f.controla_stock && <Input aria-label="Stock actual" inputMode="decimal" className="text-right" disabled={!puedeEditar} value={f.stock} onChange={(e) => set("stock")(e.target.value)} />}
          </div>
          <Campo id="ar-obs" etiqueta="Observaciones (internas)" className="sm:col-span-6"><Textarea id="ar-obs" rows={2} disabled={!puedeEditar} value={f.observaciones} onChange={(e) => set("observaciones")(e.target.value)} /></Campo>
          <label className="flex items-center gap-2 text-sm sm:col-span-6"><input type="checkbox" disabled={!puedeEditar} checked={f.activo} onChange={(e) => setF((x) => ({ ...x, activo: e.target.checked }))} />Activo (sale en el buscador de los documentos)</label>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          {articulo && puedeEditar ? <Button variant="ghost" className="text-destructive" onClick={borrarArticulo} disabled={borrar.isPending}><Trash2 />Borrar</Button> : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onCerrar}>{puedeEditar ? "Cancelar" : "Cerrar"}</Button>
            {puedeEditar && <Button onClick={guardarArticulo} disabled={guardar.isPending}>Guardar</Button>}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DialogoFamilias({ familias, onCerrar }: { familias: Familia[]; onCerrar: () => void }) {
  const guardar = useGuardarFamilia();
  const [nueva, setNueva] = useState({ codigo: "", descripcion: "" });
  const [cambios, setCambios] = useState<Record<string, string>>({});
  const [cuentas, setCuentas] = useState<Record<string, string>>({});
  const hayConta = !!useConfigConta().data;

  async function anadir() {
    if (!nueva.codigo.trim() || !nueva.descripcion.trim()) return toast.error("Pon el código y el nombre de la familia.");
    try {
      await guardar.mutateAsync({ codigo: nueva.codigo.trim().toUpperCase(), descripcion: nueva.descripcion.trim() });
      setNueva({ codigo: "", descripcion: "" });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function renombrar(f: Familia) {
    const nombre = (cambios[f.id] ?? "").trim();
    if (!nombre || nombre === f.descripcion) return;
    try {
      await guardar.mutateAsync({ id: f.id, codigo: f.codigo, descripcion: nombre });
      setCambios(({ [f.id]: _q, ...resto }) => resto);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function cambiarCuenta(f: Familia) {
    const cuenta = cuentas[f.id];
    if (cuenta === undefined || cuenta === (f.cuenta_ventas ?? "")) return;
    if (cuenta && (cuenta.length < 3 || cuenta.length > 12)) return toast.error("La cuenta de ventas tiene entre 3 y 12 dígitos.");
    try {
      await guardar.mutateAsync({ id: f.id, codigo: f.codigo, descripcion: f.descripcion, cuenta_ventas: cuenta || null });
      setCuentas(({ [f.id]: _q, ...resto }) => resto);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92dvh] max-w-lg">
        <DialogHeader>
          <DialogTitle>Familias de artículos</DialogTitle>
          <DialogDescription>
            Sirven para ordenar y filtrar los artículos. El nombre se cambia escribiendo encima.
            {hayConta && " La cuenta es la de ventas de esa familia en ContaGlass (vacía: la general)."}
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-[50dvh] space-y-1 overflow-y-auto">
          {familias.length === 0 && <li className="text-sm text-muted-foreground">Todavía no hay familias.</li>}
          {familias.map((f) => (
            <li key={f.id} className="flex items-center gap-2">
              <span className="w-16 shrink-0 truncate text-xs text-muted-foreground">{f.codigo}</span>
              <Input aria-label={`Nombre de la familia ${f.codigo}`} className="h-9" value={cambios[f.id] ?? f.descripcion} onChange={(e) => setCambios((x) => ({ ...x, [f.id]: e.target.value }))}
                onBlur={() => renombrar(f)} onKeyDown={(e) => e.key === "Enter" && renombrar(f)} />
              {hayConta && (
                <Input aria-label={`Cuenta de ventas de la familia ${f.codigo}`} placeholder="Cuenta" inputMode="numeric" maxLength={12} className="h-9 w-28 shrink-0" value={cuentas[f.id] ?? f.cuenta_ventas ?? ""}
                  onChange={(e) => setCuentas((x) => ({ ...x, [f.id]: e.target.value.replace(/\D/g, "") }))} onBlur={() => cambiarCuenta(f)} onKeyDown={(e) => e.key === "Enter" && cambiarCuenta(f)} />
              )}
            </li>
          ))}
        </ul>
        <div className="flex items-end gap-2 border-t pt-3">
          <Campo id="fa-cod" etiqueta="Código" className="w-24"><Input id="fa-cod" maxLength={10} value={nueva.codigo} onChange={(e) => setNueva({ ...nueva, codigo: e.target.value })} /></Campo>
          <Campo id="fa-des" etiqueta="Nombre" className="flex-1"><Input id="fa-des" value={nueva.descripcion} onChange={(e) => setNueva({ ...nueva, descripcion: e.target.value })} onKeyDown={(e) => e.key === "Enter" && anadir()} /></Campo>
          <Button onClick={anadir} disabled={guardar.isPending}><Plus />Añadir</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
