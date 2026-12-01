import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useConfigProyectos, useGuardarLinea, useProveedoresProyectos } from "@/hooks/useProyectos";
import { bajoMinimo, descuentoCliente, euros, importeLinea, precioMinimo, precioViaje, costeLinea, multiplicador, veces } from "@/lib/proyectos/calculos";
import {
  CATEGORIAS_MO, CONFIG_POR_DEFECTO, MOTIVO_ISP_POR_DEFECTO, PARTIDAS, TIPOS_IVA, type CategoriaMo, type Cliente, type IvaPct,
  type LineaProyecto, type Proyecto, type TipoLinea,
} from "@/lib/proyectos/tipos";
import { Campo, Selector, leerNumero, tono } from "./comunes";

const TITULOS: Record<TipoLinea, string> = { material: "Material", mano_obra: "Mano de obra", desplazamiento: "Desplazamiento", otro: "Otra parte" };

/** Añadir o cambiar una parte del presupuesto al cliente. */
export function DialogoLinea({ proyecto, cliente, tipo, linea, orden, onCerrar }: {
  proyecto: Proyecto; cliente?: Cliente; tipo: TipoLinea; linea?: LineaProyecto; orden: number; onCerrar: () => void;
}) {
  const { data: config = CONFIG_POR_DEFECTO } = useConfigProyectos();
  const { data: proveedores = [] } = useProveedoresProyectos();
  const guardar = useGuardarLinea();
  const partidaInicial = linea?.partida ?? (tipo === "mano_obra" ? "mano_obra" : tipo === "desplazamiento" ? "desplazamiento" : proyecto.tipo_trabajo || "vidrio");
  const viaje = precioViaje(proyecto.distancia_km, config.euros_cada_10km);
  const [f, setF] = useState(() => ({
    descripcion: linea?.descripcion ?? (tipo === "mano_obra" ? "Oficial" : tipo === "desplazamiento" ? `Viajes a la obra (${proyecto.distancia_km} km)` : ""),
    partida: partidaInicial,
    categoria_mo: (linea?.categoria_mo ?? "oficial") as CategoriaMo,
    proveedor_id: linea?.proveedor_id ? String(linea.proveedor_id) : "",
    cantidad: String(linea?.cantidad ?? (tipo === "desplazamiento" ? 2 : 1)),
    unidad: linea?.unidad ?? (tipo === "mano_obra" ? "h" : tipo === "desplazamiento" ? "viaje" : "ud"),
    coste_unitario: String(linea?.coste_unitario ?? (tipo === "mano_obra" ? config.mano_obra.oficial.coste : tipo === "desplazamiento" ? viaje : 0)),
    precio_unitario: String(linea?.precio_unitario ?? (tipo === "mano_obra" ? config.mano_obra.oficial.venta : tipo === "desplazamiento" ? viaje : 0)),
    descuento_pct: String(linea?.descuento_pct ?? descuentoCliente(cliente?.descuentos, partidaInicial)),
    iva_pct: String(linea?.iva_pct ?? 21),
    motivo_iva: linea?.motivo_iva ?? "",
    pendiente: linea?.pendiente ?? false,
  }));
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  const cambiarPartida = (v: string) => setF((x) => ({ ...x, partida: v, descuento_pct: String(descuentoCliente(cliente?.descuentos, v)) }));
  const cambiarCategoria = (v: string) => {
    const c = v as CategoriaMo;
    setF((x) => ({
      ...x, categoria_mo: c, coste_unitario: String(config.mano_obra[c].coste), precio_unitario: String(config.mano_obra[c].venta),
      descripcion: CATEGORIAS_MO.find((m) => m.valor === c)?.etiqueta ?? x.descripcion,
    }));
  };

  const calc = {
    tipo, cantidad: leerNumero(f.cantidad), coste_unitario: leerNumero(f.coste_unitario), precio_unitario: leerNumero(f.precio_unitario),
    descuento_pct: leerNumero(f.descuento_pct), iva_pct: Number(f.iva_pct) as IvaPct, pendiente: f.pendiente,
  };
  const importe = importeLinea(calc);
  const coste = costeLinea(calc);
  const mult = multiplicador(importe, coste);
  const bajo = bajoMinimo(calc, config.multiplicador_minimo);
  const minimo = precioMinimo(calc.coste_unitario, config.multiplicador_minimo, calc.descuento_pct);

  async function guardarLinea() {
    if (!f.descripcion.trim()) return toast.error("Pon una descripción.");
    if (calc.iva_pct === 0 && !f.motivo_iva.trim()) return toast.error("Con IVA 0 % hay que poner el motivo (inversión del sujeto pasivo).");
    try {
      await guardar.mutateAsync({
        id: linea?.id, proyecto_id: proyecto.id, orden: linea?.orden ?? orden, tipo, partida: f.partida,
        categoria_mo: tipo === "mano_obra" ? f.categoria_mo : null, descripcion: f.descripcion.trim(),
        proveedor_id: tipo === "material" && f.proveedor_id ? Number(f.proveedor_id) : null,
        cantidad: calc.cantidad, unidad: f.unidad.trim() || "ud", coste_unitario: calc.coste_unitario, precio_unitario: calc.precio_unitario,
        descuento_pct: Math.min(100, Math.max(0, calc.descuento_pct)), iva_pct: calc.iva_pct, motivo_iva: calc.iva_pct === 0 ? f.motivo_iva.trim() : null,
        pendiente: f.pendiente,
      });
      onCerrar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{linea ? "Cambiar" : "Añadir"}: {TITULOS[tipo].toLowerCase()}</DialogTitle>
          <DialogDescription>
            {tipo === "material" && `El precio de venta tiene que ser como mínimo ×${config.multiplicador_minimo} del coste.`}
            {tipo === "mano_obra" && "Horas previstas × €/hora de la categoría (Ajustes)."}
            {tipo === "desplazamiento" && `${config.euros_cada_10km} € cada 10 km de ida, por viaje: ${euros(viaje)} por viaje a esta obra.`}
            {tipo === "otro" && "Cualquier otra parte (alquiler de andamio, grúa…)."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {tipo === "mano_obra" && (
            <Campo id="dl-mo" etiqueta="Categoría">
              <Selector id="dl-mo" value={f.categoria_mo} onChange={cambiarCategoria}>
                {CATEGORIAS_MO.map((c) => <option key={c.valor} value={c.valor}>{c.etiqueta}</option>)}
              </Selector>
            </Campo>
          )}
          <Campo id="dl-desc" etiqueta="Descripción" className={tipo === "mano_obra" ? "" : "sm:col-span-2"}>
            <Input id="dl-desc" value={f.descripcion} onChange={(e) => set("descripcion")(e.target.value)} />
          </Campo>
          {(tipo === "material" || tipo === "otro") && (
            <Campo id="dl-partida" etiqueta="Partida (para el descuento del cliente)">
              <Selector id="dl-partida" value={f.partida} onChange={cambiarPartida}>
                {PARTIDAS.filter((p) => p.valor !== "mano_obra" && p.valor !== "desplazamiento").map((p) => <option key={p.valor} value={p.valor}>{p.etiqueta}</option>)}
              </Selector>
            </Campo>
          )}
          {tipo === "material" && (
            <Campo id="dl-prov" etiqueta="Proveedor elegido">
              <Selector id="dl-prov" value={f.proveedor_id} onChange={set("proveedor_id")}>
                <option value="">Sin indicar</option>
                {proveedores.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </Selector>
            </Campo>
          )}
          <Campo id="dl-cant" etiqueta={tipo === "mano_obra" ? "Horas" : tipo === "desplazamiento" ? "Viajes" : "Cantidad"}>
            <Input id="dl-cant" inputMode="decimal" value={f.cantidad} onChange={(e) => set("cantidad")(e.target.value)} />
          </Campo>
          {(tipo === "material" || tipo === "otro") && (
            <Campo id="dl-ud" etiqueta="Unidad"><Input id="dl-ud" value={f.unidad} onChange={(e) => set("unidad")(e.target.value)} placeholder="ud, m², ml" /></Campo>
          )}
          <Campo id="dl-coste" etiqueta="Coste unitario (€)">
            <Input id="dl-coste" inputMode="decimal" value={f.coste_unitario} onChange={(e) => set("coste_unitario")(e.target.value)} />
          </Campo>
          <Campo id="dl-precio" etiqueta="Precio unitario al cliente (€)"
            ayuda={tipo === "material" && calc.coste_unitario > 0 ? `Mínimo ×${config.multiplicador_minimo} con el descuento: ${euros(minimo)}` : undefined}>
            <div className="flex gap-1">
              <Input id="dl-precio" inputMode="decimal" value={f.precio_unitario} onChange={(e) => set("precio_unitario")(e.target.value)} />
              {tipo === "material" && calc.coste_unitario > 0 && (
                <Button type="button" variant="outline" size="sm" className="h-10" onClick={() => set("precio_unitario")(String(minimo))}>×{config.multiplicador_minimo}</Button>
              )}
            </div>
          </Campo>
          <Campo id="dl-dto" etiqueta="Descuento (%)" ayuda={cliente ? `Ficha de ${cliente.nombre}: ${descuentoCliente(cliente.descuentos, f.partida)} %` : undefined}>
            <Input id="dl-dto" inputMode="decimal" value={f.descuento_pct} onChange={(e) => set("descuento_pct")(e.target.value)} />
          </Campo>
          <Campo id="dl-iva" etiqueta="IVA de esta parte">
            <Selector id="dl-iva" value={f.iva_pct} onChange={(v) => setF((x) => ({ ...x, iva_pct: v, motivo_iva: v === "0" && !x.motivo_iva ? MOTIVO_ISP_POR_DEFECTO : x.motivo_iva }))}>
              {TIPOS_IVA.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
            </Selector>
          </Campo>
          {f.iva_pct === "0" && (
            <Campo id="dl-motivo" etiqueta="Motivo del IVA 0 % (sale en el presupuesto)" className="sm:col-span-2">
              <Input id="dl-motivo" value={f.motivo_iva} onChange={(e) => set("motivo_iva")(e.target.value)} />
            </Campo>
          )}
          {tipo === "material" && (
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={f.pendiente} onChange={(e) => setF((x) => ({ ...x, pendiente: e.target.checked }))} />
              Falta el presupuesto del proveedor (se apunta para no olvidarla y no suma)
            </label>
          )}
        </div>
        <div className="flex flex-wrap justify-between gap-2 rounded-md bg-muted/40 p-3 text-sm">
          <span>Importe: <strong>{euros(importe)}</strong> sin IVA</span>
          <span>Coste: {euros(coste)}</span>
          {tipo === "material" && <span className={tono(mult == null ? null : !bajo)}>Venta {veces(mult)} del coste{bajo ? ` (mínimo ×${config.multiplicador_minimo})` : ""}</span>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
          <Button onClick={guardarLinea} disabled={guardar.isPending}>{guardar.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
