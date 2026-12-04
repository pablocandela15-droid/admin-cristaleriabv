import { Eye, EyeOff } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useContenidoWeb, useGuardarContenido } from "@/hooks/useWebContenido";
import { TEXTO_SECCION, leerSecciones, type SeccionWeb } from "@/lib/web/secciones";

/**
 * Interruptor para enseñar u ocultar una sección de la web (bloque 'secciones' de web_contenido). Lo cambia quien
 * tiene «Editar» en Web · Contenido; el resto lo ve, apagado para tocar. La web lo aplica en un minuto, más o menos.
 */
export function InterruptorSeccionWeb({ seccion, puedeEditar }: { seccion: SeccionWeb; puedeEditar: boolean }) {
  const { data: contenido, isLoading } = useContenidoWeb();
  const guardar = useGuardarContenido();
  const secciones = leerSecciones(contenido?.secciones);
  const encendida = secciones[seccion];
  const texto = TEXTO_SECCION[seccion];
  const id = `seccion-web-${seccion}`;

  const cambiar = (on: boolean) =>
    guardar.mutate({ clave: "secciones", valor: { ...secciones, [seccion]: on }, aviso: texto.aviso(on) });

  return (
    <div
      className="flex items-start justify-between gap-4 rounded-lg border bg-card p-4"
      data-testid={`interruptor-seccion-${seccion}`}
    >
      <div className="flex min-w-0 gap-3">
        {encendida ? (
          <Eye className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        ) : (
          <EyeOff className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        )}
        <div className="min-w-0 space-y-0.5">
          <label htmlFor={id} className="text-sm font-medium">
            {texto.titulo}
          </label>
          <p className="text-xs text-muted-foreground">
            {encendida ? texto.encendida : texto.apagada}
            {!puedeEditar && " Para cambiarlo hace falta «Editar» en Web · Contenido."}
          </p>
        </div>
      </div>
      <Switch
        id={id}
        checked={encendida}
        onCheckedChange={cambiar}
        disabled={!puedeEditar || isLoading || guardar.isPending}
        aria-label={texto.titulo}
      />
    </div>
  );
}
