import { useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  NOMBRES_DIA, llamarVisitasPanel, useAccionVisitas, useConfigVisitas, useEstadoConexiones, useGuardarConfigVisitas,
  type ConfigVisitas, type Franja, type TipoVisita,
} from "@/hooks/useVisitas";
import { confirmar } from "@/components/ui/confirmar";

type Editable = Omit<ConfigVisitas, "actualizado_en">;

function Estado({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-sm">
      {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
      <span>{children}</span>
    </p>
  );
}

function Seccion({ titulo, children, ayuda }: { titulo: string; ayuda?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <div>
        <h2 className="font-semibold">{titulo}</h2>
        {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
      </div>
      {children}
    </section>
  );
}

function Numero({ id, label, valor, onCambio, min, max, sufijo, disabled }: {
  id: string; label: string; valor: number; onCambio: (n: number) => void; min: number; max: number; sufijo?: string; disabled?: boolean;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input id={id} type="number" className="w-24" min={min} max={max} value={valor} disabled={disabled} onChange={(e) => onCambio(Number(e.target.value))} />
        {sufijo && <span className="text-sm text-muted-foreground">{sufijo}</span>}
      </div>
    </div>
  );
}

/** Ajustes de las visitas técnicas: franjas, duraciones, antelación, optimizador, WhatsApp y Google Calendar. */
export function AjustesVisitas({ puedeEditar }: { puedeEditar: boolean }) {
  const { data: config } = useConfigVisitas();
  const { data: estado, error: errorEstado } = useEstadoConexiones();
  const guardar = useGuardarConfigVisitas();
  const accion = useAccionVisitas();
  const [f, setF] = useState<Editable | null>(null);
  const [nuevaFecha, setNuevaFecha] = useState("");
  const [conectando, setConectando] = useState(false);

  useEffect(() => {
    if (config && !f) {
      const { actualizado_en: _a, ...resto } = config;
      setF(resto);
    }
  }, [config, f]);

  if (!f) return <p className="text-sm text-muted-foreground">Cargando…</p>;
  const d = !puedeEditar;
  const set = <K extends keyof Editable>(k: K, v: Editable[K]) => setF((x) => (x ? { ...x, [k]: v } : x));
  const setFranja = (i: number, c: Partial<Franja>) => set("franjas", f.franjas.map((x, j) => (j === i ? { ...x, ...c } : x)));
  const setTipo = (i: number, c: Partial<TipoVisita>) => set("tipos", f.tipos.map((x, j) => (j === i ? { ...x, ...c } : x)));

  async function onGuardar() {
    if (!f) return;
    if (f.franjas.some((x) => !x.inicio || !x.fin || x.inicio >= x.fin)) return toast.error("Cada franja tiene que empezar antes de acabar.");
    if (f.tipos.some((t) => !t.nombre.trim() || t.minutos < 10 || t.minutos > 240)) return toast.error("Cada tipo necesita nombre y una duración entre 10 y 240 minutos.");
    if (!f.tipos.length) return toast.error("Tiene que haber al menos un tipo de visita.");
    const tipos = f.tipos.map((t) => ({ ...t, clave: t.clave || t.nombre.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || `tipo_${Date.now()}` }));
    try {
      await guardar.mutateAsync({ ...f, tipos });
      toast.success("Ajustes guardados.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function conectarGoogle() {
    setConectando(true);
    try {
      const r = await llamarVisitasPanel<{ url: string }>({ accion: "google_conectar", volver_a: window.location.origin });
      window.location.href = r.url;
    } catch (e) {
      toast.error((e as Error).message);
      setConectando(false);
    }
  }

  const g = estado?.google;

  return (
    <div className="space-y-4">
      <Seccion titulo="Reservas desde la web">
        <label className="flex items-center gap-3">
          <Switch checked={f.activo} onCheckedChange={(v) => set("activo", v)} disabled={d} />
          <span className="text-sm">{f.activo ? "Encendidas: los clientes eligen hora en la web." : "Apagadas: la web sigue pidiendo la visita por WhatsApp."}</span>
        </label>
        <div className="space-y-1">
          <Label htmlFor="aj-web">Dirección de la web (para los enlaces que reciben los clientes)</Label>
          <Input id="aj-web" value={f.web_url} onChange={(e) => set("web_url", e.target.value)} disabled={d} />
        </div>
      </Seccion>

      <Seccion titulo="Franjas de la semana" ayuda="Las horas en las que se pueden reservar visitas. La visita tiene que empezar y acabar dentro de la franja.">
        <ul className="space-y-2">
          {f.franjas.map((x, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <select aria-label="Día" className="h-10 rounded-md border bg-background px-2 text-sm" value={x.dia} disabled={d} onChange={(e) => setFranja(i, { dia: Number(e.target.value) })}>
                {NOMBRES_DIA.slice(1).map((n, j) => <option key={n} value={j + 1}>{n}</option>)}
              </select>
              <Input aria-label="Desde" type="time" className="w-32" value={x.inicio} disabled={d} onChange={(e) => setFranja(i, { inicio: e.target.value })} />
              <span>a</span>
              <Input aria-label="Hasta" type="time" className="w-32" value={x.fin} disabled={d} onChange={(e) => setFranja(i, { fin: e.target.value })} />
              {!d && <Button size="icon" variant="ghost" aria-label="Quitar franja" onClick={() => set("franjas", f.franjas.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>}
            </li>
          ))}
        </ul>
        {!d && <Button size="sm" variant="outline" onClick={() => set("franjas", [...f.franjas, { dia: 1, inicio: "09:00", fin: "11:00" }])}><Plus className="mr-1 h-4 w-4" /> Añadir franja</Button>}
      </Seccion>

      <Seccion titulo="Tipos de visita y duración" ayuda="Duraciones orientativas: se pueden cambiar cuando haga falta. Cambiarlas no mueve las visitas ya reservadas.">
        <ul className="space-y-2">
          {f.tipos.map((t, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <Input aria-label="Nombre del tipo" className="w-56" value={t.nombre} disabled={d} onChange={(e) => setTipo(i, { nombre: e.target.value })} />
              <Input aria-label="Minutos" type="number" className="w-20" min={10} max={240} value={t.minutos} disabled={d} onChange={(e) => setTipo(i, { minutos: Number(e.target.value) })} />
              <span className="text-sm text-muted-foreground">min</span>
              {!d && f.tipos.length > 1 && <Button size="icon" variant="ghost" aria-label="Quitar tipo" onClick={() => set("tipos", f.tipos.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>}
            </li>
          ))}
        </ul>
        {!d && <Button size="sm" variant="outline" onClick={() => set("tipos", [...f.tipos, { clave: "", nombre: "", minutos: 30 }])}><Plus className="mr-1 h-4 w-4" /> Añadir tipo</Button>}
      </Seccion>

      <Seccion titulo="Antelación y huecos">
        <div className="grid gap-3 sm:grid-cols-2">
          <Numero id="aj-min" label="Reservar como mínimo con" valor={f.antelacion_min_dias} min={0} max={30} sufijo="días" disabled={d} onCambio={(n) => set("antelacion_min_dias", n)} />
          <Numero id="aj-max" label="Y como máximo a" valor={f.antelacion_max_dias} min={1} max={180} sufijo="días vista" disabled={d} onCambio={(n) => set("antelacion_max_dias", n)} />
          <Numero id="aj-paso" label="Horas de inicio cada" valor={f.paso_minutos} min={5} max={60} sufijo="min" disabled={d} onCambio={(n) => set("paso_minutos", n)} />
          <Numero id="aj-margen" label="Margen extra entre visitas" valor={f.margen_minutos} min={0} max={60} sufijo="min (además del coche)" disabled={d} onCambio={(n) => set("margen_minutos", n)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="aj-origen">Punto de salida (taller)</Label>
          <Input id="aj-origen" value={f.origen_direccion} onChange={(e) => set("origen_direccion", e.target.value)} disabled={d} />
          <p className="text-xs text-muted-foreground">Coordenadas: {f.origen_lat}, {f.origen_lng}. Las rutas salen y vuelven aquí.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="aj-bloq">Días sin visitas (vacaciones, festivos)</Label>
          <div className="flex flex-wrap items-center gap-2">
            {f.fechas_bloqueadas.map((x) => (
              <span key={x} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs">
                {x}
                {!d && <button type="button" aria-label={`Quitar ${x}`} onClick={() => set("fechas_bloqueadas", f.fechas_bloqueadas.filter((y) => y !== x))}>×</button>}
              </span>
            ))}
            {!d && (
              <>
                <Input id="aj-bloq" type="date" className="w-44" value={nuevaFecha} onChange={(e) => setNuevaFecha(e.target.value)} />
                <Button size="sm" variant="outline" disabled={!nuevaFecha} onClick={() => { set("fechas_bloqueadas", [...new Set([...f.fechas_bloqueadas, nuevaFecha])].sort()); setNuevaFecha(""); }}>Añadir</Button>
              </>
            )}
          </div>
        </div>
      </Seccion>

      <Seccion titulo="Ruta más corta y cambios de hora" ayuda="Unos días antes se prueba el mejor orden de las visitas de cada franja. Si se ahorra coche, se propone la hora nueva a cada cliente; solo cambia si acepta.">
        <label className="flex items-center gap-3">
          <Switch checked={f.optimizar_activo} onCheckedChange={(v) => set("optimizar_activo", v)} disabled={d} />
          <span className="text-sm">Optimizar la ruta automáticamente</span>
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <Numero id="aj-dias" label="Calcular" valor={f.dias_optimizacion} min={2} max={21} sufijo="días antes" disabled={d} onCambio={(n) => set("dias_optimizacion", n)} />
          <Numero id="aj-ahorro" label="Solo si ahorra al menos" valor={f.ahorro_minimo} min={1} max={120} sufijo="min" disabled={d} onCambio={(n) => set("ahorro_minimo", n)} />
          <Numero id="aj-resp" label="El cliente tiene" valor={f.horas_respuesta} min={1} max={96} sufijo="h para responder" disabled={d} onCambio={(n) => set("horas_respuesta", n)} />
        </div>
        <label className="flex items-center gap-3">
          <Switch checked={f.envio_automatico} onCheckedChange={(v) => set("envio_automatico", v)} disabled={d || !estado?.whatsapp_api} />
          <span className="text-sm">
            Enviar las propuestas por WhatsApp automáticamente
            {!estado?.whatsapp_api && <span className="block text-xs text-muted-foreground">Necesita la API de WhatsApp Business. Mientras, se envían a mano desde «Cambios de hora».</span>}
          </span>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="aj-plantilla">Plantilla de WhatsApp aprobada</Label>
            <Input id="aj-plantilla" value={f.whatsapp_plantilla} onChange={(e) => set("whatsapp_plantilla", e.target.value)} disabled={d} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="aj-idioma">Idioma de la plantilla</Label>
            <Input id="aj-idioma" value={f.whatsapp_idioma} onChange={(e) => set("whatsapp_idioma", e.target.value)} disabled={d} />
          </div>
        </div>
      </Seccion>

      {puedeEditar && (
        <div className="sticky bottom-2 flex justify-end">
          <Button onClick={onGuardar} disabled={guardar.isPending}>{guardar.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Guardar ajustes</Button>
        </div>
      )}

      <Seccion titulo="Conexiones">
        {errorEstado && <p className="text-sm text-destructive">No se pudo comprobar: {(errorEstado as Error).message}</p>}
        {g && (
          <div className="space-y-2">
            {!g.app ? (
              <Estado ok={false}>Falta la app de Google (GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en Supabase).</Estado>
            ) : g.conectado ? (
              <Estado ok>Google Calendar conectado{g.email ? ` con ${g.email}` : ""}.{g.pendientes ? ` ${g.pendientes} visita(s) pendientes de pasar al calendario.` : ""}</Estado>
            ) : (
              <Estado ok={false}>Google Calendar sin conectar: las visitas se guardan aquí y se pasarán al calendario al conectarlo.</Estado>
            )}
            {g.error && <p className="text-xs text-destructive">{g.error}</p>}
            <div className="space-y-1">
              <Label htmlFor="aj-cal">Calendario</Label>
              <Input id="aj-cal" className="max-w-sm" value={f.google_calendario_id} onChange={(e) => set("google_calendario_id", e.target.value)} disabled={d} />
              <p className="text-xs text-muted-foreground">«primary» es el calendario principal de la cuenta. Se guarda con «Guardar ajustes».</p>
            </div>
            {puedeEditar && g.app && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={conectarGoogle} disabled={conectando}>
                  {conectando && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{g.conectado ? "Volver a conectar" : "Conectar Google Calendar"}
                </Button>
                {g.conectado && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => accion.mutate({ accion: "sincronizar" }, { onSuccess: () => toast.success("Sincronizado."), onError: (e) => toast.error((e as Error).message) })}>Sincronizar ahora</Button>
                    <Button size="sm" variant="ghost" onClick={async () => (await confirmar({ titulo: "Desconectar Google Calendar", descripcion: "Las visitas ya creadas siguen en el calendario.", accion: "Desconectar" })) && accion.mutate({ accion: "google_desconectar" }, { onSuccess: () => toast.success("Desconectado.") })}>Desconectar</Button>
                  </>
                )}
              </div>
            )}
            <p className="text-xs text-muted-foreground">URI de redirección autorizada en Google Cloud: <code className="break-all">{g.redirect_uri}</code></p>
          </div>
        )}
        {estado && (
          <div className="space-y-1 border-t pt-2">
            <Estado ok={estado.whatsapp_api}>{estado.whatsapp_api ? "API de WhatsApp configurada." : "Sin API de WhatsApp: las propuestas se envían a mano (un clic)."}</Estado>
            <Estado ok>{estado.rutas === "ors" ? "Tiempos de coche con OpenRouteService." : "Tiempos de coche con OpenStreetMap (gratuito). Con una clave de OpenRouteService es más fiable."}</Estado>
            <Estado ok={estado.ia}>{estado.ia ? "La IA redacta los mensajes a los clientes." : "Sin IA: los mensajes usan un texto fijo."}</Estado>
          </div>
        )}
      </Seccion>
    </div>
  );
}
