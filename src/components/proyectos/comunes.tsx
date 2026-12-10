import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Select nativo con el estilo del panel (como en Visitas técnicas). */
export function Selector({ id, value, onChange, children, className, disabled }: {
  id?: string; value: string; onChange: (v: string) => void; children: ReactNode; className?: string; disabled?: boolean;
}) {
  return (
    <select id={id} disabled={disabled} className={cn("h-10 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-60 pointer-coarse:h-11", className)}
      value={value} onChange={(e) => onChange(e.target.value)}>
      {children}
    </select>
  );
}

/** Etiqueta + control en columna. */
export function Campo({ id, etiqueta, children, className, ayuda }: { id?: string; etiqueta: ReactNode; children: ReactNode; className?: string; ayuda?: ReactNode }) {
  return (
    <div className={cn("space-y-1", className)}>
      <Label htmlFor={id}>{etiqueta}</Label>
      {children}
      {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
    </div>
  );
}

/** Número de un input (vacío → 0). */
export const leerNumero = (v: string): number => {
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

/** Tono para un margen o multiplicador frente a su mínimo. */
export const tono = (bien: boolean | null): string =>
  bien == null ? "text-muted-foreground" : bien ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400";
