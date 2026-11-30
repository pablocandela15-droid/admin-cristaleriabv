import { useState } from "react";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fechaCorta, llamarVisitasPanel } from "@/hooks/useVisitas";

export interface Hueco {
  fecha: string;
  hora: string;
}

/**
 * Busca las horas libres (visitas-panel › huecos: franjas, duración, viaje y Google Calendar) para una dirección y un
 * tipo, y deja elegir una. `fecha`: solo ese día (para cambiar una visita de hora). `excluir`: la visita que se mueve.
 */
export function SelectorHueco({
  direccion, poblacion, tipo, fecha, excluir, valor, onElegir,
}: {
  direccion: string; poblacion: string; tipo: string; fecha?: string; excluir?: string; valor: Hueco | null; onElegir: (h: Hueco) => void;
}) {
  const [dias, setDias] = useState<Array<{ fecha: string; horas: string[] }> | null>(null);
  const [mapa, setMapa] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  async function buscar() {
    if (direccion.trim().length < 3 || poblacion.trim().length < 2 || !tipo) {
      toast.error("Escribe la dirección, la población y el tipo de visita.");
      return;
    }
    setCargando(true);
    try {
      const r = await llamarVisitasPanel<{ dias: Array<{ fecha: string; horas: string[] }>; direccion_mapa: string }>({
        accion: "huecos", direccion, poblacion, tipo, fecha, excluir,
      });
      setDias(r.dias);
      setMapa(r.direccion_mapa);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCargando(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" onClick={buscar} disabled={cargando}>
        {cargando ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Search className="mr-1 h-4 w-4" />}
        Buscar horas libres
      </Button>
      {mapa && <p className="text-xs text-muted-foreground">Dirección encontrada: {mapa}</p>}
      {dias && dias.length === 0 && <p className="text-sm text-muted-foreground">No hay horas libres{fecha ? " ese día" : " en las próximas semanas"}.</p>}
      {dias && dias.length > 0 && (
        <div className="max-h-60 space-y-2 overflow-y-auto rounded-md border p-2">
          {dias.map((d) => (
            <div key={d.fecha}>
              <p className="text-xs font-semibold capitalize">{fechaCorta(d.fecha)}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                {d.horas.map((h) => {
                  const elegido = valor?.fecha === d.fecha && valor.hora === h;
                  return (
                    <Button key={h} type="button" size="sm" variant={elegido ? "default" : "outline"} className="h-8 px-2 font-mono" onClick={() => onElegir({ fecha: d.fecha, hora: h })}>
                      {h}
                    </Button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
