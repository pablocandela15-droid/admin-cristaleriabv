import { AlertCircle, File, FileSpreadsheet, FileText, FileType2, Image as IconoImagen, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { resumenAdjunto, type AdjuntoChat, type AdjuntoPendiente, type TipoAdjunto } from "@/lib/proyectos/archivosChat";

const ICONOS: Record<TipoAdjunto, { icono: typeof File; clase: string }> = {
  pdf: { icono: FileText, clase: "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300" },
  excel: { icono: FileSpreadsheet, clase: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" },
  word: { icono: FileType2, clase: "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300" },
  imagen: { icono: IconoImagen, clase: "bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300" },
  texto: { icono: File, clase: "bg-secondary text-secondary-foreground" },
};

/**
 * Ficha de un archivo: icono según el tipo, nombre y, debajo, qué es («PDF · 3 páginas»), por dónde va la lectura
 * o por qué no se ha podido leer. `alQuitar` pone el aspa (en la caja de escribir); `enBurbuja`, los colores para
 * ir dentro de la burbuja azul del usuario.
 */
export function FichaAdjunto({ nombre, tipo, detalle, estado = "listo", avisos, alQuitar, enBurbuja }: {
  nombre: string;
  tipo: TipoAdjunto | null;
  detalle: string;
  estado?: AdjuntoPendiente["estado"];
  avisos?: string[];
  alQuitar?: () => void;
  enBurbuja?: boolean;
}) {
  const { icono: Icono, clase } = ICONOS[tipo ?? "texto"];
  const error = estado === "error";
  return (
    <div
      className={cn(
        "flex min-w-0 max-w-full items-center gap-2.5 rounded-xl border py-1.5 pl-1.5 text-left",
        alQuitar ? "pr-1" : "pr-3",
        enBurbuja ? "border-white/15 bg-white/10 dark:border-marca-marino/15 dark:bg-marca-marino/10" : error ? "border-red-200 bg-red-50/70 dark:border-red-900 dark:bg-red-950/30" : "bg-card",
      )}
      title={avisos?.join(" ") || undefined}
    >
      <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", error ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300" : enBurbuja ? "bg-white/15 text-current" : clase)} aria-hidden="true">
        {estado === "leyendo" ? <Loader2 className="h-4 w-4 animate-spin" /> : error ? <AlertCircle className="h-4 w-4" /> : <Icono className="h-4 w-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium leading-tight">{nombre}</span>
        <span className={cn("block text-[11.5px] leading-snug", error ? "text-red-700 dark:text-red-300" : enBurbuja ? "opacity-75" : "text-muted-foreground", error ? "" : "truncate")} role={error ? "alert" : undefined}>
          {detalle}
        </span>
      </span>
      {alQuitar && (
        <button
          type="button"
          onClick={alQuitar}
          aria-label={`Quitar «${nombre}»`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10 pointer-coarse:w-10"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** Archivos de un mensaje ya enviado (dentro de la burbuja del usuario). */
export function AdjuntosDeMensaje({ adjuntos }: { adjuntos: AdjuntoChat[] }) {
  return (
    <ul className="flex flex-col gap-1.5" aria-label="Archivos adjuntos">
      {adjuntos.map((a) => (
        <li key={a.id ?? a.nombre} className="min-w-0">
          <FichaAdjunto nombre={a.nombre} tipo={a.tipo} detalle={[resumenAdjunto(a), a.avisos?.length ? "leído en parte" : ""].filter(Boolean).join(" · ")} avisos={a.avisos} enBurbuja />
        </li>
      ))}
    </ul>
  );
}
