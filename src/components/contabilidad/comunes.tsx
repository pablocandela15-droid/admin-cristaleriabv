import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Selector } from "@/components/proyectos/comunes";
import { useRetrasado } from "@/components/ventas/comunes";
import { asegurarAuxiliarDeGrupo, buscarCuentas, leerCuentas, useRefrescarConta } from "@/hooks/useContabilidad";
import { cuentaCompleta, descargarTexto } from "@/lib/contabilidad/calculos";
import { anotarExportacionVentas } from "@/lib/candadoVentas";
import type { CuentaConta, EjercicioConta } from "@/lib/contabilidad/tipos";
import { cn } from "@/lib/utils";

/** Descarga un CSV de ContaGlass y lo deja apuntado en el registro de accesos a «Ventas». */
export function exportarCsvConta(nombre: string, contenido: string): void {
  descargarTexto(nombre, contenido);
  anotarExportacionVentas(`ContaGlass: ${nombre}`);
}

/** Selector del ejercicio con el que se trabaja. */
export function SelectorEjercicio({ ejercicios, valor, onCambio, className }: { ejercicios: EjercicioConta[]; valor: number | null; onCambio: (e: number) => void; className?: string }) {
  if (!ejercicios.length) return null;
  return (
    <label className={cn("flex items-center gap-2 text-sm", className)}>
      <span className="text-muted-foreground">Ejercicio</span>
      <Selector value={valor ? String(valor) : ""} onChange={(v) => onCambio(Number(v))} className="w-auto">
        {ejercicios.map((e) => <option key={e.ejercicio} value={e.ejercicio}>{e.ejercicio}{e.cerrado ? " (cerrado)" : ""}</option>)}
      </Selector>
    </label>
  );
}

/**
 * Caja para escribir una cuenta: por su código («572», «430.12» o entera) o buscando por nombre. Al salir completa el
 * código con ceros y dice qué cuenta es. Si no existe, deja crearla; si lo tecleado es una cuenta de grupo del plan
 * («572»), la auxiliar principal («57200000») se crea sola con su nombre.
 */
