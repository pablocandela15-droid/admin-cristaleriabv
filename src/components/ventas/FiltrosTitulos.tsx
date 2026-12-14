import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, Filter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { CampoOrden, FiltrosColumnas, Orden } from "@/lib/ventas/filtrosColumnas";
import { cn } from "@/lib/utils";

/**
 * Título de columna con su menú, como el autofiltro de Excel: al pulsarlo se abre con el orden y el filtro de esa
 * columna. El embudo se pinta relleno cuando la columna filtra, y la flecha dice si la tabla va ordenada por ella.
 */
export interface OpcionOrden { orden: Orden; etiqueta: string }

const OPCIONES_ORDEN: Record<CampoOrden, OpcionOrden[]> = {
  numero: [
    { orden: { campo: "numero", asc: true }, etiqueta: "Número: de menor a mayor" },
    { orden: { campo: "numero", asc: false }, etiqueta: "Número: de mayor a menor" },
  ],
  fecha: [
    { orden: { campo: "fecha", asc: false }, etiqueta: "Fecha: más recientes primero" },
    { orden: { campo: "fecha", asc: true }, etiqueta: "Fecha: más antiguos primero" },
  ],
  cliente_nombre: [
    { orden: { campo: "cliente_nombre", asc: true }, etiqueta: "Cliente: de la A a la Z" },
    { orden: { campo: "cliente_nombre", asc: false }, etiqueta: "Cliente: de la Z a la A" },
  ],
  estado: [
    { orden: { campo: "estado", asc: true }, etiqueta: "Estado: de la A a la Z" },
    { orden: { campo: "estado", asc: false }, etiqueta: "Estado: de la Z a la A" },
  ],
  total: [
    { orden: { campo: "total", asc: true }, etiqueta: "Total: de menor a mayor" },
    { orden: { campo: "total", asc: false }, etiqueta: "Total: de mayor a menor" },
  ],
};

const mismoOrden = (a: Orden, b: Orden) => a.campo === b.campo && a.asc === b.asc;

