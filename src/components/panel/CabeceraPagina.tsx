import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Cabecera de página. 06/12/2026: el dueño pidió quitar los títulos de todas las secciones para ganar alto (el menú
 * lateral ya marca dónde estás). El título se queda solo para lectores de pantalla (`h1` oculto) y, si hay
 * `acciones` (botones que antes iban a la derecha del título), se ven en una fila compacta alineada a la derecha.
 * Mejor aún: si la sección tiene pestañas, pon esos botones en `acciones` de `PestanasPagina` y no aquí.
 *
 *   <CabeceraPagina titulo="Usuarios" acciones={<BotonAyuda seccion="usuarios" />} />
 */
interface CabeceraPaginaProps {
  titulo: string;
  acciones?: ReactNode;
  className?: string;
}

export function CabeceraPagina({ titulo, acciones, className }: CabeceraPaginaProps) {
  if (!acciones) return <h1 className="sr-only">{titulo}</h1>;
  return (
    <header data-testid="cabecera-pagina" className={cn("flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-2", className)}>
      <h1 className="sr-only">{titulo}</h1>
      {acciones}
    </header>
  );
}
