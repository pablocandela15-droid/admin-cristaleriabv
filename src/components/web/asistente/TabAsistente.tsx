import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Bot, Images, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { EstadoErrorCarga } from "@/components/EstadoErrorCarga";
import { BarraGuardar } from "@/components/web/contenido/BarraGuardar";
import { InterruptorSeccionWeb } from "@/components/web/InterruptorSeccionWeb";
import { useAjustesAsistente, useCatalogosFotos, useGuardarAsistente, useProbarAsistente, useResumenAsistente } from "@/hooks/useWebAsistente";
import { useContenidoWeb } from "@/hooks/useWebContenido";
import {
  FUENTES_FOTOS, LIMITES, MAX_INSTRUCCIONES, MAX_MENSAJE_LIMITE, MODELOS_ASISTENTE, costePorMil, errorAjustes, formatoDolares, mismosAjustes,
  modeloAsistente, urlFotoChat, vistaMensajeLimite,
  type AjustesAsistente, type CatalogoFotos, type FotoChat,
} from "@/lib/web/asistente";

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

/** Fotos que vería el cliente: de un catálogo, solo la foto; de un book, con su título. */
function FotosPrueba({ fotos }: { fotos: FotoChat[] }) {
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Fotos que vería el cliente" data-testid="fotos-prueba">
      {fotos.map((f) => (
        <li key={f.id} className="overflow-hidden rounded-md border bg-background">
          <a href={urlFotoChat(f.url)} target="_blank" rel="noreferrer">
            <img src={urlFotoChat(f.url)} alt={f.alt} loading="lazy" className="aspect-[3/4] w-full object-cover" />
          </a>
          {f.titulo && <p className="px-2 py-1 text-xs">{f.titulo}</p>}
        </li>
      ))}
    </ul>
  );
}

