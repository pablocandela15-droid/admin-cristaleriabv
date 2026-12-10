import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, Lock, LockOpen, Store } from "lucide-react";
import { NavLink } from "@/components/NavLink";
import { SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { precargarSeccion } from "@/lib/precargaSecciones";
import type { IconoModulo } from "@/lib/modulosPanel";
import { bloquearCandado, useCandadoVentas } from "@/lib/candadoVentas";
import { useCierreAutomaticoVentas } from "@/hooks/useCierreAutomaticoVentas";
import { DialogoCandado } from "./DialogoCandado";

export interface EntradaMenuVentas {
  title: string;
  url: string;
  icon: IconoModulo;
  desactivado: boolean;
}

/**
 * «Ventas» en el menú lateral (dueño, 10/12/2026): un desplegable con FactuGlass y ContaGlass dentro. Si hay contraseña
 * extra y no se ha escrito en esta sesión, al pulsarlo la pide; con ella, se despliegan los dos módulos. Se cierra solo
 * por inactividad (`useCierreAutomaticoVentas`) o con «Cerrar Ventas». Con el menú plegado (carril de iconos) los dos
 * módulos salen como iconos debajo del de «Ventas».
 */
export function MenuVentas({ items, colapsado, esActiva, renderPlano }: {
  items: EntradaMenuVentas[];
  colapsado: boolean;
  esActiva: (url: string) => boolean;
  /** La entrada normal del menú (la que usan los demás módulos), para el carril de iconos. */
  renderPlano: (item: EntradaMenuVentas) => ReactNode;
}) {
  const candado = useCandadoVentas();
  useCierreAutomaticoVentas();
  const dentro = items.some((i) => esActiva(i.url));
  const cerrado = !candado.cargando && candado.hayClave && !candado.abierto;
  const [desplegado, setDesplegado] = useState(dentro);
  const [pidiendo, setPidiendo] = useState(false);
  useEffect(() => {
    if (dentro) setDesplegado(true);
  }, [dentro]);

  const visible = desplegado && !cerrado && !candado.cargando;
  const conCandado = candado.hayClave && candado.abierto;
  const Icono = cerrado ? Lock : conCandado ? LockOpen : Store;
  const ayuda = cerrado ? "Ventas · pide contraseña" : "Ventas";

  const pulsar = () => {
    if (candado.cargando) return;
    if (cerrado) setPidiendo(true);
    else setDesplegado((v) => !v);
  };
  const cerrar = () => {
    setDesplegado(false);
    void bloquearCandado("manual");
  };

  return (
    <>
      <SidebarMenuItem>
        <SidebarMenuButton
          tooltip={ayuda}
          aria-label={cerrado ? "Ventas (pide contraseña)" : "Ventas"}
          aria-expanded={visible}
          aria-controls="menu-ventas"
          data-estado={cerrado ? "cerrado" : "abierto"}
          isActive={dentro && (colapsado || !visible)}
          className="rounded-lg gap-3"
          onClick={pulsar}
        >
          <Icono className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="truncate">Ventas</span>
          <ChevronDown aria-hidden="true" className={cn("ml-auto h-4 w-4 shrink-0 transition-transform group-data-[collapsible=icon]:hidden", visible && "rotate-180")} />
        </SidebarMenuButton>
        {visible && !colapsado && (
          <SidebarMenuSub id="menu-ventas">
            {items.map((item) => (
              <SidebarMenuSubItem key={item.url}>
                <SidebarMenuSubButton asChild isActive={esActiva(item.url)}>
                  <NavLink
                    to={item.url}
                    aria-label={item.desactivado ? `${item.title} (desactivado para el equipo)` : item.title}
                    data-desactivado={item.desactivado || undefined}
                    onMouseEnter={() => precargarSeccion(item.url)}
                    onTouchStart={() => precargarSeccion(item.url)}
                    onFocus={() => precargarSeccion(item.url)}
                    className={cn(item.desactivado && "text-sidebar-foreground/60")}
                  >
                    <item.icon aria-hidden="true" />
                    <span>{item.title}</span>
                  </NavLink>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
            {conCandado && (
              <SidebarMenuSubItem>
                <SidebarMenuSubButton asChild>
                  <button type="button" className="w-full text-left" onClick={cerrar}>
                    <Lock aria-hidden="true" />
                    <span>Cerrar Ventas</span>
                  </button>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            )}
          </SidebarMenuSub>
        )}
      </SidebarMenuItem>
      {visible && colapsado && items.map((item) => renderPlano(item))}
      {visible && colapsado && conCandado && (
        <SidebarMenuItem>
          <SidebarMenuButton tooltip="Cerrar Ventas" aria-label="Cerrar Ventas" className="rounded-lg gap-3" onClick={cerrar}>
            <Lock className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="truncate">Cerrar Ventas</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      )}
      <DialogoCandado
        abierto={pidiendo}
        onCambio={setPidiendo}
        onAbierto={() => {
          setPidiendo(false);
          setDesplegado(true);
        }}
      />
    </>
  );
}
