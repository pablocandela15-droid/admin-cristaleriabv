import { useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * Ventana de confirmación del panel, en lugar de `window.confirm`.
 *
 *   if (!(await confirmar({ titulo: "Borrar proyecto", descripcion: "…", accion: "Borrar" }))) return;
 *
 * Devuelve `true` si se pulsa el botón de acción y `false` si se cancela (botón, Escape o fuera).
 * No necesita montar nada: la primera llamada crea su propio contenedor en `document.body`.
 * Si se piden varias a la vez, salen una detrás de otra.
 */
export interface OpcionesConfirmar {
  titulo: string;
  descripcion?: string;
  /** Texto del botón que confirma. Por defecto «Eliminar». */
  accion?: string;
  /** Texto del botón que cancela. Por defecto «Cancelar». */
  cancelar?: string;
  /** Botón de acción en rojo. Por defecto `true` (casi todas son de borrar). */
  destructiva?: boolean;
}

interface Pendiente extends OpcionesConfirmar { resolver: (valor: boolean) => void }

let cola: Pendiente[] = [];
const oyentes = new Set<() => void>();
const avisar = () => oyentes.forEach((o) => o());
const suscribir = (o: () => void) => { oyentes.add(o); return () => { oyentes.delete(o); }; };
const actual = () => cola[0] ?? null;

let raiz: Root | null = null;
let contenedor: HTMLElement | null = null;
const montar = () => {
  if (contenedor?.isConnected && raiz) return;
  contenedor = document.createElement("div");
  contenedor.setAttribute("data-confirmar", "");
  document.body.appendChild(contenedor);
  raiz = createRoot(contenedor);
  raiz.render(<VentanaConfirmar />);
};

export function confirmar(opciones: OpcionesConfirmar): Promise<boolean> {
  return new Promise<boolean>((resolver) => {
    cola = [...cola, { ...opciones, resolver }];
    montar();
    avisar();
  });
}

function cerrar(cual: Pendiente, valor: boolean) {
  // Al pulsar la acción, Radix también avisa del cierre: solo cuenta la primera respuesta de cada ventana.
  const [primera, ...resto] = cola;
  if (primera !== cual) return;
  cola = resto;
  avisar();
  primera.resolver(valor);
}

function VentanaConfirmar() {
  const c = useSyncExternalStore(suscribir, actual, actual);
  return (
    <AlertDialog open={!!c} onOpenChange={(abierta) => { if (!abierta && c) cerrar(c, false); }}>
      {c && (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{c.titulo}</AlertDialogTitle>
            {c.descripcion
              ? <AlertDialogDescription className="break-words">{c.descripcion}</AlertDialogDescription>
              : <AlertDialogDescription className="sr-only">{c.titulo}</AlertDialogDescription>}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{c.cancelar ?? "Cancelar"}</AlertDialogCancel>
            <AlertDialogAction
              className={c.destructiva === false ? undefined : "bg-destructive text-destructive-foreground hover:bg-destructive/90"}
              onClick={() => cerrar(c, true)}
            >
              {c.accion ?? "Eliminar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
