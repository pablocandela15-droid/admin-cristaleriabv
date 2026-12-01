import { auditDeniedAccess } from "@/lib/audit-access";
import { useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useUserRole, SectionKey } from "@/hooks/useUserRole";
import { useSuperAdmin } from "@/hooks/useSuperAdmin";
import { useAdminFeatureToggles } from "@/hooks/useAdminFeatureToggles";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { esEntradaAlPanel, rutaDeInicio } from "@/lib/seccionInicio";
import { destinoPermitido, moduloActivo, moduloDeRuta } from "@/lib/modulosPanel";

interface ProtectedRouteProps {
  children: React.ReactNode;
  /** Sección necesaria; con una lista basta con poder ver CUALQUIERA de ellas. */
  requiredSection?: SectionKey | SectionKey[];
}

// Mapeo de rutas a secciones
const ROUTE_TO_SECTION: Record<string, SectionKey | SectionKey[]> = {
  "/dashboard": "dashboard",
  "/": "dashboard",
  // Con solo «Facturas · Subida» se entra a la pestaña Cargar.
  "/proyectos": "proyectos",
  "/facturas": ["facturas", "facturas_subida"],
  // Una pestaña por sección (Fotos, Tarifas, Contenido): con ver una se entra.
  "/web": ["web_fotos", "web_tarifas", "web_contenido"],
  "/presupuestos": "presupuestos",
  "/newsletter": "newsletter",
  "/visitas": "visitas",
  "/usuarios": "usuarios",
};
// Las páginas de /super-admin/* no tienen ruta aquí: las protege SuperAdminRoute.

// Destino al rechazar: la primera sección que el usuario sí puede ver, en el
// orden del menú. Antes se mandaba siempre a /dashboard, y quien no tenía
// permiso de dashboard (p. ej. solo Usuarios) entraba en un bucle de
// redirecciones infinito y no podía entrar al panel (10/10/2026). Desde el
// 14/11/2026 sale del catálogo de módulos (`destinoPermitido`) y se salta los
// módulos desactivados en Control del Panel (si no, volvería a rebotar).

/**
 * Pantallas por las que se entra al panel (Auth lleva a /dashboard). Quien no tiene Dashboard pasa a su
 * sección sin que cuente como acceso denegado: no lo ha intentado, es la puerta de entrada.
 */
const RUTAS_ENTRADA = new Set(["/", "/dashboard"]);