/** Lista de catálogos para las fotos: se marcan los que tienen fotos cargadas. */
function ListaCatalogos({ catalogos, elegidos, disabled, onCambiar }: {
  catalogos: CatalogoFotos[]; elegidos: string[]; disabled: boolean; onCambiar: (ids: string[]) => void;
}) {
  // Uno elegido que ya no está en la lista (se borró) se sigue enseñando para poder quitarlo.
  const lista: CatalogoFotos[] = [
    ...catalogos,
    ...elegidos.filter((id) => !catalogos.some((c) => c.catalogo_id === id)).map((id) => ({ catalogo_id: id, proveedor: id, titulo: "(ya no está)", fotos: 0 })),
  ];
  if (!lista.length) return <p className="text-sm text-muted-foreground">Aún no hay catálogos en la base de conocimiento.</p>;
  return (
    <ul className="space-y-2">
      {lista.map((c) => {
        const id = `asis-cat-${c.catalogo_id}`;
        const marcado = elegidos.includes(c.catalogo_id);
        return (
          <li key={c.catalogo_id} className="flex items-start gap-2">
            <Checkbox
              id={id}
              checked={marcado}
              disabled={disabled || (!c.fotos && !marcado)}
              onCheckedChange={(v) => onCambiar(v ? [...elegidos, c.catalogo_id] : elegidos.filter((x) => x !== c.catalogo_id))}
            />
            <Label htmlFor={id} className="font-normal leading-snug">
              {c.proveedor} · {c.titulo}{" "}
              <span className="text-xs text-muted-foreground">
                {c.fotos ? `${c.fotos} fotos` : "aún sin fotos (pídele a Claude que las prepare)"}
              </span>
            </Label>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Web › Asistente: el chat de la web con IA. Encender o apagar, modelo, tono e instrucciones, límites (mensajes y
 * gasto) y un «Probar» con lo que hay en el formulario (sin guardar). Apagado, al pasarse de un límite o si la IA
 * falla, la web responde como siempre, con las preguntas frecuentes de Contenido.
 */
export function TabAsistente({ puedeEditar }: { puedeEditar: boolean }) {
  const { data, isLoading, error, refetch } = useAjustesAsistente();
  const resumen = useResumenAsistente();
  const guardar = useGuardarAsistente();
  const probar = useProbarAsistente();
  const contenido = useContenidoWeb();
  const catalogos = useCatalogosFotos();
  const [a, setA] = useState<AjustesAsistente | null>(null);
  const [pregunta, setPregunta] = useState("¿Cuánto cuesta una mampara a medida?");
  useEffect(() => setA(data ?? null), [data]);

  if (error) return <EstadoErrorCarga titulo="los ajustes del asistente" error={error} onReintentar={() => refetch()} />;
  if (isLoading || !a || !data) {
    if (!isLoading && !data) {
      return <p className="py-10 text-center text-sm text-muted-foreground">El asistente aún no está instalado en la base de datos.</p>;
    }
    return (
      <div className="flex justify-center py-10" role="status">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Cargando asistente…</span>
      </div>
    );
  }

  const dis = !puedeEditar;
  const set = <K extends keyof AjustesAsistente>(k: K, v: AjustesAsistente[K]) => setA((x) => (x ? { ...x, [k]: v } : x));
  const cambios = !mismosAjustes(a, data);
  const errorForm = errorAjustes(a);
  const modelo = modeloAsistente(a.modelo);
  const r = resumen.data;
  const gastoPct = r ? Math.min(100, Math.round((r.gasto_mes_usd / Math.max(data.gasto_max_mes_usd, 0.01)) * 100)) : 0;

  const enviarPrueba = (e: FormEvent) => {
    e.preventDefault();
    if (!pregunta.trim() || probar.isPending) return;
    probar.mutate({
      pregunta: pregunta.trim(), modelo: a.modelo, instrucciones: a.instrucciones, mensaje_limite: a.mensaje_limite,
      fotos_fuente: a.fotos_fuente, fotos_catalogos: a.fotos_catalogos,
    });
  };

  return (
    <div className="space-y-4">
      <InterruptorSeccionWeb seccion="chat" puedeEditar={puedeEditar} />
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <Bot className="h-4 w-4" aria-hidden="true" />
                Asistente con IA en la web
              </CardTitle>
              <CardDescription>
                Encendido, el chat de la web contesta con IA usando los datos de Contenido (negocio, servicios y preguntas
                frecuentes) y tus instrucciones. Apagado, al pasarse de un límite o si la IA falla, contesta como siempre:
                buscando en las preguntas frecuentes.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Switch id="asis-activo" checked={a.activo} disabled={dis} onCheckedChange={(v) => set("activo", v)} />
              <Label htmlFor="asis-activo" className="font-medium">
                {a.activo ? "Encendido" : "Apagado"}
              </Label>
            </div>
          </div>
        </CardHeader>
        {r && (
          <CardContent className="grid gap-3 sm:grid-cols-4">
            <Cifra titulo="Respuestas con IA hoy" valor={String(r.hoy_ia)} detalle={r.hoy_limitadas ? `${r.hoy_limitadas} fuera de límite` : undefined} />
            <Cifra titulo="Respuestas con IA este mes" valor={String(r.mes_ia)} detalle={r.mes_error ? `${r.mes_error} con error (contestó la web)` : undefined} />
            <Cifra titulo="Gasto este mes" valor={formatoDolares(r.gasto_mes_usd)} detalle={`${gastoPct} % del máximo (${formatoDolares(data.gasto_max_mes_usd)})`} />
            <Cifra titulo="Pruebas desde el panel" valor={String(r.mes_pruebas)} detalle="Este mes" />
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Modelo e instrucciones</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Campo
            id="asis-modelo"
            etiqueta="Modelo de IA"
            ayuda={modelo ? <>{modelo.nota} Unos {formatoDolares(costePorMil(modelo))} cada 1.000 preguntas (orientativo).</> : "Modelo personalizado."}
          >
            <Select value={a.modelo} disabled={dis} onValueChange={(v) => set("modelo", v)}>
              <SelectTrigger id="asis-modelo" className="w-full sm:w-80">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {!modelo && <SelectItem value={a.modelo}>{a.modelo}</SelectItem>}
                {MODELOS_ASISTENTE.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.nombre}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Campo>
          <Campo
            id="asis-instrucciones"
            etiqueta="Tono e instrucciones"
            ayuda={
              <>
                Cómo quieres que hable y lo que debe saber además de Contenido (visita técnica, ofertas, qué no hacéis…).
                Las reglas básicas van siempre: solo habla del negocio, no inventa precios y manda a la calculadora y al
                teléfono o WhatsApp. {a.instrucciones.length}/{MAX_INSTRUCCIONES}
              </>
            }
          >
            <Textarea
              id="asis-instrucciones"
              value={a.instrucciones}
              rows={8}
              maxLength={MAX_INSTRUCCIONES}
              disabled={dis}
              onChange={(e) => set("instrucciones", e.target.value)}
            />
          </Campo>
          <Campo
            id="asis-mensaje"
            etiqueta="Mensaje si no puede responder"
            ayuda={
              <>
                Lo dice al llegar a un límite o si falla (debajo de la respuesta de las preguntas frecuentes) y cuando no
                sabe algo. <code>{"{whatsapp}"}</code> pone el WhatsApp de la oficina con su enlace y{" "}
                <code>{"{telefono}"}</code>, el teléfono (de Contenido › Datos del negocio). Así lo verá el cliente:{" "}
                <span className="text-foreground" data-testid="vista-mensaje">«{vistaMensajeLimite(a.mensaje_limite, contenido.data?.negocio)}»</span>
              </>
            }
          >
            <Textarea
              id="asis-mensaje"
              value={a.mensaje_limite}
              rows={2}
              maxLength={MAX_MENSAJE_LIMITE}
              disabled={dis}
              onChange={(e) => set("mensaje_limite", e.target.value)}
            />
          </Campo>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Images className="h-4 w-4" aria-hidden="true" />
            Fotos en el chat
          </CardTitle>
          <CardDescription>
            Cuando un cliente pide o describe una mampara («quiero una mampara negra con la perfilería mínima», «corredera de
            1,60 sin guía abajo»), el chat le enseña hasta 4 fotos que encajan con lo que pide (color, perfilería, apertura,
            forma, medidas…). Las fotos salen también con el asistente apagado: no gastan IA.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <p className="text-sm font-medium" id="asis-fotos-fuente">De dónde salen las fotos</p>
            <RadioGroup
              aria-labelledby="asis-fotos-fuente"
              value={a.fotos_fuente}
              disabled={dis}
              onValueChange={(v) => set("fotos_fuente", v as AjustesAsistente["fotos_fuente"])}
            >
              {FUENTES_FOTOS.map((f) => (
                <div key={f.id} className="flex items-start gap-2">
                  <RadioGroupItem value={f.id} id={`asis-fuente-${f.id}`} className="mt-0.5" />
                  <Label htmlFor={`asis-fuente-${f.id}`} className="font-normal leading-snug">
                    <span className="font-medium">{f.nombre}</span>
                    <span className="block text-xs text-muted-foreground">{f.nota}</span>
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </div>
          {a.fotos_fuente === "catalogos" && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Catálogos</p>
              {catalogos.error ? (
                <p className="text-sm text-destructive">No se han podido cargar los catálogos.</p>
              ) : catalogos.isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Cargando catálogos" />
              ) : (
                <ListaCatalogos catalogos={catalogos.data ?? []} elegidos={a.fotos_catalogos} disabled={dis} onCambiar={(ids) => set("fotos_catalogos", ids)} />
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Límites</CardTitle>
          <CardDescription>Al llegar a un límite, la web sigue contestando con las preguntas frecuentes (sin IA ni gasto).</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Campo id="asis-dia" etiqueta="Preguntas con IA al día" ayuda="Entre todos los visitantes. Se reinicia a medianoche.">
            <Input id="asis-dia" type="number" min={LIMITES.dia.min} max={LIMITES.dia.max} value={a.max_mensajes_dia} disabled={dis}
              onChange={(e) => set("max_mensajes_dia", Number(e.target.value))} className="w-32" />
          </Campo>
          <Campo id="asis-ip" etiqueta="Por visitante y hora" ayuda="Frena a quien escriba sin parar.">
            <Input id="asis-ip" type="number" min={LIMITES.ipHora.min} max={LIMITES.ipHora.max} value={a.max_mensajes_ip_hora} disabled={dis}
              onChange={(e) => set("max_mensajes_ip_hora", Number(e.target.value))} className="w-32" />
          </Campo>
          <Campo id="asis-gasto" etiqueta="Gasto máximo al mes ($)" ayuda="En dólares, lo que cobra el proveedor de la IA (Claude u OpenAI). El gasto real sale también en Costes.">
            <Input id="asis-gasto" type="number" step="0.5" min={LIMITES.gasto.min} max={LIMITES.gasto.max} value={a.gasto_max_mes_usd} disabled={dis}
              onChange={(e) => set("gasto_max_mes_usd", Number(e.target.value))} className="w-32" />
          </Campo>
        </CardContent>
      </Card>

      {puedeEditar && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Probar</CardTitle>
            <CardDescription>Pregunta como si fueras un cliente. Usa el modelo, las instrucciones y las fotos de arriba aunque no estén guardados ni encendidos.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form onSubmit={enviarPrueba} className="flex flex-col gap-2 sm:flex-row">
              <Label htmlFor="asis-pregunta" className="sr-only">Pregunta de prueba</Label>
              <Input id="asis-pregunta" value={pregunta} maxLength={600} onChange={(e) => setPregunta(e.target.value)} className="flex-1" />
              <Button type="submit" disabled={!pregunta.trim() || probar.isPending || !!errorForm} className="gap-1">
                {probar.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
                Probar
              </Button>
            </form>
            {probar.error && <p className="text-sm text-destructive" role="alert">{probar.error.message}</p>}
            {probar.data && !probar.isPending && (
              <div className="space-y-1 rounded-lg border bg-muted/40 p-3" data-testid="respuesta-prueba">
                <p className="whitespace-pre-line text-sm">{probar.data.reply}</p>
                {!!probar.data.fotos?.length && <FotosPrueba fotos={probar.data.fotos} />}
                <p className="text-xs text-muted-foreground">
                  {probar.data.modelo} · {probar.data.tokens.toLocaleString("es-ES")} tokens
                  {probar.data.latencia_ms ? ` · ${(probar.data.latencia_ms / 1000).toLocaleString("es-ES", { maximumFractionDigits: 1 })} s` : ""}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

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
