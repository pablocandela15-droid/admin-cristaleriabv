import { useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import { ImageUp, Loader2, Sparkles, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { EstadoErrorCarga } from "@/components/EstadoErrorCarga";
import { BarraGuardar } from "@/components/web/contenido/BarraGuardar";
import { useCatalogosFotos } from "@/hooks/useWebAsistente";
import { useAjustesSimulador, useCatalogoSimulador, useGuardarSimulador, useProbarSimulador, useResumenSimulador } from "@/hooks/useWebSimulador";
import { formatoDolares, urlFotoChat } from "@/lib/web/asistente";
import {
  CALIDADES_SIMULADOR, LIMITES_SIMULADOR, MODELOS_IMAGEN, NOMBRE_ACABADO, NOMBRE_VIDRIO, costeMedioImagen, errorAjustesSimulador,
  mismosAjustesSimulador, prepararFoto, type AjustesSimulador, type CalidadSimulador,
} from "@/lib/web/simulador";

function Campo({ id, etiqueta, ayuda, children }: { id: string; etiqueta: string; ayuda?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{etiqueta}</Label>
      {children}
      {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
    </div>
  );
}

function Cifra({ titulo, valor, detalle }: { titulo: string; valor: string; detalle?: string }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{titulo}</p>
      <p className="text-xl font-semibold tabular-nums">{valor}</p>
      {detalle && <p className="text-xs text-muted-foreground">{detalle}</p>}
    </div>
  );
}

/** «Probar»: sube una foto, elige mampara, acabado y vidrio, y enseña el antes y el después. */
function ProbarSimulador({ modelo, calidad }: { modelo: string; calidad: CalidadSimulador }) {
  const catalogo = useCatalogoSimulador();
  const probar = useProbarSimulador();
  const [foto, setFoto] = useState<{ dataUrl: string; ancho: number; alto: number } | null>(null);
  const [errorFoto, setErrorFoto] = useState<string | null>(null);
  const [fotoId, setFotoId] = useState("");
  const [acabado, setAcabado] = useState("");
  const [vidrio, setVidrio] = useState("");
  const [nota, setNota] = useState("");
  const modelos = catalogo.data ?? [];
  const elegido = useMemo(() => modelos.find((m) => m.fotos.some((f) => f.id === fotoId)) ?? null, [modelos, fotoId]);
  const fotoRef = elegido?.fotos.find((f) => f.id === fotoId) ?? null;

  const elegirFichero = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setErrorFoto(null);
    try {
      setFoto(await prepararFoto(f));
      probar.reset();
    } catch (err) {
      setErrorFoto(err instanceof Error ? err.message : "No se ha podido abrir la foto.");
    }
  };
  const elegirMampara = (id: string) => {
    setFotoId(id);
    const m = modelos.find((x) => x.fotos.some((f) => f.id === id));
    const f = m?.fotos.find((x) => x.id === id);
    setAcabado(f?.color ?? "");
    setVidrio(f?.vidrio ?? "");
  };
  const lanzar = () => {
    if (!foto || !fotoId || probar.isPending) return;
    probar.mutate({ foto: foto.dataUrl, ancho: foto.ancho, alto: foto.alto, foto_id: fotoId, acabado, vidrio, nota: nota.trim(), modelo, calidad });
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Wand2 className="h-4 w-4" aria-hidden="true" />
          Probar
        </CardTitle>
        <CardDescription>
          Sube la foto de un baño y elige una mampara: sale lo que vería el cliente, con el modelo y la calidad de arriba aunque no
          estén guardados ni encendidos. Cada prueba gasta una imagen (cuenta en el gasto del mes) y tarda entre medio minuto y dos.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="sim-foto">Foto del baño</Label>
            <Input id="sim-foto" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" onChange={elegirFichero} />
            {errorFoto && <p className="text-sm text-destructive" role="alert">{errorFoto}</p>}
            {foto && <img src={foto.dataUrl} alt="Foto del baño subida" className="max-h-64 rounded-md border object-contain" />}
          </div>
          <div className="space-y-3">
            <Campo id="sim-mampara" etiqueta="Mampara">
              {catalogo.error ? (
                <p className="text-sm text-destructive">{(catalogo.error as Error).message}</p>
              ) : catalogo.isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Cargando mamparas" />
              ) : (
                <Select value={fotoId} onValueChange={elegirMampara}>
                  <SelectTrigger id="sim-mampara"><SelectValue placeholder="Elige un modelo" /></SelectTrigger>
                  <SelectContent>
                    {modelos.flatMap((m) => m.fotos.map((f) => (
                      <SelectItem key={f.id} value={f.id}>
                        {m.nombre} · {NOMBRE_ACABADO[f.color] ?? f.color}{f.vidrio !== "transparente" ? ` · ${NOMBRE_VIDRIO[f.vidrio] ?? f.vidrio}` : ""}
                      </SelectItem>
                    )))}
                  </SelectContent>
                </Select>
              )}
            </Campo>
            {elegido && fotoRef && (
              <div className="flex gap-3">
                <img src={urlFotoChat(fotoRef.url)} alt={`Mampara ${elegido.nombre}`} className="h-28 w-auto rounded border object-contain" />
                <div className="grid flex-1 gap-2">
                  <Select value={acabado} onValueChange={setAcabado}>
                    <SelectTrigger aria-label="Acabado"><SelectValue /></SelectTrigger>
                    <SelectContent>{elegido.acabados.map((a) => <SelectItem key={a} value={a}>{NOMBRE_ACABADO[a] ?? a}</SelectItem>)}</SelectContent>
                  </Select>
                  <Select value={vidrio} onValueChange={setVidrio}>
                    <SelectTrigger aria-label="Vidrio"><SelectValue /></SelectTrigger>
                    <SelectContent>{elegido.vidrios.map((v) => <SelectItem key={v} value={v}>{NOMBRE_VIDRIO[v] ?? v}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
            )}
            <Campo id="sim-nota" etiqueta="Indicación (opcional)" ayuda="Solo sobre dónde va: «en el plato de la derecha», «sobre la bañera»…">
              <Input id="sim-nota" value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} />
            </Campo>
            <Button onClick={lanzar} disabled={!foto || !fotoId || probar.isPending} className="gap-1">
              {probar.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
              {probar.isPending ? "Montando la mampara…" : "Ver cómo queda"}
            </Button>
          </div>
        </div>
        {probar.error && <p className="text-sm text-destructive" role="alert">{probar.error.message}</p>}
        {probar.data && !probar.isPending && foto && (
          <div className="space-y-2" data-testid="resultado-simulador">
            <div className="grid gap-3 md:grid-cols-2">
              <figure className="space-y-1">
                <img src={foto.dataUrl} alt="Antes" className="w-full rounded-md border" />
                <figcaption className="text-xs text-muted-foreground">Antes</figcaption>
              </figure>
              <figure className="space-y-1">
                <a href={probar.data.imagen} download="asi-quedara-tu-bano.jpg">
                  <img src={probar.data.imagen} alt="Después, con la mampara" className="w-full rounded-md border" />
                </a>
                <figcaption className="text-xs text-muted-foreground">Después · {probar.data.modelo}{probar.data.segundos ? ` · ${probar.data.segundos} s` : ""}</figcaption>
              </figure>
            </div>
            {probar.data.aviso && <p className="text-sm text-amber-700">{probar.data.aviso}</p>}
            {probar.data.prompt && (
              <details className="rounded-md border bg-muted/40 p-2 text-xs">
                <summary className="cursor-pointer">Lo que se le ha pedido a la IA</summary>
                {probar.data.escena && <pre className="mt-2 whitespace-pre-wrap">{JSON.stringify(probar.data.escena, null, 2)}</pre>}
                <pre className="mt-2 whitespace-pre-wrap">{probar.data.prompt}</pre>
              </details>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Web › Simulador: «Así quedará tu baño». El cliente sube en la web una foto de su baño, elige una mampara del catálogo
 * y le sale su baño con esa mampara puesta. Encender o apagar, modelo y calidad de la imagen, catálogos que se ofrecen,
 * límites (imágenes y gasto) y un «Probar».
 */
export function TabSimulador({ puedeEditar }: { puedeEditar: boolean }) {
  const { data, isLoading, error, refetch } = useAjustesSimulador();
  const resumen = useResumenSimulador();
  const guardar = useGuardarSimulador();
  const catalogos = useCatalogosFotos();
  const [a, setA] = useState<AjustesSimulador | null>(null);
  useEffect(() => setA(data ?? null), [data]);

  if (error) return <EstadoErrorCarga titulo="los ajustes del simulador" error={error} onReintentar={() => refetch()} />;
  if (isLoading || !a || !data) {
    if (!isLoading && !data) {
      return <p className="py-10 text-center text-sm text-muted-foreground">El simulador aún no está instalado en la base de datos.</p>;
    }
    return (
      <div className="flex justify-center py-10" role="status">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Cargando simulador…</span>
      </div>
    );
  }

  const dis = !puedeEditar;
  const set = <K extends keyof AjustesSimulador>(k: K, v: AjustesSimulador[K]) => setA((x) => (x ? { ...x, [k]: v } : x));
  const cambios = !mismosAjustesSimulador(a, data);
  const errorForm = errorAjustesSimulador(a);
  const r = resumen.data;
  const gastoPct = r ? Math.min(100, Math.round((r.gasto_mes_usd / Math.max(data.gasto_max_mes_usd, 0.01)) * 100)) : 0;
  const medio = r ? costeMedioImagen(r) : null;
  const modeloConocido = MODELOS_IMAGEN.find((m) => m.id === a.modelo);
  const conFotos = (catalogos.data ?? []).filter((c) => c.fotos > 0 || a.catalogos.includes(c.catalogo_id));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <ImageUp className="h-4 w-4" aria-hidden="true" />
                «Así quedará tu baño»
              </CardTitle>
              <CardDescription>
                En la web, el cliente sube una foto de su baño, elige una mampara del catálogo con su acabado y su vidrio, y le sale
                su propia foto con la mampara puesta. Antes de hacer la imagen se comprueba que la foto es de un baño, sin personas y
                con la ducha o la bañera a la vista. La foto no se guarda en ningún sitio.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Switch id="sim-activo" checked={a.activo} disabled={dis} onCheckedChange={(v) => set("activo", v)} />
              <Label htmlFor="sim-activo" className="font-medium">{a.activo ? "Encendido" : "Apagado"}</Label>
            </div>
          </div>
        </CardHeader>
        {r && (
          <CardContent className="grid gap-3 sm:grid-cols-4">
            <Cifra titulo="Imágenes hoy" valor={String(r.hoy_ok)} detalle={[r.hoy_rechazadas && `${r.hoy_rechazadas} fotos no válidas`, r.hoy_limitadas && `${r.hoy_limitadas} fuera de límite`].filter(Boolean).join(" · ") || undefined} />
            <Cifra titulo="Imágenes este mes" valor={String(r.mes_ok)} detalle={r.mes_error ? `${r.mes_error} con error` : undefined} />
            <Cifra titulo="Gasto este mes" valor={formatoDolares(r.gasto_mes_usd)} detalle={`${gastoPct} % del máximo (${formatoDolares(data.gasto_max_mes_usd)})`} />
            <Cifra titulo="Coste medio por imagen" valor={medio ?? "—"} detalle={`${r.mes_pruebas} pruebas desde el panel este mes`} />
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Modelo y calidad</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Campo id="sim-modelo" etiqueta="Modelo de imagen de OpenAI" ayuda={modeloConocido?.nota ?? "Modelo personalizado."}>
            <Select value={a.modelo} disabled={dis} onValueChange={(v) => set("modelo", v)}>
              <SelectTrigger id="sim-modelo" className="w-full sm:w-80"><SelectValue /></SelectTrigger>
              <SelectContent>
                {!modeloConocido && <SelectItem value={a.modelo}>{a.modelo}</SelectItem>}
                {MODELOS_IMAGEN.map((m) => <SelectItem key={m.id} value={m.id}>{m.nombre}</SelectItem>)}
              </SelectContent>
            </Select>
          </Campo>
          <div className="space-y-2">
            <p className="text-sm font-medium" id="sim-calidad">Calidad</p>
            <RadioGroup aria-labelledby="sim-calidad" value={a.calidad} disabled={dis} onValueChange={(v) => set("calidad", v as CalidadSimulador)}>
              {CALIDADES_SIMULADOR.map((c) => (
                <div key={c.id} className="flex items-start gap-2">
                  <RadioGroupItem value={c.id} id={`sim-calidad-${c.id}`} className="mt-0.5" />
                  <Label htmlFor={`sim-calidad-${c.id}`} className="font-normal leading-snug">
                    <span className="font-medium">{c.nombre}</span>
                    <span className="block text-xs text-muted-foreground">{c.nota}</span>
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Catálogos</CardTitle>
          <CardDescription>Las mamparas que puede elegir el cliente. Sin ninguno marcado, se ofrecen todas las que tienen fotos.</CardDescription>
        </CardHeader>
        <CardContent>
          {catalogos.isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Cargando catálogos" />
          ) : !conFotos.length ? (
            <p className="text-sm text-muted-foreground">Aún no hay catálogos con fotos.</p>
          ) : (
            <ul className="space-y-2">
              {conFotos.map((c) => {
                const id = `sim-cat-${c.catalogo_id}`;
                const marcado = a.catalogos.includes(c.catalogo_id);
                return (
                  <li key={c.catalogo_id} className="flex items-start gap-2">
                    <Checkbox id={id} checked={marcado} disabled={dis}
                      onCheckedChange={(v) => set("catalogos", v ? [...a.catalogos, c.catalogo_id] : a.catalogos.filter((x) => x !== c.catalogo_id))} />
                    <Label htmlFor={id} className="font-normal leading-snug">
                      {c.proveedor} · {c.titulo} <span className="text-xs text-muted-foreground">{c.fotos} fotos</span>
                    </Label>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Límites</CardTitle>
          <CardDescription>Al llegar a un límite, la web le dice al cliente que pida presupuesto (sin gasto).</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Campo id="sim-dia" etiqueta="Imágenes al día" ayuda="Entre todos los visitantes. Se reinicia a medianoche.">
            <Input id="sim-dia" type="number" min={LIMITES_SIMULADOR.dia.min} max={LIMITES_SIMULADOR.dia.max} value={a.max_imagenes_dia} disabled={dis}
              onChange={(e) => set("max_imagenes_dia", Number(e.target.value))} className="w-32" />
          </Campo>
          <Campo id="sim-ip" etiqueta="Por visitante y día" ayuda="Para que nadie gaste sin parar.">
            <Input id="sim-ip" type="number" min={LIMITES_SIMULADOR.ipDia.min} max={LIMITES_SIMULADOR.ipDia.max} value={a.max_imagenes_ip_dia} disabled={dis}
              onChange={(e) => set("max_imagenes_ip_dia", Number(e.target.value))} className="w-32" />
          </Campo>
          <Campo id="sim-gasto" etiqueta="Gasto máximo al mes ($)" ayuda="En dólares, lo que cobra OpenAI. Sale también en Costes.">
            <Input id="sim-gasto" type="number" step="1" min={LIMITES_SIMULADOR.gasto.min} max={LIMITES_SIMULADOR.gasto.max} value={a.gasto_max_mes_usd} disabled={dis}
              onChange={(e) => set("gasto_max_mes_usd", Number(e.target.value))} className="w-32" />
          </Campo>
        </CardContent>
      </Card>

      {puedeEditar && <ProbarSimulador modelo={a.modelo} calidad={a.calidad} />}

      <BarraGuardar
        cambios={cambios}
        guardando={guardar.isPending}
        onGuardar={() => guardar.mutate(a)}
        onDescartar={() => setA(data)}
        puedeEditar={puedeEditar}
        error={cambios ? errorForm : null}
      />
    </div>
  );
}