export const ProtectedRoute = ({ children, requiredSection }: ProtectedRouteProps) => {
  const { user, loading: authLoading } = useAuth();
  const { isAdmin, permissions, loading: roleLoading, verificado: rolVerificado = true, seccionInicio } = useUserRole();
  const { isSuperAdmin, loading: superAdminLoading, verificado: superVerificado = true } = useSuperAdmin();
  // Módulos apagados en Control del Panel (14/11/2026): capa por encima de los permisos. Mientras no se sabe
  // (lectura en curso, sin red) se deja pasar, como con los permisos recordados: no se echa a nadie a ciegas.
  const { isEnabled, loading: togglesLoading } = useAdminFeatureToggles();
  // Rol y permisos pueden venir de lo recordado en el dispositivo (09/11/2026, `lib/cachePermisos.ts`):
  // sirven para DEJAR PASAR al momento, pero no para echar a nadie hasta confirmarlos con el servidor
  // (un permiso recién dado no estaría en la copia).
  const verificado = rolVerificado && superVerificado;
  const navigate = useNavigate();
  const location = useLocation();

  const denegado = useRef<string | null>(null);
  // Entrada (location.key) en la que ya se avisó de que el módulo está desactivado: un aviso por intento.
  const avisadoDesactivado = useRef<string | null>(null);
  // Entrada (location.key) en la que ya se decidió, con datos del servidor, quedarse: no se vuelve a mirar.
  const inicioDecidido = useRef<string | null>(null);
  const loading = authLoading || roleLoading || superAdminLoading;

  // Sección de inicio (11/11/2026, petición del dueño: «qué pestaña se le va a abrir por defecto cuando
  // inician sesión»): al entrar, la elegida si puede verla (null = lo de siempre). Sin saberla aún (sin
  // copia en el dispositivo ni respuesta del servidor) se espera a la lectura. El marco del panel
  // (`requiredSection={[]}`, solo sesión) no decide: lo hace la página.
  const esMarco = Array.isArray(requiredSection) && requiredSection.length === 0;
  const enEntrada = !esMarco && esEntradaAlPanel(location.pathname, location.state) && inicioDecidido.current !== location.key;
  const esperandoInicio = enEntrada && seccionInicio === undefined && !verificado;
  // ¿Está apagado (y se sabe) el módulo de esta ruta? El super admin entra igual. El marco no decide.
  const apagadoParaEquipo = (ruta: string) => {
    if (isSuperAdmin || togglesLoading) return null;
    const modulo = moduloDeRuta(ruta);
    return modulo && !moduloActivo(modulo, isEnabled) ? modulo : null;
  };
  const moduloApagado = esMarco ? null : apagadoParaEquipo(location.pathname);
  const inicioElegido = enEntrada && !esperandoInicio ? rutaDeInicio(seccionInicio, permissions, isSuperAdmin) : null;
  // Una sección de inicio desactivada no se abre: lo de siempre.
  const destinoInicio = inicioElegido && !apagadoParaEquipo(inicioElegido) ? inicioElegido : null;
  const vaAlInicio = destinoInicio !== null && destinoInicio !== location.pathname;

  useEffect(() => {
    if (!loading && !user) {
      navigate("/auth");
    }
  }, [user, loading, navigate]);

  // Verificar permisos de sección
  useEffect(() => {
    if (loading || !user) return;

    // Al entrar, la sección de inicio del usuario manda (también sobre «lo de siempre» de abajo).
    if (enEntrada) {
      if (esperandoInicio) return;
      if (vaAlInicio && destinoInicio) {
        inicioDecidido.current = location.key;
        navigate(destinoInicio, { replace: true });
        return;
      }
      // Con lo recordado en el dispositivo aún puede cambiar al llegar lo del servidor.
      if (verificado) inicioDecidido.current = location.key;
    }

    const required = requiredSection ?? ROUTE_TO_SECTION[location.pathname];
    const sectionKeys = Array.isArray(required) ? required : required ? [required] : [];

    // Los super admins tienen acceso a todo, pase lo que pase en la tabla de
    // permisos (2026-09-26), y también a los módulos desactivados para el equipo
    // (14/11/2026). Ser "admin" ya no basta: un admin ahora solo ve lo que le
    // marquen sus permisos.
    if (isSuperAdmin) return;

    const rechazar = () => {
      const key = `${user.id}:${location.key}`;
      if (denegado.current !== key && !RUTAS_ENTRADA.has(location.pathname)) {
        denegado.current = key;
        void auditDeniedAccess(location.pathname);
      }
      // /ayuda no exige permisos ni se puede apagar: nunca rebota.
      navigate(destinoPermitido(permissions, isEnabled, location.pathname), { replace: true });
    };
    // «Usuarios» se configura por permisos como las demás (06/11/2026; antes, rol admin).

    // Verificar permiso de visualización (basta con una de las secciones; cada
    // pestaña vuelve a comprobar la suya). Ruta sin secciones (Ayuda, Avisos…): sin permiso que mirar.
    const puedeVer = sectionKeys.length === 0 || sectionKeys.some(
      (key) => permissions.find((p) => p.section_key === key)?.can_view,
    );
    if (!puedeVer) {
      if (verificado) rechazar();
      return;
    }

    // Módulo desactivado en Control del Panel: al Dashboard (o a la primera sección que pueda ver), con aviso.
    if (moduloApagado) {
      if (avisadoDesactivado.current !== location.key) {
        avisadoDesactivado.current = location.key;
        toast.info(`«${moduloApagado.nombre}» está desactivado`, {
          description: "El administrador lo ha desactivado en el panel. Te llevamos a otra sección.",
        });
      }
      navigate(destinoPermitido(permissions, isEnabled, location.pathname), { replace: true });
    }
  }, [user, loading, verificado, isAdmin, isSuperAdmin, permissions, location.pathname, location.key, requiredSection, navigate, enEntrada, esperandoInicio, vaAlInicio, destinoInicio, moduloApagado, isEnabled]);

  if (loading || esperandoInicio || vaAlInicio) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    return null;
  }

  const required = requiredSection ?? ROUTE_TO_SECTION[location.pathname];
  const keys = Array.isArray(required) ? required : required ? [required] : [];
  if (!isSuperAdmin && keys.length && !keys.some(key => permissions.some(p => p.section_key === key && p.can_view))) {
    // Sin permiso según lo recordado: se espera a la lectura del servidor antes de decidir.
    return verificado ? null : (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }
  // Módulo desactivado: no se pinta mientras se lleva a otra sección.
  if (moduloApagado) return null;
  return <>{children}</>;
};
