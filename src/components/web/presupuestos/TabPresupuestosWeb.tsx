import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Briefcase, FileText, Inbox, Loader2, Mail, MapPin, MessageSquareQuote, Phone, Search, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EstadoErrorCarga } from "@/components/EstadoErrorCarga";
import { BotonAyuda } from "@/components/ayuda/BotonAyuda";
import { InterruptorSeccionWeb } from "@/components/web/InterruptorSeccionWeb";
import { usePresupuestos, type PresupuestoLista } from "@/hooks/usePresupuestos";
import { usePasarAProyecto, useProyectosDeSolicitudes, type ProyectoDeSolicitud } from "@/hooks/usePasarAProyecto";
import { useClientes } from "@/hooks/useProyectos";
import { useCanAccessSection } from "@/hooks/useUserRole";
import { fechaCorta } from "@/lib/presupuestos/estados";
import { filtrarPresupuestos } from "@/lib/presupuestos/filtros";
import { eurosCentimos } from "@/lib/presupuestos/totales";
import { clienteDeLaSolicitud, nombreProyectoDeLaSolicitud } from "@/lib/web/solicitudAProyecto";

/**
 * Web › Presupuestos (01/12/2026, antes era su propia página en el menú): solo las solicitudes que mandan los clientes
 * desde la calculadora de la web, sin estados ni filtros, con sus datos de contacto, lo que pidieron, lo que
 * escribieron y el precio que vieron. Cada una se puede «Pasar a proyecto» (con «Editar» en Proyectos): crea el
 * cliente, si no estaba, y el proyecto, y lo abre. Las ya pasadas enlazan a su proyecto. Arriba, el interruptor que
 * enseña u oculta la sección de presupuestos en la web (con «Editar» en Web · Contenido).
 */