export function CajaCuenta({ id, etiqueta, valor, onCambio, digitos, disabled, puedeCrear, nombreInicial, onCrear, soloAuxiliares = true, className }: {
  id?: string; etiqueta: string; valor: string; onCambio: (codigo: string, cuenta: CuentaConta | null) => void; digitos: number; disabled?: boolean;
  /** Con permiso de edición: ofrece crear la cuenta que no exista. */
  puedeCrear?: boolean;
  nombreInicial?: string | null;
  /** Abre el alta de una cuenta con ese código (la página decide cómo). */
  onCrear?: (codigo: string) => void;
  soloAuxiliares?: boolean;
  className?: string;
}) {
  const [texto, setTexto] = useState(valor);
  const [nombre, setNombre] = useState<string | null | undefined>(nombreInicial ?? undefined);
  const [abierto, setAbierto] = useState(false);
  const [resultados, setResultados] = useState<CuentaConta[]>([]);
  const [activo, setActivo] = useState(0);
  const retrasado = useRetrasado(texto, 200);
  const caja = useRef<HTMLDivElement>(null);
  const refrescar = useRefrescarConta();
  const ultimo = useRef(valor);
  const navegado = useRef(false);

  useEffect(() => {
    if (valor !== ultimo.current) {
      ultimo.current = valor;
      setTexto(valor);
      setNombre(nombreInicial ?? undefined);
    }
  }, [valor, nombreInicial]);

  useEffect(() => {
    if (!abierto || !retrasado.trim()) { setResultados([]); return; }
    let vigente = true;
    buscarCuentas(retrasado, soloAuxiliares).then((r) => { if (vigente) { setResultados(r); setActivo(0); } }).catch(() => vigente && setResultados([]));
    return () => { vigente = false; };
  }, [retrasado, abierto, soloAuxiliares]);

  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => { if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false); };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [abierto]);

  const fijar = (codigo: string, cuenta: CuentaConta | null) => {
    ultimo.current = codigo;
    setTexto(codigo);
    setNombre(cuenta ? cuenta.descripcion : codigo ? null : undefined);
    setAbierto(false);
    onCambio(codigo, cuenta);
  };

  /** Al salir de la caja: completa el código y comprueba que la cuenta existe. */
  async function resolver() {
    const t = texto.trim();
    if (!t) return fijar("", null);
    if (!/^[\d.]+$/.test(t)) {
      // Texto (un nombre): vale si solo hay una cuenta que coincida.
      const r = resultados.length ? resultados : await buscarCuentas(t, soloAuxiliares).catch(() => []);
      return r.length === 1 ? fijar(r[0].codigo, r[0]) : fijar(t, null);
    }
    const codigo = soloAuxiliares ? cuentaCompleta(t, digitos) : t.replace(/\./g, "");
    try {
      const [existe] = await leerCuentas([codigo]);
      if (existe) return fijar(codigo, existe);
      // «572» → 57200000: la auxiliar principal de una cuenta del plan se crea sola, con su nombre.
      const grupo = t.replace(/\./g, "");
      if (puedeCrear && soloAuxiliares && grupo.length <= 4 && codigo === grupo.padEnd(digitos, "0")) {
        const creada = await asegurarAuxiliarDeGrupo(grupo, digitos);
        if (creada) { refrescar(); return fijar(codigo, creada); }
      }
      fijar(codigo, null);
    } catch (e) {
      toast.error((e as Error).message);
      fijar(codigo, null);
    }
  }

  return (
    <div ref={caja} className={cn("relative min-w-0", className)}
      onKeyDown={(e) => {
        const lista = abierto && resultados.length > 0;
        if (e.key === "Enter") {
          if (!texto.trim()) return;
          e.preventDefault();
          // Con un código tecleado, Intro hace lo mismo que salir de la caja (lo completa); la lista manda si se ha
          // bajado por ella con las flechas o si lo escrito es un nombre.
          if (lista && resultados[activo] && (navegado.current || !/^[\d.]+$/.test(texto.trim()))) fijar(resultados[activo].codigo, resultados[activo]);
          else void resolver();
          return;
        }
        if (!lista) return;
        if (e.key === "Escape") { e.stopPropagation(); setAbierto(false); }
        else if (e.key === "ArrowDown") { e.preventDefault(); navegado.current = true; setActivo((a) => Math.min(a + 1, resultados.length - 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); navegado.current = true; setActivo((a) => Math.max(a - 1, 0)); }
      }}>
      <Input id={id} aria-label={etiqueta} placeholder={etiqueta} disabled={disabled} autoComplete="off" value={texto}
        onChange={(e) => { setTexto(e.target.value); setAbierto(true); setNombre(undefined); navegado.current = false; }}
        onBlur={() => { if (texto.trim() !== ultimo.current || nombre === undefined) void resolver(); }} />
      {nombre !== undefined && texto && (
        nombre === null ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-destructive">
            No existe esa cuenta.
            {puedeCrear && onCrear && /^\d+$/.test(texto) && (
              <Button type="button" size="sm" variant="link" className="h-auto p-0 text-xs pointer-coarse:h-auto" onMouseDown={(e) => e.preventDefault()} onClick={() => onCrear(texto)}><Plus className="!h-3 !w-3" />Crearla</Button>
            )}
          </p>
        ) : <p className="mt-0.5 truncate text-xs text-muted-foreground" title={nombre}>{nombre}</p>
      )}
      {abierto && resultados.length > 0 && (
        <div className="absolute left-0 top-full z-40 mt-1 max-h-64 w-max min-w-full max-w-[min(90vw,26rem)] overflow-y-auto rounded-md border bg-popover p-1 text-sm shadow-md" role="listbox" aria-label={etiqueta}>
          {resultados.map((r, i) => (
            <button key={r.codigo} type="button" role="option" aria-selected={i === activo} onMouseEnter={() => setActivo(i)}
              // mousedown y no click: el blur de la caja llega antes que el click y cerraría la lista.
              onMouseDown={(e) => { e.preventDefault(); fijar(r.codigo, r); }}
              className={cn("flex w-full items-baseline gap-2 rounded px-2 py-1.5 text-left", i === activo && "bg-accent text-accent-foreground")}>
              <span className="shrink-0 tabular-nums">{r.codigo}</span>
              <span className="min-w-0 truncate text-muted-foreground">{r.descripcion}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Número de un input que puede estar vacío o llevar coma: 0 si no es un número. */
export const aNumero = (v: string): number => {
  let t = v.trim().replace(/\s/g, "");
  // «1.234,56» es 1234,56; sin coma, el punto es el decimal.
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

/** Número para un input: con coma decimal y vacío si es 0. */
export const aTexto = (n: number | null | undefined): string => (n ? String(n).replace(".", ",") : "");
