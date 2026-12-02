import { useState } from "react";
import { FolderInput, Loader2, Square } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type EstadoImportacion,
  type ImportacionDrive,
  useCancelarImportacion,
  useImportacionesDrive,
  useImportarDrive,
} from "@/hooks/useCorreoFacturas";
import { haceCuanto } from "@/lib/servicios";

const ESTADOS: Record<EstadoImportacion, { texto: string; variante: "default" | "secondary" | "destructive" | "outline" }> = {
  pendiente: { texto: "En cola", variante: "secondary" },
  leyendo: { texto: "Importando", variante: "default" },
  terminada: { texto: "Terminada", variante: "outline" },
  error: { texto: "Error", variante: "destructive" },
  cancelada: { texto: "Parada", variante: "secondary" },
};

const enMarcha = (i: ImportacionDrive) => i.estado === "pendiente" || i.estado === "leyendo";

/** Resumen del avance: «12 de 40 leídas · 3 repetidas · 1 con error». */
function textoAvance(i: ImportacionDrive): string {
  if (i.modo === "inventario") return `Inventario sin IA: ${i.encontrados} ficheros en ${i.carpetas_vistas} carpetas`;
  const partes = [`${i.leidos} de ${i.encontrados} leídas`];
  if (i.repetidos) partes.push(`${i.repetidos} repetida${i.repetidos === 1 ? "" : "s"}`);
  if (i.saltados) partes.push(`${i.saltados} saltada${i.saltados === 1 ? "" : "s"}`);
  if (i.errores) partes.push(`${i.errores} con error`);
  if (enMarcha(i) && i.carpetas_vistas) partes.push(`${i.carpetas_vistas} carpeta${i.carpetas_vistas === 1 ? "" : "s"} mirada${i.carpetas_vistas === 1 ? "" : "s"}`);
  return partes.join(" · ");
}

/**
 * Facturas › Correo y Drive › Importar desde Drive: se pega el enlace de una carpeta de Google Drive y se leen con
 * el OCR todos sus PDF y fotos (también los de sus subcarpetas), en tandas cada 5 minutos. Una copia de cada uno
 * queda en FACTURAS / Proveedor / Mes, como los del correo; la carpeta original no se toca.
 */
export function ImportarDrive() {
  const [url, setUrl] = useState("");
  const importaciones = useImportacionesDrive();
  const importar = useImportarDrive();
  const cancelar = useCancelarImportacion();
  const lista = importaciones.data ?? [];

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    const r = await importar.mutateAsync(url.trim());
    if (!r.ok) return void toast.error(r.error ?? "No se pudo importar la carpeta");
    setUrl("");
    toast.success(`Importando «${r.nombre ?? "la carpeta"}». Irá leyendo sus facturas en tandas.`);
  };

  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="flex items-center gap-2">
        <FolderInput className="h-5 w-5 text-muted-foreground" aria-hidden />
        <h2 className="text-base font-semibold">Importar desde Drive</h2>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        Pega el enlace de una carpeta de Google Drive. Se leen con el OCR todos sus PDF (también los de sus
        subcarpetas; las fotos y las promociones se saltan) y una copia de cada uno queda en <span className="font-medium">FACTURAS / Proveedor / Mes</span>.
        La carpeta original no se toca.
      </p>
      <form className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={enviar}>
        <div className="flex-1">
          <Label htmlFor="enlace-drive">Enlace de la carpeta</Label>
          <Input id="enlace-drive" value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoComplete="off"
            placeholder="https://drive.google.com/drive/folders/…" />
        </div>
        <Button type="submit" disabled={importar.isPending || !url.trim()}>
          {importar.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FolderInput className="mr-1 h-4 w-4" />}
          Importar
        </Button>
      </form>

      {importaciones.error ? (
        <p className="mt-3 text-sm text-destructive">{(importaciones.error as Error).message}</p>
      ) : lista.length > 0 && (
        <ul className="mt-4 divide-y">
          {lista.map((i) => {
            const e = ESTADOS[i.estado];
            return (
              <li key={i.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <a className="truncate font-medium underline-offset-2 hover:underline" target="_blank" rel="noopener noreferrer"
                      href={`https://drive.google.com/drive/folders/${encodeURIComponent(i.carpeta_id)}`}>{i.nombre}</a>
                    <Badge variant={e.variante}>{e.texto}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {textoAvance(i)} · {i.terminada_at ? `terminó ${haceCuanto(i.terminada_at)}` : `empezó ${haceCuanto(i.created_at)}`}
                  </p>
                  {i.ultimo_error && (i.estado === "error" || enMarcha(i)) && <p className="mt-1 text-xs text-destructive">{i.ultimo_error}</p>}
                </div>
                {enMarcha(i) && (
                  <Button variant="ghost" size="sm" disabled={cancelar.isPending} aria-label={`Parar ${i.nombre}`}
                    onClick={async () => {
                      const r = await cancelar.mutateAsync(i.id);
                      if (r.ok) toast.success("Importación parada. Lo ya leído se queda.");
                      else toast.error(r.error ?? "No se pudo parar");
                    }}>
                    <Square className="mr-1 h-3.5 w-3.5" /> Parar
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