export function TabPresupuestosWeb({ puedeEditarSeccion = false }: { puedeEditarSeccion?: boolean }) {
  const { data: todos = [], isLoading, error, refetch } = usePresupuestos();
  const verProyectos = useCanAccessSection("proyectos", "view");
  const editarProyectos = useCanAccessSection("proyectos", "edit");
  const puedeVerProyectos = verProyectos.canAccess || editarProyectos.canAccess;
  const { data: pasados = {} } = useProyectosDeSolicitudes({ enabled: puedeVerProyectos });
  const [busqueda, setBusqueda] = useState("");
  const [pasando, setPasando] = useState<PresupuestoLista | null>(null);

  const lista = useMemo(() => filtrarPresupuestos(todos, { estado: "todos", busqueda }), [todos, busqueda]);

  return (
    <div className="space-y-4 pb-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-2xl space-y-1">
          <h2 className="text-lg font-semibold">Presupuestos de la web</h2>
          <p className="text-sm text-muted-foreground">
            Lo que piden los clientes desde la calculadora de la web, con sus datos de contacto. Cuando vayas a hacer el
            trabajo, pásalo a proyecto: se crea el cliente y el proyecto con todo lo que pidió.
          </p>
        </div>
        <BotonAyuda seccion="presupuestos" />
      </header>

      <InterruptorSeccionWeb seccion="presupuestos" puedeEditar={puedeEditarSeccion} />

      <div className="relative w-full sm:max-w-xs" data-tour="presupuestos-buscar">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Número, cliente o teléfono"
          aria-label="Buscar por número, cliente o teléfono"
          className="pl-9 pr-9"
        />
        {busqueda && (
          <button
            type="button"
            onClick={() => setBusqueda("")}
            className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
            aria-label="Borrar la búsqueda"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div data-tour="presupuestos-lista">
        {error ? (
          <EstadoErrorCarga titulo="los presupuestos de la web" error={error} onReintentar={() => void refetch()} />
        ) : isLoading ? (
          <div className="flex justify-center py-10" role="status">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">Cargando presupuestos…</span>
          </div>
        ) : lista.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center text-muted-foreground" data-testid="sin-presupuestos">
            {todos.length ? <Inbox className="h-8 w-8" aria-hidden="true" /> : <FileText className="h-8 w-8" aria-hidden="true" />}
            <p className="text-sm">{todos.length ? `Ningún presupuesto coincide con «${busqueda}».` : "Aún no ha llegado ningún presupuesto desde la web."}</p>
            {!todos.length && <p className="text-xs">Cuando un cliente pida presupuesto en la calculadora de la web, aparecerá aquí solo.</p>}
          </div>
        ) : (
          <>
            <ul className="grid gap-3 lg:grid-cols-2" aria-label="Presupuestos de la web">
              {lista.map((p) => (
                <li key={p.id} data-testid="presupuesto">
                  <TarjetaSolicitud
                    p={p}
                    proyecto={pasados[p.id] ?? null}
                    onPasar={editarProyectos.canAccess ? () => setPasando(p) : undefined}
                  />
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground" role="status">
              {lista.length === todos.length ? cuantos(todos.length) : `${lista.length} de ${cuantos(todos.length)}`}
            </p>
          </>
        )}
      </div>

      {pasando && <DialogoPasarAProyecto solicitud={pasando} onCerrar={() => setPasando(null)} />}
    </div>
  );
}

const cuantos = (n: number) => (n === 1 ? "1 presupuesto" : `${n.toLocaleString("es-ES")} presupuestos`);

function TarjetaSolicitud({ p, proyecto, onPasar }: { p: PresupuestoLista; proyecto: ProyectoDeSolicitud | null; onPasar?: () => void }) {
  const lugar = [p.cliente_direccion, p.cliente_poblacion].filter(Boolean).join(", ");
  return (
    <article className="flex h-full flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">{p.cliente_nombre}</p>
          <p className="text-xs tabular-nums text-muted-foreground">
            {p.numero} · {fechaCorta(p.fecha)}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="font-semibold tabular-nums">{p.precioWeb == null ? "—" : eurosCentimos(p.precioWeb)}</p>
          <p className="text-[11px] text-muted-foreground">precio web (IVA incl.)</p>
        </div>
      </div>

      {(p.cliente_telefono || p.cliente_email || lugar) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" data-testid="datos-cliente">
          {p.cliente_telefono && (
            <a href={`tel:${p.cliente_telefono.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
              <Phone className="h-3 w-3" aria-hidden="true" />
              {p.cliente_telefono}
            </a>
          )}
          {p.cliente_email && (
            <a href={`mailto:${p.cliente_email}`} className="inline-flex min-w-0 items-center gap-1 break-all hover:text-foreground hover:underline">
              <Mail className="h-3 w-3 shrink-0" aria-hidden="true" />
              {p.cliente_email}
            </a>
          )}
          {lugar && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
              {lugar}
            </span>
          )}
        </div>
      )}

      <div className="flex-1 space-y-2 rounded-md border bg-muted/40 p-2 text-xs" data-testid="solicitud-web">
        {p.pedido ? (
          <div className="space-y-0.5" data-testid="pedido-web">
            <p className="font-medium text-foreground">Ha pedido: {p.pedido.descripcion}</p>
            {p.pedido.detalle && <p className="line-clamp-4 whitespace-pre-wrap break-words text-muted-foreground">{p.pedido.detalle}</p>}
          </div>
        ) : (
          <p className="text-muted-foreground">Sin detalle de la calculadora.</p>
        )}
        {p.notas_cliente ? (
          <p className="flex gap-1.5 whitespace-pre-wrap break-words text-foreground">
            <MessageSquareQuote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="line-clamp-3">{p.notas_cliente}</span>
          </p>
        ) : (
          <p className="text-muted-foreground">Sin comentarios del cliente.</p>
        )}
      </div>

      <div className="flex justify-end">
        {proyecto ? (
          <Button asChild size="sm" variant="secondary" className="h-8">
            <Link to={`/proyectos?id=${encodeURIComponent(proyecto.id)}`} data-testid="ver-proyecto">
              <Briefcase className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Ver proyecto {proyecto.numero}
            </Link>
          </Button>
        ) : (
          onPasar && (
            <Button size="sm" className="h-8" onClick={onPasar}>
              <Briefcase className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Pasar a proyecto
            </Button>
          )
        )}
      </div>
    </article>
  );
}

function DialogoPasarAProyecto({ solicitud, onCerrar }: { solicitud: PresupuestoLista; onCerrar: () => void }) {
  const navigate = useNavigate();
  const { data: clientes = [], isLoading: cargandoClientes } = useClientes();
  const pasar = usePasarAProyecto();
  const [nombre, setNombre] = useState(() => nombreProyectoDeLaSolicitud(solicitud));
  const cliente = useMemo(() => clienteDeLaSolicitud(solicitud, clientes), [solicitud, clientes]);

  const crear = () => {
    if (!nombre.trim()) return void toast.error("Ponle un nombre al proyecto.");
    pasar.mutate(
      { solicitud, cliente, nombre: nombre.trim() },
      {
        onSuccess: (p) => {
          toast.success(`Proyecto ${p.numero} creado con la solicitud ${solicitud.numero}.`);
          onCerrar();
          navigate(`/proyectos?id=${encodeURIComponent(p.id)}`);
        },
        onError: (e) => toast.error((e as Error).message),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !pasar.isPending && onCerrar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Pasar a proyecto</DialogTitle>
          <DialogDescription>
            Se crea un proyecto en Proyectos con la obra y, en sus notas, lo que pidió el cliente, su comentario y el precio que vio en la web.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="pap-nombre">Nombre del proyecto</Label>
            <Input id="pap-nombre" value={nombre} maxLength={200} onChange={(e) => setNombre(e.target.value)} />
          </div>
          <p className="rounded-md bg-muted/50 p-2 text-sm" data-testid="cliente-del-proyecto">
            {cargandoClientes
              ? "Buscando si el cliente ya está dado de alta…"
              : cliente
                ? <>Cliente: <strong>{cliente.nombre}</strong> (ya estaba dado de alta con ese teléfono o correo).</>
                : <>Se da de alta el cliente <strong>{solicitud.cliente_nombre}</strong> con sus datos de la web.</>}
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar} disabled={pasar.isPending}>
            Cancelar
          </Button>
          <Button onClick={crear} disabled={pasar.isPending || cargandoClientes}>
            {pasar.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}
            Crear proyecto
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
