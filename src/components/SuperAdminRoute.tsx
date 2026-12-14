import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useSuperAdmin } from "@/hooks/useSuperAdmin";
import { auditDeniedAccess } from "@/lib/audit-access";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

interface SuperAdminRouteProps {
  children: React.ReactNode;
}

/**
 * Protege las páginas de /super-admin/*. Desde el 14/12/2026 no hay un login propio de Super Admin:
 * sin sesión se va al login del panel (/auth), y con una sesión que no es de super admin, al panel.
 */
export const SuperAdminRoute = ({ children }: SuperAdminRouteProps) => {
  const { user, loading: authLoading } = useAuth();
  const { isSuperAdmin, loading: superAdminLoading } = useSuperAdmin();
  const navigate = useNavigate();
  const location = useLocation();
  const denegado = useRef<string | null>(null);

  const loading = authLoading || superAdminLoading;

  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate("/auth", { replace: true });
      return;
    }
    if (!isSuperAdmin) {
      if (denegado.current !== user.id) {
        denegado.current = user.id;
        void auditDeniedAccess(location.pathname);
        toast.error("Esta zona es solo para Super Administradores");
      }
      navigate("/", { replace: true });
    }
  }, [user, isSuperAdmin, loading, navigate, location.pathname]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user || !isSuperAdmin) {
    return null;
  }

  return <>{children}</>;
};
