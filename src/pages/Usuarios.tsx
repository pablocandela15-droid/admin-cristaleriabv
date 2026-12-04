import { useState } from "react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Shield } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { CabeceraPagina } from "@/components/panel/CabeceraPagina";
import { ListaUsuarios } from "@/components/usuarios/ListaUsuarios";
import { BotonAyuda } from "@/components/ayuda/BotonAyuda";
import { useAlturaDisponible } from "@/hooks/useAlturaDisponible";

/**
 * Suelo (px) del alto de la página: por debajo (ventanas muy bajas, teclado abierto en el
 * móvil) deja de encoger y vuelve el scroll de página.
 */
const ALTURA_MINIMA_USUARIOS = 360;

export default function Usuarios() {
  // Alto de la pantalla, sin scroll de página (2026-10-07, `useAlturaDisponible`). La cabecera de la tarjeta queda fija y la
  // tabla hace scroll por dentro con la cabecera de columnas pegada (ListaUsuarios). Sin medida
  // (jsdom, primer pintado) cae al layout de siempre, con scroll de página.
  const [raiz, setRaiz] = useState<HTMLDivElement | null>(null);
  const alto = useAlturaDisponible(raiz, ALTURA_MINIMA_USUARIOS);

  return (
    <DashboardLayout>
      <div ref={setRaiz} className="flex flex-col gap-4" style={alto ? { height: alto } : undefined}>
        {/* Cabecera común (04/12/2026): el dueño eligió la misma en todas las secciones (antes, desde 2026-09-25, sin título). */}
        <CabeceraPagina
          icono={<Shield />}
          titulo="Usuarios"
          descripcion="Quién entra al panel y qué puede ver o cambiar cada uno."
          acciones={<BotonAyuda seccion="usuarios" />}
        />
        <Card className="flex min-h-0 min-w-0 flex-col">
          <CardContent className="flex min-h-0 min-w-0 flex-1 flex-col px-3 py-3 sm:p-6">
            <ListaUsuarios />
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
