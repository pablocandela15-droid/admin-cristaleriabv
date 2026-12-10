import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormularioCandado } from "./FormularioCandado";

/** Diálogo que sale al pulsar «Ventas» en el menú lateral con el candado cerrado. */
export function DialogoCandado({ abierto, onCambio, onAbierto }: { abierto: boolean; onCambio: (abierto: boolean) => void; onAbierto: () => void }) {
  return (
    <Dialog open={abierto} onOpenChange={onCambio}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Ventas</DialogTitle>
          <DialogDescription>FactuGlass y ContaGlass piden una contraseña extra. Se cierran solos al rato de no usarse.</DialogDescription>
        </DialogHeader>
        <FormularioCandado id="candado-clave-menu" onAbierto={onAbierto} />
      </DialogContent>
    </Dialog>
  );
}
