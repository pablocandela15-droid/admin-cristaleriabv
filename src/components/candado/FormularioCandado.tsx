import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, LockOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { desbloquearCandado, mensajeResultado } from "@/lib/candadoVentas";

/**
 * Pide la contraseña extra de «Ventas». La comprueba la base de datos; aquí no se guarda en ningún sitio.
 * Lo usan el diálogo del menú lateral y la página cerrada de FactuGlass o ContaGlass.
 */
export function FormularioCandado({ id = "candado-clave", onAbierto, autoFoco = true }: { id?: string; onAbierto?: () => void; autoFoco?: boolean }) {
  const [clave, setClave] = useState("");
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const caja = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFoco) caja.current?.focus();
  }, [autoFoco]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!clave || enviando) return;
    setEnviando(true);
    setError("");
    try {
      const r = await desbloquearCandado(clave);
      setClave("");
      if (r.ok) onAbierto?.();
      else {
        setError(mensajeResultado(r));
        caja.current?.focus();
      }
    } catch (fallo) {
      setError(fallo instanceof Error ? fallo.message : "No se ha podido comprobar la contraseña.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="space-y-3" data-testid="formulario-candado">
      <div className="space-y-1">
        <Label htmlFor={id}>Contraseña de Ventas</Label>
        <Input ref={caja} id={id} type="password" autoComplete="off" value={clave} maxLength={1000} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => setClave(e.target.value)} />
        {error && <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <Button type="submit" className="w-full sm:w-auto" disabled={!clave || enviando}>
        {enviando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <LockOpen className="h-4 w-4" aria-hidden="true" />}
        Abrir Ventas
      </Button>
    </form>
  );
}