export function TituloFiltrable({ titulo, campos, orden, onOrden, activo, onQuitar, children, alinear = "start", className }: {
  titulo: ReactNode;
  /** Etiqueta accesible del botón («Número», «Cliente»…). */
  campos: CampoOrden[];
  orden: Orden;
  onOrden: (o: Orden) => void;
  activo: boolean;
  onQuitar: () => void;
  children: ReactNode;
  alinear?: "start" | "end";
  className?: string;
}) {
  const ordenada = campos.includes(orden.campo);
  const Flecha = orden.asc ? ArrowUp : ArrowDown;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={cn("inline-flex items-center gap-1 rounded px-1 -mx-1 py-0.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          (activo || ordenada) && "text-foreground", className)} aria-label={`Ordenar y filtrar por ${typeof titulo === "string" ? titulo.toLowerCase() : campos.join(", ")}`}>
          {titulo}
          {ordenada && <Flecha className="h-3.5 w-3.5" aria-hidden="true" />}
          <Filter className={cn("h-3.5 w-3.5", activo ? "fill-primary text-primary" : "text-muted-foreground/70")} aria-hidden="true" />
          {activo && <span className="sr-only">(filtrado)</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align={alinear} className="w-72 space-y-3 p-3 text-sm font-normal">
        <div className="space-y-0.5" role="group" aria-label="Ordenar">
          {campos.flatMap((c) => OPCIONES_ORDEN[c]).map((o) => {
            const elegida = mismoOrden(o.orden, orden);
            return (
              <button key={`${o.orden.campo}-${o.orden.asc}`} type="button" aria-pressed={elegida} onClick={() => onOrden(o.orden)}
                className={cn("flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted", elegida && "font-medium")}>
                <Check className={cn("h-4 w-4 shrink-0", !elegida && "invisible")} aria-hidden="true" />{o.etiqueta}
              </button>
            );
          })}
        </div>
        <div className="space-y-3 border-t pt-3">{children}</div>
        {activo && <Button type="button" variant="ghost" size="sm" className="w-full" onClick={onQuitar}>Quitar filtro</Button>}
      </PopoverContent>
    </Popover>
  );
}

type Cambiar = (cambio: Partial<FiltrosColumnas>) => void;

function Rango({ id, titulo, desde, hasta, onDesde, onHasta, tipo }: {
  id: string; titulo: string; desde: string; hasta: string; onDesde: (v: string) => void; onHasta: (v: string) => void; tipo: "numero" | "fecha" | "importe";
}) {
  const props = tipo === "fecha" ? { type: "date" } : { type: "text", inputMode: "decimal" as const, placeholder: tipo === "importe" ? "0,00 €" : "" };
  return (
    <fieldset className="space-y-1">
      <legend className="text-xs font-medium text-muted-foreground">{titulo}</legend>
      {/* Las fechas, una debajo de otra: el campo de fecha del navegador (dd/mm/aaaa + calendario) no cabe en media
          anchura y se cortaba. Número y total sí caben en dos columnas. */}
      <div className={cn("grid gap-2", tipo === "fecha" ? "grid-cols-[auto_1fr] items-center" : "grid-cols-2")}>
        {tipo === "fecha" ? (
          <>
            <Label htmlFor={`${id}-desde`} className="text-xs">Desde</Label>
            <Input id={`${id}-desde`} {...props} className="min-w-0" value={desde} onChange={(e) => onDesde(e.target.value)} />
            <Label htmlFor={`${id}-hasta`} className="text-xs">Hasta</Label>
            <Input id={`${id}-hasta`} {...props} className="min-w-0" value={hasta} onChange={(e) => onHasta(e.target.value)} />
          </>
        ) : (
          <>
            <div className="min-w-0"><Label htmlFor={`${id}-desde`} className="text-xs">Desde</Label><Input id={`${id}-desde`} {...props} className="min-w-0" value={desde} onChange={(e) => onDesde(e.target.value)} /></div>
            <div className="min-w-0"><Label htmlFor={`${id}-hasta`} className="text-xs">Hasta</Label><Input id={`${id}-hasta`} {...props} className="min-w-0" value={hasta} onChange={(e) => onHasta(e.target.value)} /></div>
          </>
        )}
      </div>
    </fieldset>
  );
}

export const FiltroNumero = ({ f, cambiar, id = "f-numero" }: { f: FiltrosColumnas; cambiar: Cambiar; id?: string }) => (
  <Rango id={id} titulo="Número" tipo="numero" desde={f.numeroDesde} hasta={f.numeroHasta} onDesde={(v) => cambiar({ numeroDesde: v })} onHasta={(v) => cambiar({ numeroHasta: v })} />
);
export const FiltroFecha = ({ f, cambiar, id = "f-fecha" }: { f: FiltrosColumnas; cambiar: Cambiar; id?: string }) => (
  <Rango id={id} titulo="Fecha" tipo="fecha" desde={f.fechaDesde} hasta={f.fechaHasta} onDesde={(v) => cambiar({ fechaDesde: v })} onHasta={(v) => cambiar({ fechaHasta: v })} />
);
export const FiltroTotal = ({ f, cambiar, id = "f-total" }: { f: FiltrosColumnas; cambiar: Cambiar; id?: string }) => (
  <Rango id={id} titulo="Total" tipo="importe" desde={f.totalDesde} hasta={f.totalHasta} onDesde={(v) => cambiar({ totalDesde: v })} onHasta={(v) => cambiar({ totalHasta: v })} />
);
export const FiltroCliente = ({ f, cambiar, id = "f-cliente" }: { f: FiltrosColumnas; cambiar: Cambiar; id?: string }) => (
  <div className="space-y-1">
    <Label htmlFor={id} className="text-xs font-medium text-muted-foreground">Cliente contiene</Label>
    <Input id={id} value={f.cliente} placeholder="Nombre del cliente" onChange={(e) => cambiar({ cliente: e.target.value })} />
  </div>
);

/** El estado es el mismo filtro que el desplegable de arriba: cambiar uno cambia el otro. */
export function FiltroEstado({ estado, onEstado, opciones }: { estado: string; onEstado: (v: string) => void; opciones: { valor: string; etiqueta: string }[] }) {
  return (
    <div className="space-y-0.5" role="radiogroup" aria-label="Estado">
      <p className="px-2 text-xs font-medium text-muted-foreground">Estado</p>
      {[{ valor: "", etiqueta: "Todos los estados" }, ...opciones].map((o) => (
        <button key={o.valor || "todos"} type="button" role="radio" aria-checked={estado === o.valor} onClick={() => onEstado(o.valor)}
          className={cn("flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted", estado === o.valor && "font-medium")}>
          <Check className={cn("h-4 w-4 shrink-0", estado !== o.valor && "invisible")} aria-hidden="true" />{o.etiqueta}
        </button>
      ))}
    </div>
  );
}
