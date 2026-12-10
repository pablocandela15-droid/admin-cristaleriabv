import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { confirmar } from "@/components/ui/confirmar";
import { Campo, Selector } from "@/components/proyectos/comunes";
import {
  ETIQUETA_EVENTO, ajustarCandado, detalleAcceso, leerAccesosVentas, mensajeResultado, ponerClaveCandado, useCandadoVentas, type AccesoVentas,
} from "@/lib/candadoVentas";

const MINUTOS = [5, 10, 15, 30, 60];
const POR_PAGINA = 50;
const fechaHora = new Intl.DateTimeFormat("es-ES", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const mensaje = (e: unknown) => (e instanceof Error ? e.message : "No se ha podido guardar.");

/**
 * Seguridad de «Ventas» (FactuGlass y ContaGlass), solo para el super admin: la contraseña extra del desplegable del
 * menú, los minutos del cierre automático y el registro de accesos. Sale en los Ajustes de los dos módulos (es la misma).
 */
export function SeguridadVentas() {
  const candado = useCandadoVentas();
  if (candado.cargando || !candado.puedeConfigurar) return null;
  return (
    <section className="space-y-4 rounded-md border p-3 sm:p-4" data-testid="seguridad-ventas">
      <div>
        <h3 className="flex items-center gap-2 font-medium"><ShieldCheck className="h-4 w-4" aria-hidden="true" />Seguridad de Ventas</h3>
        <p className="text-sm text-muted-foreground">
          Una contraseña extra para FactuGlass y ContaGlass, la misma para los dos. Se pide al pulsar «Ventas» en el menú, en cada inicio de sesión y en cada dispositivo,
          y se vuelve a pedir tras el cierre automático. Solo tú (super admin) ves este apartado.
        </p>
      </div>
      <ClaveVentas hayClave={candado.hayClave} />
      {candado.hayClave && <CierreAutomatico minutos={candado.minutos} />}
      <RegistroAccesos />
    </section>
  );
}

function ClaveVentas({ hayClave }: { hayClave: boolean }) {
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [repetida, setRepetida] = useState("");
  const [guardando, setGuardando] = useState(false);
  const limpiar = () => {
    setActual("");
    setNueva("");
    setRepetida("");
  };

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (nueva.length < 8) return toast.error("La contraseña necesita al menos 8 caracteres.");
    if (nueva !== repetida) return toast.error("Las dos contraseñas nuevas no coinciden.");
    if (hayClave && !actual) return toast.error("Escribe la contraseña actual.");
    setGuardando(true);
    try {
      const r = await ponerClaveCandado(nueva, hayClave ? actual : null);
      if (!r.ok) return toast.error(mensajeResultado(r));
      limpiar();
      toast.success(hayClave ? "Contraseña cambiada. Las demás sesiones tendrán que escribir la nueva." : "Contraseña puesta. Desde ahora «Ventas» la pide.");
    } catch (fallo) {
      toast.error(mensaje(fallo));
    } finally {
      setGuardando(false);
    }
  }

  async function quitar() {
    if (!actual) return toast.error("Escribe la contraseña actual para quitarla.");
    if (!(await confirmar({ titulo: "Quitar la contraseña de Ventas", descripcion: "FactuGlass y ContaGlass volverán a abrirse solo con el permiso de cada usuario.", accion: "Quitar" }))) return;
    setGuardando(true);
    try {
      const r = await ponerClaveCandado("", actual);
      if (!r.ok) return toast.error(mensajeResultado(r));
      limpiar();
      toast.success("Contraseña quitada.");
    } catch (fallo) {
      toast.error(mensaje(fallo));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={guardar} className="space-y-3">
      <h4 className="flex items-center gap-2 text-sm font-medium"><KeyRound className="h-4 w-4" aria-hidden="true" />{hayClave ? "Cambiar la contraseña" : "Poner la contraseña"}</h4>
      {!hayClave && <p className="text-sm text-muted-foreground">Ahora mismo no hay contraseña: «Ventas» se abre solo con el permiso de cada usuario.</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {hayClave && (
          <Campo id="sv-actual" etiqueta="Contraseña actual">
            <Input id="sv-actual" type="password" autoComplete="off" maxLength={72} value={actual} onChange={(e) => setActual(e.target.value)} />
          </Campo>
        )}
        <Campo id="sv-nueva" etiqueta="Contraseña nueva" ayuda="Al menos 8 caracteres.">
          <Input id="sv-nueva" type="password" autoComplete="new-password" maxLength={72} value={nueva} onChange={(e) => setNueva(e.target.value)} />
        </Campo>
        <Campo id="sv-repetida" etiqueta="Repetir la nueva">
          <Input id="sv-repetida" type="password" autoComplete="new-password" maxLength={72} value={repetida} onChange={(e) => setRepetida(e.target.value)} />
        </Campo>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={guardando || !nueva || !repetida}>{hayClave ? "Cambiar la contraseña" : "Poner la contraseña"}</Button>
        {hayClave && <Button type="button" variant="outline" disabled={guardando} onClick={quitar}>Quitar la contraseña</Button>}
      </div>
      <p className="text-xs text-muted-foreground">
        No se guarda la contraseña, solo su huella cifrada: nadie puede leerla, tampoco desde la base de datos. Si se olvida, hay que borrarla desde la base de datos y poner otra.
      </p>
    </form>
  );
}

function CierreAutomatico({ minutos }: { minutos: number }) {
  const [guardando, setGuardando] = useState(false);
  const opciones = MINUTOS.includes(minutos) ? MINUTOS : [...MINUTOS, minutos].sort((a, b) => a - b);
  async function cambiar(v: string) {
    setGuardando(true);
    try {
      await ajustarCandado(Number(v));
      toast.success(`«Ventas» se cerrará solo a los ${v} minutos sin actividad.`);
    } catch (fallo) {
      toast.error(mensaje(fallo));
    } finally {
      setGuardando(false);
    }
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Campo id="sv-minutos" etiqueta="Cierre automático" ayuda="Tiempo sin usar el panel tras el que «Ventas» se cierra y vuelve a pedir la contraseña. Como mucho dura 12 horas seguidas.">
        <Selector id="sv-minutos" disabled={guardando} value={String(minutos)} onChange={cambiar}>
          {opciones.map((m) => <option key={m} value={m}>{m} minutos</option>)}
        </Selector>
      </Campo>
    </div>
  );
}

function RegistroAccesos() {
  const [filas, setFilas] = useState<AccesoVentas[] | null>(null);
  const [hayMas, setHayMas] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");

  const cargar = useCallback(async (antes: number | null) => {
    setCargando(true);
    setError("");
    try {
      const nuevas = await leerAccesosVentas(POR_PAGINA, antes);
      setFilas((previas) => (antes == null ? nuevas : [...(previas ?? []), ...nuevas]));
      setHayMas(nuevas.length === POR_PAGINA);
    } catch (fallo) {
      setError(mensaje(fallo));
    } finally {
      setCargando(false);
    }
  }, []);
  useEffect(() => {
    void cargar(null);
  }, [cargar]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-medium">Registro de accesos</h4>
        <Button type="button" variant="outline" size="sm" className="ml-auto" disabled={cargando} onClick={() => void cargar(null)}><RefreshCw aria-hidden="true" />Actualizar</Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Quién abre y cierra «Ventas», los intentos con contraseña incorrecta, los cierres automáticos, lo que se exporta (PDF y CSV) y los cambios de este apartado.
        Los cambios en los datos (facturas, asientos, clientes…) están en Super Admin › Auditoría.
      </p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {filas && filas.length === 0 && !error && <p className="text-sm text-muted-foreground">Todavía no hay nada apuntado.</p>}
      {filas && filas.length > 0 && (
        <div className="max-h-96 overflow-auto rounded-md border">
          <table className="w-full min-w-[36rem] text-sm">
            <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-medium">Cuándo</th>
                <th className="px-2 py-1.5 font-medium">Quién</th>
                <th className="px-2 py-1.5 font-medium">Qué</th>
                <th className="px-2 py-1.5 font-medium">Detalle</th>
                <th className="px-2 py-1.5 font-medium">IP</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((a) => (
                <tr key={a.id} className="border-t align-top">
                  <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{fechaHora.format(new Date(a.en))}</td>
                  <td className="px-2 py-1.5 break-all">{a.email ?? "—"}</td>
                  <td className={a.evento === "intento_fallido" || a.evento === "bloqueo_por_intentos" ? "px-2 py-1.5 font-medium text-destructive" : "px-2 py-1.5"}>{ETIQUETA_EVENTO[a.evento] ?? a.evento}</td>
                  <td className="px-2 py-1.5 break-words">{detalleAcceso(a)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-muted-foreground" title={a.user_agent ?? undefined}>{a.ip ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hayMas && filas && <Button type="button" variant="outline" size="sm" disabled={cargando} onClick={() => void cargar(filas[filas.length - 1].id)}>Ver más antiguos</Button>}
    </div>
  );
}
