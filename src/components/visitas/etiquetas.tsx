import { Badge } from "@/components/ui/badge";
import type { EstadoVisita, Visita } from "@/hooks/useVisitas";

const ESTADOS: Record<EstadoVisita, [string, string]> = {
  reservada: ["Reservada", "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-100"],
  hecha: ["Hecha", "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100"],
  cancelada: ["Cancelada", "bg-muted text-muted-foreground"],
  no_presentado: ["No estaba", "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100"],
};

export function EtiquetaEstado({ estado }: { estado: EstadoVisita }) {
  const [texto, clase] = ESTADOS[estado];
  return <Badge variant="outline" className={`border-0 ${clase}`}>{texto}</Badge>;
}

const GOOGLE: Record<Visita["google_estado"], [string, string, string]> = {
  ok: ["En Google Calendar", "G ✓", "text-emerald-700 dark:text-emerald-300"],
  pendiente: ["Pendiente de pasar a Google Calendar", "G …", "text-muted-foreground"],
  error: ["Error con Google Calendar", "G !", "text-destructive"],
  sin_conexion: ["Google Calendar sin conectar", "G –", "text-muted-foreground"],
};

export function EtiquetaGoogle({ estado, compacta }: { estado: Visita["google_estado"]; compacta?: boolean }) {
  // Sin Google Calendar conectado (o aún por pasar) no se enseña nada: la agenda del panel ya es el calendario.
  if (estado === "pendiente" || estado === "sin_conexion") return null;
  const [texto, corto, clase] = GOOGLE[estado];
  return (
    <span className={`text-xs font-medium ${clase}`} title={texto}>
      {compacta ? corto : texto}
      {compacta && <span className="sr-only">{texto}</span>}
    </span>
  );
}
