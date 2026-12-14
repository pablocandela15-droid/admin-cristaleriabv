import { useState } from "react";
import { Lock } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Logotipo } from "@/components/marca/Logotipo";
import { cn } from "@/lib/utils";
import { precargarSeccion } from "@/lib/precargaSecciones";
import type { IconoModulo } from "@/lib/modulosPanel";
import { bloquearCandado, useCandadoVentas } from "@/lib/candadoVentas";
import { DialogoCandado } from "./DialogoCandado";

export interface EntradaMenuVentas {
  title: string;
  url: string;
  icon: IconoModulo;
  desactivado: boolean;
}

/**
 * «Ventas» escondido detrás de la cúpula de la cabecera del menú lateral (dueño, 14/12/2026). Antes (10/12/2026) era
 * un desplegable más del menú. Ahora FactuGlass y ContaGlass no salen en el menú: al pulsar el logotipo, si hay
 * contraseña extra y no se ha escrito en esta sesión, la pide; con ella (o si ya estaba abierto, o no hay contraseña)
 * sale otra ventana para elegir FactuGlass o ContaGlass, con «Cerrar Ventas» debajo cuando hay contraseña.
 * Sin ningún módulo de Ventas a su alcance, el logotipo es solo decorativo.
 * El cierre automático (`useCierreAutomaticoVentas`) lo monta el menú lateral, no este botón: con el menú plegado
 * la cúpula no se pinta y el cierre tiene que seguir vigilando.
 */
export function LogoVentas({ items, className }: { items: EntradaMenuVentas[]; className?: string }) {
  const candado = useCandadoVentas();
  const [pidiendo, setPidiendo] = useState(false);
  const [eligiendo, setEligiendo] = useState(false);
  const cerrado = !candado.cargando && candado.hayClave && !candado.abierto;
  const conCandado = candado.hayClave && candado.abierto;

  if (items.length === 0) return <Logotipo variante="simbolo" decorativo className={className} />;

  const pulsar = () => {
    if (candado.cargando) return;
    if (cerrado) setPidiendo(true);
    else setEligiendo(true);
  };
  const cerrar = () => {
    setEligiendo(false);
    void bloquearCandado("manual");
  };

  return (
    <>
      {/* Sin aspecto de botón (escondido a propósito), pero se puede pulsar y llegar con el teclado. */}
      <button
        type="button"
        aria-label="Ventas"
        data-testid="logo-ventas"
        data-estado={cerrado ? "cerrado" : "abierto"}
        onClick={pulsar}
        className="shrink-0 cursor-default rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
      >
        <Logotipo variante="simbolo" decorativo className={className} />
      </button>
      <DialogoCandado
        abierto={pidiendo}
        onCambio={setPidiendo}
        onAbierto={() => {
          setPidiendo(false);
          setEligiendo(true);
        }}
      />
      <Dialog open={eligiendo} onOpenChange={setEligiendo}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Ventas</DialogTitle>
            <DialogDescription>¿A cuál quieres entrar?</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 sm:grid-cols-2">
            {items.map((item) => (
              <Button
                key={item.url}
                asChild
                variant="outline"
                className={cn("h-auto min-h-14 justify-start gap-3 py-3 text-base", item.desactivado && "text-muted-foreground")}
              >
                <Link
                  to={item.url}
                  aria-label={item.desactivado ? `${item.title} (desactivado para el equipo)` : item.title}
                  onMouseEnter={() => precargarSeccion(item.url)}
                  onFocus={() => precargarSeccion(item.url)}
                  onClick={() => setEligiendo(false)}
                >
                  <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.title}</span>
                </Link>
              </Button>
            ))}
          </div>
          {conCandado && (
            <Button type="button" variant="ghost" className="w-full gap-2" onClick={cerrar}>
              <Lock className="h-4 w-4" aria-hidden="true" />
              Cerrar Ventas
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
