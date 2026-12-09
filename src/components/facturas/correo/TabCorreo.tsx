import { rutaDocumentoFactura } from "@/lib/facturas/rutas";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Mail, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  type AdjuntoCorreo,
  type CuentaCorreo,
  esGmail,
  type EstadoAdjuntoCorreo,
  type FormularioCuenta,
  servidorSugerido,
  useAdjuntosCorreo,
  useBorrarCuentaCorreo,
  useCuentasCorreo,
  useGuardarCuentaCorreo,
  useRevisarCorreo,
} from "@/hooks/useCorreoFacturas";
import { haceCuanto } from "@/lib/servicios";
import { ImportarDrive } from "./ImportarDrive";
import { RemitentesExcluidos } from "./RemitentesExcluidos";

const VACIO: FormularioCuenta = { id: null, nombre: "", email: "", servidor: "", puerto: 993, usuario: "", carpeta: "INBOX", activa: true, contrasena: "" };

const ESTADOS: Record<EstadoAdjuntoCorreo, { texto: string; clase: string }> = {
  leyendo: { texto: "Leyendo", clase: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100" },
  guardado: { texto: "En Drive", clase: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100" },
  repetido: { texto: "Repetido", clase: "bg-muted text-muted-foreground" },
  error: { texto: "Error", clase: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100" },
  descartado: { texto: "No es factura", clase: "bg-muted text-muted-foreground" },
};

const fecha = (iso: string) => new Date(iso).toLocaleString("es-ES", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/**
 * Facturas › Correo y Drive: las cuentas de correo de las que se leen las facturas. Cada hora se miran los correos
 * nuevos; si dicen «adjunto», «adjuntado» o «factura», sus PDF e imágenes pasan por el OCR y el original se guarda
 * en Drive, en FACTURAS / Proveedor / AAAA-MM Mes. Debajo, «Importar desde Drive» (ImportarDrive.tsx). Solo con
 * «Editar» en Facturas.
 */
export function TabCorreo() {
  const cuentas = useCuentasCorreo();
  const adjuntos = useAdjuntosCorreo();
  const revisar = useRevisarCorreo();
  const borrar = useBorrarCuentaCorreo();
  const [editando, setEditando] = useState<FormularioCuenta | null>(null);
  const [aBorrar, setABorrar] = useState<CuentaCorreo | null>(null);
  const lista = cuentas.data ?? [];
  const nombreCuenta = new Map(lista.map((c) => [c.id, c.nombre]));

  const revisarAhora = async () => {
    const r = await revisar.mutateAsync(undefined);
    if (!r.ok) return void toast.error(r.error ?? "No se pudo revisar el correo");
    toast.success("Correo revisado. Lo que llegue con factura aparecerá abajo.");
  };

  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col gap-4 overflow-y-auto pb-6">
      <section className="rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Mail className="h-5 w-5 text-muted-foreground" aria-hidden />
          <h2 className="text-base font-semibold">Cuentas de correo</h2>
          <span className="ml-auto" />
          <Button variant="outline" size="sm" onClick={revisarAhora} disabled={revisar.isPending || !lista.length}>
            {revisar.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}
            Revisar ahora
          </Button>
          <Button size="sm" onClick={() => setEditando({ ...VACIO })}>
            <Plus className="mr-1 h-4 w-4" /> Añadir cuenta
          </Button>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          Cada hora se miran los correos nuevos. Si el asunto o el texto dicen <b>adjunto</b>, <b>adjuntado</b> o{" "}
          <b>factura</b>, sus PDF se leen con el OCR y se guardan en Drive en{" "}
          <span className="font-medium">FACTURAS / Proveedor / Mes</span>. No se marca nada como leído. «Revisar ahora» no espera a la hora.
        </p>

        {cuentas.isLoading ? (
          <p className="mt-4 text-sm text-muted-foreground">Cargando…</p>
        ) : cuentas.error ? (
          <p className="mt-4 text-sm text-destructive">{(cuentas.error as Error).message}</p>
        ) : !lista.length ? (
          <p className="mt-4 text-sm text-muted-foreground">Aún no hay ninguna cuenta. Añade la primera.</p>
        ) : (
          <ul className="mt-4 divide-y">
            {lista.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{c.nombre}</span>
                    {!c.activa && <Badge variant="secondary">En pausa</Badge>}
                    {c.ultimo_error ? (
                      <Badge variant="destructive" className="gap-1"><AlertTriangle className="h-3 w-3" /> Error</Badge>
                    ) : c.ultimo_ok_at ? (
                      <Badge variant="outline" className="gap-1"><CheckCircle2 className="h-3 w-3 text-emerald-600" /> Conectada</Badge>
                    ) : null}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {c.email} · revisada {haceCuanto(c.revisado_at)} · {c.adjuntos_leidos} adjuntos leídos
                  </p>
                  {c.ultimo_error && <p className="mt-1 text-xs text-destructive">{c.ultimo_error}</p>}
                </div>
                <Button variant="ghost" size="icon" aria-label={`Editar ${c.nombre}`}
                  onClick={() => setEditando({ id: c.id, nombre: c.nombre, email: c.email, servidor: c.servidor, puerto: c.puerto, usuario: c.usuario, carpeta: c.carpeta, activa: c.activa, contrasena: "" })}>
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="icon" aria-label={`Borrar ${c.nombre}`} onClick={() => setABorrar(c)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <RemitentesExcluidos />

      <ImportarDrive />

      <section className="rounded-lg border bg-card p-4">
        <h2 className="text-base font-semibold">Lo último que ha llegado</h2>
        <ListaAdjuntos adjuntos={adjuntos.data ?? []} cargando={adjuntos.isLoading} nombreCuenta={nombreCuenta} />
      </section>

      {editando && <DialogoCuenta inicial={editando} onCerrar={() => setEditando(null)} />}

      <AlertDialog open={!!aBorrar} onOpenChange={(v) => !v && setABorrar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Quitar {aBorrar?.nombre}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se dejan de leer sus correos y se borra su contraseña guardada. Las facturas ya leídas y lo guardado en
              Drive se quedan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (!aBorrar) return;
                const r = await borrar.mutateAsync(aBorrar.id);
                if (r.ok) toast.success("Cuenta quitada");
                else toast.error(r.error ?? "No se pudo quitar");
                setABorrar(null);
              }}
            >
              Quitar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ListaAdjuntos({ adjuntos, cargando, nombreCuenta }: { adjuntos: AdjuntoCorreo[]; cargando: boolean; nombreCuenta: Map<string, string> }) {
  if (cargando) return <p className="mt-3 text-sm text-muted-foreground">Cargando…</p>;
  if (!adjuntos.length) return <p className="mt-3 text-sm text-muted-foreground">Todavía no ha llegado ninguna factura por correo ni desde Drive.</p>;
  return (
    <ul className="mt-3 divide-y">
      {adjuntos.map((a) => {
        const e = ESTADOS[a.estado];
        return (
          <li key={a.id} className="flex flex-wrap items-start gap-2 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate font-medium">{a.nombre}</span>
                <span className={`rounded px-1.5 py-0.5 text-xs ${e.clase}`}>{e.texto}</span>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {fecha(a.recibido_at)} · {a.origen === "drive" ? "Importada de Drive" : a.remitente ?? "remitente desconocido"}
                {a.cuenta_id && nombreCuenta.get(a.cuenta_id) ? ` · ${nombreCuenta.get(a.cuenta_id)}` : ""}
                {a.asunto ? ` · «${a.asunto}»` : ""}
              </p>
              {a.drive_ruta && <p className="truncate text-xs text-muted-foreground">{a.drive_ruta}</p>}
              {a.estado === "error" && a.error && <p className="text-xs text-destructive">{a.error}</p>}
            </div>
            {a.factura_id && (
              <a className="text-xs text-primary underline-offset-2 hover:underline" href={rutaDocumentoFactura(a.factura_id)}>
                Ver factura
              </a>
            )}
            {a.drive_id && (
              <a className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
                href={`https://drive.google.com/file/d/${encodeURIComponent(a.drive_id)}/view`} target="_blank" rel="noopener noreferrer">
                Drive <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function DialogoCuenta({ inicial, onCerrar }: { inicial: FormularioCuenta; onCerrar: () => void }) {
  const guardar = useGuardarCuentaCorreo();
  const [f, setF] = useState<FormularioCuenta>(inicial);
  const [avanzado, setAvanzado] = useState(!!inicial.id);
  const nueva = !inicial.id;
  const cambiar = (c: Partial<FormularioCuenta>) => setF((x) => ({ ...x, ...c }));
  const servidor = f.servidor || servidorSugerido(f.email);
  const gmail = esGmail(servidor);

  const enviar = async (probar: boolean) => {
    const r = await guardar.mutateAsync({ ...f, servidor, usuario: f.usuario || f.email, nombre: f.nombre || f.email, probar });
    if (!r.ok) return void toast.error(r.error ?? "No se pudo entrar en la cuenta", { duration: 12_000 });
    if (probar) return void toast.success(`Conecta bien: la bandeja tiene ${r.correos ?? 0} correos.`);
    toast.success(nueva ? "Cuenta añadida. En unos minutos empieza a leer los correos." : "Cuenta guardada");
    onCerrar();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onCerrar()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{nueva ? "Añadir cuenta de correo" : `Editar ${inicial.nombre}`}</DialogTitle>
          <DialogDescription>
            Se conecta por IMAP en solo lectura. La contraseña se guarda cifrada y no se vuelve a mostrar.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void enviar(false);
          }}
        >
          <div className="grid gap-1">
            <Label htmlFor="correo-email">Correo</Label>
            <Input id="correo-email" type="email" required autoComplete="off" value={f.email}
              onChange={(e) => cambiar({ email: e.target.value })} placeholder="facturas@cristaleriabv.com" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="correo-nombre">Nombre para reconocerla</Label>
            <Input id="correo-nombre" value={f.nombre} onChange={(e) => cambiar({ nombre: e.target.value })} placeholder={f.email || "Facturas"} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="correo-clave">{gmail ? "Contraseña de aplicación" : "Contraseña"}</Label>
            <Input id="correo-clave" type="password" autoComplete="new-password" value={f.contrasena} required={nueva}
              onChange={(e) => cambiar({ contrasena: e.target.value })} placeholder={nueva ? "" : "Déjala vacía para no cambiarla"} />
            {gmail && (
              <p className="text-xs text-muted-foreground">
                En Gmail no vale la contraseña normal: crea una en{" "}
                <a className="underline" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">
                  Cuenta de Google → Contraseñas de aplicaciones
                </a>{" "}
                (hace falta la verificación en dos pasos) y pégala aquí.
              </p>
            )}
          </div>

          <button type="button" className="justify-self-start text-xs text-primary underline-offset-2 hover:underline" onClick={() => setAvanzado((v) => !v)}>
            {avanzado ? "Ocultar servidor y carpeta" : "Servidor y carpeta (si no conecta)"}
          </button>
          {avanzado && (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 grid gap-1 sm:col-span-1">
                <Label htmlFor="correo-servidor">Servidor IMAP</Label>
                <Input id="correo-servidor" value={f.servidor} onChange={(e) => cambiar({ servidor: e.target.value })} placeholder={servidorSugerido(f.email) || "imap.midominio.com"} />
              </div>
              <div className="col-span-2 grid gap-1 sm:col-span-1">
                <Label htmlFor="correo-puerto">Puerto (SSL)</Label>
                <Input id="correo-puerto" type="number" value={f.puerto} onChange={(e) => cambiar({ puerto: Number(e.target.value) || 993 })} />
              </div>
              <div className="col-span-2 grid gap-1 sm:col-span-1">
                <Label htmlFor="correo-usuario">Usuario</Label>
                <Input id="correo-usuario" value={f.usuario} onChange={(e) => cambiar({ usuario: e.target.value })} placeholder={f.email || "el correo"} />
              </div>
              <div className="col-span-2 grid gap-1 sm:col-span-1">
                <Label htmlFor="correo-carpeta">Carpeta</Label>
                <Input id="correo-carpeta" value={f.carpeta} onChange={(e) => cambiar({ carpeta: e.target.value })} />
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Switch id="correo-activa" checked={f.activa} onCheckedChange={(v) => cambiar({ activa: v })} />
            <Label htmlFor="correo-activa">Leer sus correos</Label>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" disabled={guardar.isPending || !f.email} onClick={() => void enviar(true)}>
              Probar conexión
            </Button>
            <Button type="submit" disabled={guardar.isPending || !f.email || (nueva && !f.contrasena)}>
              {guardar.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
