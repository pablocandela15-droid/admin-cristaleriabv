import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, ChevronDown, ChevronRight, FileUp, Loader2, Lock, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmar } from "@/components/ui/confirmar";
import { cn } from "@/lib/utils";
import {
  agruparPorProveedor, importarTexto, listarCatalogos, quitarCatalogo, type CatalogoResumen,
} from "@/lib/proyectos/conocimiento";

/**
 * Chat › Conocimiento: los proveedores cuyos catálogos y tarifas conoce el chat. Al pulsar un proveedor se despliegan
 * sus catálogos (enlace al PDF, páginas, uso interno). Quien edita Proyectos importa textos (.md) desde aquí: así las
 * tarifas con precios propios no pasan por el repositorio.
 */
export function ConocimientoChat({ puedeEditar }: { puedeEditar: boolean }) {
  const [catalogos, setCatalogos] = useState<CatalogoResumen[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(false);
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set());
  const [importando, setImportando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const fichero = useRef<HTMLInputElement>(null);

  const cargar = useCallback(async () => {
    try {
      setCatalogos(await listarCatalogos());
      setError(false);
    } catch {
      setError(true);
    } finally {
      setCargando(false);
    }
  }, []);
  useEffect(() => {
    void cargar();
  }, [cargar]);

  const alternar = (p: string) =>
    setAbiertos((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });

  async function importar(ficheros: FileList | null) {
    if (!ficheros?.length) return;
    setImportando(true);
    const hechos: string[] = [];
    const fallos: string[] = [];
    for (const f of Array.from(ficheros)) {
      try {
        const r = await importarTexto(await f.text());
        hechos.push(`${r.titulo} (${r.paginas} págs.)`);
      } catch (e) {
        fallos.push(`${f.name}: ${e instanceof Error ? e.message : "no se ha podido importar"}`);
      }
    }
    setAviso([hechos.length ? `Importado: ${hechos.join(", ")}.` : "", fallos.length ? `Con error: ${fallos.join("; ")}.` : ""].filter(Boolean).join(" "));
    setImportando(false);
    if (fichero.current) fichero.current.value = "";
    void cargar();
  }

  async function quitar(c: CatalogoResumen) {
    if (!(await confirmar({ titulo: "Quitar catálogo", descripcion: `El chat dejará de conocer «${c.titulo}» (${c.paginas} páginas). Se puede volver a importar.`, accion: "Quitar" }))) return;
    try {
      await quitarCatalogo(c.catalogo_id);
      setCatalogos((cs) => cs.filter((x) => x.catalogo_id !== c.catalogo_id));
    } catch {
      setAviso(`No se ha podido quitar «${c.titulo}».`);
    }
  }

  const proveedores = agruparPorProveedor(catalogos);
  const totalPaginas = catalogos.reduce((s, c) => s + c.paginas, 0);

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {cargando ? "Cargando…" : `${proveedores.length} proveedores · ${catalogos.length} catálogos y tarifas · ${totalPaginas} páginas que el chat puede consultar`}
        </p>
        {puedeEditar && (
          <>
            <input ref={fichero} type="file" accept=".md,.txt,text/markdown,text/plain" multiple className="hidden" aria-label="Textos de catálogo"
              onChange={(e) => void importar(e.target.files)} />
            <Button size="sm" variant="outline" disabled={importando} onClick={() => fichero.current?.click()}>
              {importando ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileUp className="mr-1 h-4 w-4" />}Importar textos (.md)
            </Button>
          </>
        )}
      </div>
      {aviso && <p className="rounded-md bg-muted px-3 py-2 text-xs" role="status">{aviso}</p>}
      {error && <p className="text-sm text-red-700 dark:text-red-400">No se ha podido cargar la lista de catálogos.</p>}
      {!cargando && !error && !proveedores.length && <p className="text-sm text-muted-foreground">El chat aún no conoce ningún catálogo.</p>}
      <ul className="divide-y rounded-md border" aria-label="Proveedores">
        {proveedores.map((p) => {
          const abierto = abiertos.has(p.proveedor);
          return (
            <li key={p.proveedor}>
              <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/50" aria-expanded={abierto} onClick={() => alternar(p.proveedor)}>
                {abierto ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                <span className="flex-1 font-medium">{p.proveedor}</span>
                <span className="text-xs text-muted-foreground">{p.catalogos.length} {p.catalogos.length === 1 ? "catálogo" : "catálogos"} · {p.paginas} págs.</span>
              </button>
              {abierto && (
                <ul className="space-y-1 pb-2 pl-9 pr-3" aria-label={`Catálogos de ${p.proveedor}`}>
                  {p.catalogos.map((c) => (
                    <li key={c.catalogo_id} className={cn("flex items-start gap-2 text-sm")}>
                      <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        {c.url ? <a className="underline" href={c.url} target="_blank" rel="noreferrer">{c.titulo}</a> : c.titulo}
                        <span className="text-xs text-muted-foreground"> · {c.paginas} págs.</span>
                        {c.uso_interno && <span className="ml-1 inline-flex items-center gap-0.5 text-xs text-amber-700 dark:text-amber-400"><Lock className="h-3 w-3" />uso interno</span>}
                      </span>
                      {puedeEditar && (
                        <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label={`Quitar «${c.titulo}»`} onClick={() => void quitar(c)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
