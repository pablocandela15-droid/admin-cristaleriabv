import { useState, type ReactNode } from "react";
import { Download, FileText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Selector } from "@/components/proyectos/comunes";
import { useConfigVentas } from "@/hooks/useVentas";
import type { TipoExcluible } from "@/hooks/useInformesConta";
import { cuentaCompleta } from "@/lib/contabilidad/calculos";
import { PERIODOS, fechasPeriodo, type Periodo } from "@/lib/contabilidad/informes";
import { abrirPdfConta, nombreArchivoConta, type DatosPdfConta } from "@/lib/contabilidad/pdfInformes";
import { anotarExportacionVentas } from "@/lib/candadoVentas";
import { euros } from "@/lib/ventas/calculos";
import { cn } from "@/lib/utils";
import { exportarCsvConta } from "../comunes";

/** Importe o vacío si es cero (como en los listados de ContaSOL). */
export const importe = (n: number) => (n ? euros(n) : "");
/** Importe para el PDF y el CSV: sin «€». */
export const cifra = (n: number) => (n ? n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "");
/** Saldo con su lado: «1.234,00 D» o «56,00 H». */
export const saldoDH = (n: number, conEuro = true) => (n === 0 ? (conEuro ? euros(0) : "0,00") : `${conEuro ? euros(Math.abs(n)) : cifra(Math.abs(n))} ${n > 0 ? "D" : "H"}`);

/** Periodo del ejercicio: todo, un trimestre, un mes o entre fechas. */
export function usePeriodo(ejercicio: number | null) {
  const [periodo, setPeriodo] = useState<Periodo>("año");
  const [desdeLibre, setDesde] = useState("");
  const [hastaLibre, setHasta] = useState("");
  const { desde, hasta } = fechasPeriodo(ejercicio ?? new Date().getFullYear(), periodo, desdeLibre, hastaLibre);
  const control = (
    <>
      <Selector value={periodo} onChange={setPeriodo} className="w-auto">
        {PERIODOS.map((p) => <option key={p.valor} value={p.valor}>{p.etiqueta}</option>)}
      </Selector>
      {periodo === "fechas" && (
        <>
          <Input type="date" aria-label="Desde la fecha" className="w-auto" value={desdeLibre} onChange={(e) => setDesde(e.target.value)} />
          <Input type="date" aria-label="Hasta la fecha" className="w-auto" value={hastaLibre} onChange={(e) => setHasta(e.target.value)} />
        </>
      )}
    </>
  );
  return { desde, hasta, control };
}

/** Código de cuenta tal y como se pide a la base: «430» es un prefijo; «430.12», la auxiliar 43000012. */
export const codigoRango = (t: string, digitos: number) => {
  const v = t.trim();
  return /^\d+\.\d*$/.test(v) ? cuentaCompleta(v, digitos) : v.replace(/\D/g, "");
};

/** «De la cuenta … a la cuenta …», como en ContaSOL. Vacías = todas. */
export function RangoCuentas({ desde, hasta, onDesde, onHasta, className }: { desde: string; hasta: string; onDesde: (v: string) => void; onHasta: (v: string) => void; className?: string }) {
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <Input aria-label="Desde la cuenta" placeholder="De la cuenta" inputMode="decimal" className="w-32" value={desde}
        onChange={(e) => onDesde(e.target.value)} onBlur={() => { if (desde && !hasta) onHasta(desde); }} />
      <span className="text-sm text-muted-foreground">a</span>
      <Input aria-label="Hasta la cuenta" placeholder="a la cuenta" inputMode="decimal" className="w-32" value={hasta} onChange={(e) => onHasta(e.target.value)} />
    </div>
  );
}

/** Casilla con su texto. */
export function Casilla({ marcada, onCambio, children }: { marcada: boolean; onCambio: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-1.5 text-sm">
      <input type="checkbox" checked={marcada} onChange={(e) => onCambio(e.target.checked)} />
      {children}
    </label>
  );
}

