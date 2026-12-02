import { useState } from "react";
import { Ban, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  normalizarPatron,
  useAnadirRemitenteExcluido,
  useQuitarRemitenteExcluido,
  useRemitentesExcluidos,
} from "@/hooks/useCorreoFacturas";

/**
 * Facturas › Correo y Drive › Remitentes que no se leen: los correos de estas direcciones o dominios (Google,
 * ChatGPT…) se saltan aunque digan «factura». Un dominio cubre también sus subdominios.
 */
export function RemitentesExcluidos() {
  const lista = useRemitentesExcluidos();
  const anadir = useAnadirRemitenteExcluido();
  const quitar = useQuitarRemitenteExcluido();
  const [texto, setTexto] = useState("");

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    const patron = normalizarPatron(texto);
    if (!patron) return void toast.error("Escribe una dirección (avisos@empresa.com) o un dominio (empresa.com)");
    try {
      await anadir.mutateAsync(patron);
      setTexto("");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="flex items-center gap-2">
        <Ban className="h-5 w-5 text-muted-foreground" aria-hidden />
        <h2 className="text-base font-semibold">Remitentes que no se leen</h2>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        Los correos de estas direcciones o dominios se saltan aunque digan «factura». Un dominio incluye sus subdominios.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {lista.isLoading ? (
          <span className="text-sm text-muted-foreground">Cargando…</span>
        ) : (lista.data ?? []).length ? (
          (lista.data ?? []).map((r) => (
            <Badge key={r.id} variant="secondary" className="gap-1 pr-1">
              {r.patron}
              <button type="button" aria-label={`Quitar ${r.patron}`} className="rounded p-0.5 hover:bg-muted"
                onClick={() => quitar.mutate(r.id, { onError: (err) => toast.error((err as Error).message) })}>
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))
        ) : (
          <span className="text-sm text-muted-foreground">Ninguno: se leen todos.</span>
        )}
      </div>
      <form onSubmit={enviar} className="mt-3 flex gap-2">
        <Input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="empresa.com o avisos@empresa.com"
          aria-label="Remitente que no se lee" className="max-w-xs" />
        <Button type="submit" variant="outline" disabled={anadir.isPending || !texto.trim()}>
          {anadir.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Añadir
        </Button>
      </form>
    </section>
  );
}
