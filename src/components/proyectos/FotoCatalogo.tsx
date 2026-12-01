import { useEffect, useState } from "react";
import { ImageOff, Loader2 } from "lucide-react";
import { fotoPagina } from "@/lib/proyectos/fotoCatalogo";

/** Foto de una página de catálogo dentro de la respuesta del chat (se pinta al aparecer y se guarda 1 hora). */
export function FotoCatalogo({ catalogoId, pagina, marcar, titulo, enlace }: {
  catalogoId: string; pagina: number; marcar: string[]; titulo: string; enlace: string | null;
}) {
  const [estado, setEstado] = useState<{ url?: string; error?: string }>({});
  const clave = marcar.join(" ");
  useEffect(() => {
    let vivo = true;
    setEstado({});
    fotoPagina({ catalogo_id: catalogoId, pagina, marcar: clave ? clave.split(" ") : [] })
      .then((url) => vivo && setEstado({ url }))
      .catch((e: Error) => vivo && setEstado({ error: e.message || "No se ha podido sacar la foto." }));
    return () => {
      vivo = false;
    };
  }, [catalogoId, pagina, clave]);

  if (estado.error) {
    return <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><ImageOff className="h-3 w-3" />No se ha podido sacar la foto de la página ({estado.error}).</p>;
  }
  if (!estado.url) {
    return <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />Sacando la foto de la página {pagina}…</p>;
  }
  const img = <img src={estado.url} alt={`${titulo}, página ${pagina}`} className="mt-1 max-h-[32rem] w-auto max-w-full rounded border bg-white" />;
  return enlace ? <a href={`${enlace}#page=${pagina}`} target="_blank" rel="noreferrer" title="Abrir el PDF en esa página">{img}</a> : img;
}
