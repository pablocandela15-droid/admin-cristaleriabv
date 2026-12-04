import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Cabecera de página (04/12/2026, el dueño eligió «la misma cabecera en todas»): icono en su recuadro, título y una
 * frase, igual en todas las secciones del panel. En el Admin Panel el icono va en el color principal (marino); en el
 * Super Admin, en rojo, como ya tenían Control del Panel, Usuarios o Servicios. `acciones` (botones, ayuda) va a la
 * derecha y baja debajo si no cabe.
 *
 *   <CabeceraPagina icono={<Users />} titulo="Usuarios" descripcion="Quién entra al panel y qué puede ver." acciones={<BotonAyuda seccion="usuarios" />} />
 */
interface CabeceraPaginaProps {
  icono: ReactNode;
  titulo: ReactNode;
  descripcion?: ReactNode;
  acciones?: ReactNode;
  /** «admin» (marino, por defecto) o «superadmin» (rojo). */
  tono?: "admin" | "superadmin";
  className?: string;
}

const TONO = {
  admin: "bg-primary/10 text-primary dark:bg-primary/20",
  superadmin: "bg-destructive/10 text-destructive",
} as const;

export function CabeceraPagina({ icono, titulo, descripcion, acciones, tono = "admin", className }: CabeceraPaginaProps) {
  return (
    <header data-testid="cabecera-pagina" className={cn("flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-3", className)}>
      <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
        <span
          aria-hidden="true"
          className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl sm:size-11 [&>svg]:h-5 [&>svg]:w-5 sm:[&>svg]:h-6 sm:[&>svg]:w-6", TONO[tono])}
        >
          {icono}
        </span>
        <div className="min-w-0">
          <h1 className="text-xl font-bold leading-tight text-foreground sm:text-2xl">{titulo}</h1>
          {descripcion && <p className="text-sm text-muted-foreground">{descripcion}</p>}
        </div>
      </div>
      {acciones && <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-2">{acciones}</div>}
    </header>
  );
}
