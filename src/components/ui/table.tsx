import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Alto máximo del contenedor de una tabla: lo que queda de pantalla bajo la cabecera del panel (la barra de arriba en
 * el móvil). Con él, una tabla larga hace scroll por dentro y su fila de títulos se queda fija arriba, como en ContaSOL.
 * Las tablas cortas no lo notan.
 */
export const ALTO_TABLA_CON_CABECERA_FIJA =
  "max-h-[calc(100dvh-5.5rem-env(safe-area-inset-top))] lg:max-h-[calc(100dvh-2rem)]";

/**
 * Fila de títulos fija: se pega arriba del contenedor de la tabla al hacer scroll. Fondo opaco para que las filas no se
 * transparenten por debajo y la raya de abajo con sombra, porque con `border-collapse` el borde no viaja con la fila.
 */
export const CABECERA_FIJA =
  "sticky top-0 z-10 bg-muted [&_th]:shadow-[inset_0_-1px_0_hsl(var(--border))] [&_tr]:hover:bg-transparent";

type TableProps = React.HTMLAttributes<HTMLTableElement> & {
  /** Clases extra del contenedor con scroll (por ejemplo, otro alto máximo dentro de un diálogo). */
  contenedorClassName?: string;
};

const Table = React.forwardRef<HTMLTableElement, TableProps>(
  ({ className, contenedorClassName, ...props }, ref) => (
    // Contenedor con scroll propio (horizontal y vertical): una tabla ancha nunca ensancha la página y una larga
    // no pasa del alto de la pantalla, así la fila de títulos (`TableHeader`) se queda fija al bajar.
    // `overscroll-x-contain` evita que el gesto arrastre la página entera en la tablet.
    <div className={cn("relative w-full overflow-auto overscroll-x-contain", ALTO_TABLA_CON_CABECERA_FIJA, contenedorClassName)}>
      <table ref={ref} className={cn("w-full caption-bottom text-sm", className)} {...props} />
    </div>
  ),
);
Table.displayName = "Table";

const TableHeader = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => <thead ref={ref} className={cn("[&_tr]:border-b", CABECERA_FIJA, className)} {...props} />,
);
TableHeader.displayName = "TableHeader";

const TableBody = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <tbody ref={ref} className={cn("[&_tr:last-child]:border-0", className)} {...props} />
  ),
);
TableBody.displayName = "TableBody";

const TableFooter = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <tfoot ref={ref} className={cn("border-t bg-muted/50 font-medium [&>tr]:last:border-b-0", className)} {...props} />
  ),
);
TableFooter.displayName = "TableFooter";

const TableRow = React.forwardRef<HTMLTableRowElement, React.HTMLAttributes<HTMLTableRowElement>>(
  ({ className, ...props }, ref) => (
    <tr
      ref={ref}
      className={cn("border-b transition-colors data-[state=selected]:bg-muted hover:bg-muted/50", className)}
      {...props}
    />
  ),
);
TableRow.displayName = "TableRow";

const TableHead = React.forwardRef<HTMLTableCellElement, React.ThHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => (
    <th
      ref={ref}
      className={cn(
        "h-12 px-4 text-left align-middle pointer-coarse:h-14 font-medium text-muted-foreground [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  ),
);
TableHead.displayName = "TableHead";

const TableCell = React.forwardRef<HTMLTableCellElement, React.TdHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => (
    <td ref={ref} className={cn("p-4 align-middle [&:has([role=checkbox])]:pr-0", className)} {...props} />
  ),
);
TableCell.displayName = "TableCell";

const TableCaption = React.forwardRef<HTMLTableCaptionElement, React.HTMLAttributes<HTMLTableCaptionElement>>(
  ({ className, ...props }, ref) => (
    <caption ref={ref} className={cn("mt-4 text-sm text-muted-foreground", className)} {...props} />
  ),
);
TableCaption.displayName = "TableCaption";

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption };
