import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { POR_PAGINA } from "@/hooks/useVentas";
import type { DocumentoVenta, EstadoCobro } from "@/lib/ventas/tipos";
import { ESTADOS_COBRO, etiquetaEstado } from "@/lib/ventas/tipos";
import { cn } from "@/lib/utils";

/** Valor que solo cambia cuando se deja de teclear (para no consultar en cada tecla). */
export function useRetrasado<T>(valor: T, ms = 300): T {
  const [v, setV] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setV(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return v;
}

export function CajaBusqueda({ valor, onCambio, etiqueta, className }: { valor: string; onCambio: (v: string) => void; etiqueta: string; className?: string }) {
  return (
    <div className={cn("relative min-w-0 flex-1", className)}>
      <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input aria-label={etiqueta} className="pl-8" placeholder={etiqueta} value={valor} onChange={(e) => onCambio(e.target.value)} />
    </div>
  );
}

/** «1–50 de 3.958» con anterior y siguiente. No se pinta si todo cabe en una página. */
export function Paginacion({ pagina, total, onCambio }: { pagina: number; total: number; onCambio: (p: number) => void }) {
  if (total <= POR_PAGINA) return total > 0 ? <p className="text-xs text-muted-foreground">{total.toLocaleString("es-ES")} en total</p> : null;
  const desde = pagina * POR_PAGINA + 1;
  const hasta = Math.min((pagina + 1) * POR_PAGINA, total);
  return (
    <div className="flex items-center justify-end gap-2 text-sm">
      <span className="text-muted-foreground">{desde.toLocaleString("es-ES")}–{hasta.toLocaleString("es-ES")} de {total.toLocaleString("es-ES")}</span>
      <Button size="icon" variant="outline" aria-label="Página anterior" disabled={pagina === 0} onClick={() => onCambio(pagina - 1)}><ChevronLeft /></Button>
      <Button size="icon" variant="outline" aria-label="Página siguiente" disabled={hasta >= total} onClick={() => onCambio(pagina + 1)}><ChevronRight /></Button>
    </div>
  );
}

const TONOS = {
  gris: "border-border bg-muted text-muted-foreground",
  azul: "border-primary/40 bg-primary/10 text-foreground",
  verde: "border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
  ambar: "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  rojo: "border-red-600/40 bg-red-500/10 text-red-800 dark:text-red-300",
} as const;

export function Etiqueta({ tono, children }: { tono: keyof typeof TONOS; children: ReactNode }) {
  return <span className={cn("inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", TONOS[tono])}>{children}</span>;
}

const TONO_ESTADO: Record<string, keyof typeof TONOS> = {
  pendiente: "ambar", enviado: "azul", aceptado: "verde", rechazado: "rojo", facturado: "verde", borrador: "ambar", emitida: "azul", anulada: "rojo",
};
const TONO_COBRO: Record<EstadoCobro, keyof typeof TONOS> = { pendiente: "ambar", parcial: "ambar", cobrada: "verde", devuelta: "rojo" };

export function EtiquetaEstado({ d }: { d: Pick<DocumentoVenta, "tipo" | "estado"> }) {
  return <Etiqueta tono={TONO_ESTADO[d.estado] ?? "gris"}>{etiquetaEstado(d.tipo, d.estado)}</Etiqueta>;
}

/** Estado de cobro: solo tiene sentido en facturas emitidas y en albaranes. */
export function EtiquetaCobro({ d }: { d: Pick<DocumentoVenta, "tipo" | "estado" | "estado_cobro" | "total"> }) {
  if (d.tipo === "presupuesto" || (d.tipo === "factura" && d.estado !== "emitida")) return null;
  if (d.tipo === "albaran" && d.estado_cobro === "pendiente") return null;
  if (d.total === 0) return null;
  return <Etiqueta tono={TONO_COBRO[d.estado_cobro]}>{d.total < 0 && d.estado_cobro === "cobrada" ? "Devuelta al cliente" : ESTADOS_COBRO[d.estado_cobro]}</Etiqueta>;
}

/**
 * Buscador con lista de resultados debajo (clientes, artículos): consulta al dejar de teclear y deja elegir con el
 * ratón o con flechas e Intro.
 */
export function BuscadorConLista<T>({ etiqueta, buscar, onElegir, pintar, clave, pie }: {
  etiqueta: string;
  buscar: (texto: string) => Promise<T[]>;
  onElegir: (t: T) => void;
  pintar: (t: T) => ReactNode;
  clave: (t: T) => string;
  /** Algo fijo al final de la lista (p. ej. «Crear cliente nuevo»). */
  pie?: (texto: string, cerrar: () => void) => ReactNode;
}) {
  const [texto, setTexto] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [resultados, setResultados] = useState<T[]>([]);
  const [cargando, setCargando] = useState(false);
  const [activo, setActivo] = useState(0);
  const retrasado = useRetrasado(texto, 250);
  const caja = useRef<HTMLDivElement>(null);
  const buscarRef = useRef(buscar);
  buscarRef.current = buscar;

  useEffect(() => {
    if (!abierto) return;
    let vigente = true;
    setCargando(true);
    buscarRef.current(retrasado).then((r) => {
      if (!vigente) return;
      setResultados(r);
      setActivo(0);
    }).catch(() => vigente && setResultados([])).finally(() => vigente && setCargando(false));
    return () => { vigente = false; };
  }, [retrasado, abierto]);

  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => { if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false); };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [abierto]);

  const elegir = (t: T) => {
    onElegir(t);
    setTexto("");
    setAbierto(false);
  };

  return (
    <div ref={caja} className="relative"
      onKeyDown={(e) => {
        if (!abierto) return;
        if (e.key === "Escape") { e.stopPropagation(); setAbierto(false); }
        else if (e.key === "ArrowDown") { e.preventDefault(); setActivo((a) => Math.min(a + 1, resultados.length - 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setActivo((a) => Math.max(a - 1, 0)); }
        else if (e.key === "Enter" && resultados[activo]) { e.preventDefault(); elegir(resultados[activo]); }
      }}>
      <CajaBusqueda etiqueta={etiqueta} valor={texto} onCambio={(v) => { setTexto(v); setAbierto(true); }} />
      {abierto && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-md border bg-popover p-1 text-sm shadow-md" role="listbox" aria-label={etiqueta}>
          {cargando && resultados.length === 0 ? <p className="px-2 py-1.5 text-muted-foreground">Buscando…</p>
            : resultados.length === 0 ? <p className="px-2 py-1.5 text-muted-foreground">Nada coincide.</p>
            : resultados.map((r, i) => (
              <button key={clave(r)} type="button" role="option" aria-selected={i === activo} onMouseEnter={() => setActivo(i)} onClick={() => elegir(r)}
                className={cn("block w-full rounded px-2 py-1.5 text-left", i === activo && "bg-accent text-accent-foreground")}>
                {pintar(r)}
              </button>
            ))}
          {pie && <div className="mt-1 border-t pt-1">{pie(texto, () => { setTexto(""); setAbierto(false); })}</div>}
        </div>
      )}
    </div>
  );
}