/** Dejar fuera los asientos de regularización y de cierre (y, si se pide, el de apertura). */
export function useExcluir(porDefecto: TipoExcluible[]) {
  const [excluir, setExcluir] = useState<TipoExcluible[]>(porDefecto);
  const cambia = (t: TipoExcluible, v: boolean) => setExcluir((x) => (v ? [...new Set([...x, t])] : x.filter((y) => y !== t)));
  const casillas = (tipos: TipoExcluible[]) => (
    <>
      {tipos.map((t) => (
        <Casilla key={t} marcada={excluir.includes(t)} onCambio={(v) => cambia(t, v)}>
          Sin {t === "apertura" ? "apertura" : t === "regularizacion" ? "regularización" : "cierre"}
        </Casilla>
      ))}
    </>
  );
  return { excluir, casillas };
}

/** Botones «PDF» y «Excel (CSV)» de un informe. El PDF se abre en otra pestaña para verlo o imprimirlo. */
export function Salidas({ pdf, csv, disabled, className }: {
  /** Lo que lleva el PDF (sin la empresa) y el nombre del archivo; puede pedir datos antes (async). */
  pdf?: () => Promise<{ datos: Omit<DatosPdfConta, "empresa">; archivo: string }> | { datos: Omit<DatosPdfConta, "empresa">; archivo: string };
  csv?: () => Promise<{ nombre: string; contenido: string }> | { nombre: string; contenido: string };
  disabled?: boolean;
  className?: string;
}) {
  const { data: config } = useConfigVentas();
  const [ocupado, setOcupado] = useState(false);
  const hacer = async (f: () => Promise<void>) => {
    setOcupado(true);
    try { await f(); } catch (e) { toast.error((e as Error).message); } finally { setOcupado(false); }
  };
  return (
    <div className={cn("flex gap-2", className)}>
      {csv && (
        <Button variant="outline" disabled={disabled || ocupado} onClick={() => hacer(async () => { const r = await csv(); exportarCsvConta(r.nombre, r.contenido); })}>
          <Download />Excel
        </Button>
      )}
      {pdf && (
        <Button variant="outline" disabled={disabled || ocupado} onClick={() => hacer(async () => {
          const r = await pdf();
          await abrirPdfConta({ ...r.datos, empresa: config?.razon_social ?? null }, r.archivo);
          anotarExportacionVentas(`ContaGlass: ${r.archivo}`);
        })}>
          <FileText />{ocupado ? "Preparando…" : "PDF"}
        </Button>
      )}
    </div>
  );
}

export { nombreArchivoConta };

/**
 * Tabla de un informe con la fila de títulos fija arriba al bajar: la tabla tiene su propio scroll (hasta el alto de
 * la pantalla) y el `thead` va pegado arriba.
 */
export function TablaInforme({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("max-h-[calc(100dvh-15rem)] min-h-40 overflow-auto rounded-md border", className)}>
      <table className="w-full caption-bottom text-sm [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-muted [&_thead_th]:shadow-[inset_0_-1px_0_hsl(var(--border))]">
        {children}
      </table>
    </div>
  );
}

export const th = "h-9 px-2 text-left align-middle text-xs font-medium text-muted-foreground whitespace-nowrap";
export const thD = cn(th, "text-right");
export const td = "px-2 py-1.5 align-top";
export const tdD = "px-2 py-1.5 text-right align-top tabular-nums whitespace-nowrap";

export function Aviso({ children, tono = "neutro" }: { children: ReactNode; tono?: "neutro" | "error" | "ambar" }) {
  return (
    <p className={cn("rounded-md border p-3 text-sm",
      tono === "error" ? "border-destructive/40 text-destructive" : tono === "ambar" ? "border-amber-600/40 bg-amber-500/10" : "border-dashed text-muted-foreground")}>
      {children}
    </p>
  );
}

/** Estado común: error, cargando o vacío; si no, el contenido. */
export function Estado({ error, cargando, vacio, textoVacio, children }: { error: unknown; cargando: boolean; vacio: boolean; textoVacio: ReactNode; children: ReactNode }) {
  if (error) return <Aviso tono="error">{(error as Error).message}</Aviso>;
  if (cargando) return <p className="text-sm text-muted-foreground">Cargando…</p>;
  if (vacio) return <Aviso>{textoVacio}</Aviso>;
  return <>{children}</>;
}
