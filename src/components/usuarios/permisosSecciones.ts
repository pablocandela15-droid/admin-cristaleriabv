/**
 * Permisos por sección de la pantalla Usuarios: «Ver» y «Puede editar».
 *
 * Lógica compartida por el diálogo «Permisos» (ListaUsuarios), el alta
 * (InvitarUsuario) y los roles preconfigurados (ConfigurarRolesModal). Hasta el
 * 2026-10-01 las tres forzaban `can_edit: false` al cargar y en cada cambio: el
 * permiso de edición no se podía dar desde el panel y cualquier guardado borraba
 * el que se hubiera puesto por SQL.
 *
 * Reglas:
 *   - «Puede editar» solo se activa si la sección tiene «Ver», y quitar «Ver»
 *     quita también «Puede editar» (editar implica ver, como en el resto del panel).
 *   - Se muestra y se guarda el valor real; lo nuevo empieza sin edición.
 *   - Quién puede CONCEDER la edición no se decide aquí: solo un super admin
 *     (`puedeConcederEdicion` en los componentes; en la BD, la RLS de
 *     user_permissions solo deja escribir a super admins).
 */
import { SECTIONS, esSeccionSoloSuperAdmin, type AppRole, type SeccionSoloSuperAdmin } from "@/hooks/useUserRole";
import type { ManagedUser } from "@/hooks/useUsersManagement";

export interface PermisoSeccion {
  section_key: string;
  can_view: boolean;
  can_edit: boolean;
}

type Seccion = (typeof SECTIONS)[number];
/** Las que se dan desde Usuarios: todas menos las del Super Admin (Tráfico web y RRSS, 30/11/2026; Facturas, 09/12/2026). */
type SeccionConfigurable = Exclude<Seccion, { key: SeccionSoloSuperAdmin }>;

/**
 * Secciones que se configuran desde Usuarios. Desde el 06/11/2026 también
 * «usuarios» (antes iba por el rol admin): un solo interruptor, «Puede ver», que
 * deja consultar la lista en el admin panel; gestionarla es solo del super admin.
 * Desde el 30/11/2026 sin Tráfico web ni RRSS: son solo del super admin (SECCIONES_SOLO_SUPER_ADMIN).
 */
export const SECCIONES_CONFIGURABLES: SeccionConfigurable[] = SECTIONS.filter((s): s is SeccionConfigurable => !esSeccionSoloSuperAdmin(s.key));

/**
 * Qué desbloquea «Puede editar» en cada sección, tal como está HOY el panel. Si una sección empieza a
 * exigir edición (`useCanAccessSection(…, "edit")`), cambiar su texto aquí. Se muestra detrás de
 * «Editar: » (en las de un solo interruptor, detrás de su etiqueta, p. ej. «Puede ver: »).
 */
export const AYUDA_EDICION: Record<SeccionConfigurable["key"], string> = {
  dashboard: "sin efecto aquí: con «Ver» se entra en la portada del panel.",
  proyectos:
    "crear y cambiar proyectos y clientes, el presupuesto al cliente, las horas, los viajes y las facturas asignadas, y los ajustes de precios (mano de obra, desplazamiento, mínimo ×2). Con solo «Ver» se consultan proyectos, clientes, costes y beneficio.",
  ventas:
    "crear y cambiar clientes, artículos, presupuestos, albaranes y facturas, emitir facturas, apuntar cobros, cambiar los ajustes (datos de la empresa, IVA, series y formas de pago) e importar de Factusol. Con solo «Ver» se consultan los documentos y se sacan sus PDF.",
  contabilidad:
    "crear, cambiar y borrar asientos y cuentas, traer las facturas y los cobros de FactuGlass, puntear apuntes, cambiar los ajustes del enlace, cerrar y abrir ejercicios e importar de ContaSOL. Con solo «Ver» se consultan el diario, el mayor, los balances y los libros de IVA.",
  web_fotos:
    "subir, ordenar, ocultar y borrar las fotos de cada tipo de trabajo de la web, elegir las del inicio (★) y gestionar los otros books. Con solo «Ver» se consultan.",
  web_tarifas:
    "cambiar los precios de la calculadora de la web y sus opciones (añadir u ocultar formas, acabados, campos y categorías). Con solo «Ver» se consultan y se prueban.",
  web_contenido:
    "cambiar los textos de la web (datos del negocio, servicios y preguntas frecuentes) y sus imágenes, y subir fotos sueltas para ellas. Con solo «Ver» se consultan.",
  presupuestos:
    "nada más que «Ver»: los presupuestos de la web no se cambian, y pasarlos a proyecto pide «Editar» en Proyectos. Con solo «Ver» se consultan en Web › Presupuestos.",
  visitas:
    "apuntar, cambiar de hora y cancelar visitas, optimizar la ruta de un día, enviar las propuestas de cambio por WhatsApp, conectar Google Calendar y cambiar las franjas y duraciones. Con solo «Ver» se consultan la agenda y las propuestas.",
  newsletter:
    "crear y enviar newsletters (también la prueba y «Crear con IA»), guardar plantillas, añadir, importar, dar de baja y borrar suscriptores y cambiar los ajustes de envío. Con solo «Ver» se consultan los suscriptores, los envíos y las estadísticas, y se exportan.",
  usuarios:
    "consultar en el admin panel la lista de usuarios y sus permisos. Crear, borrar, bloquear y cambiar permisos es solo del super admin.",
};

/**
 * Secciones con UN solo interruptor (06/11/2026). Lo que habilita no se divide en ver/editar: se guarda
 * en can_view y can_edit queda siempre a false. En la tabla, el interruptor va en la columna «Ver» y la
 * de «Puede editar» queda vacía.
 */
export const SECCIONES_UN_INTERRUPTOR: Partial<Record<SeccionConfigurable["key"], { etiqueta: string }>> = {
  usuarios: { etiqueta: "Puede ver" },
};

/** Etiqueta del único interruptor de la sección («Puede subir»), o null si tiene «Ver» y «Puede editar». */
export function interruptorUnico(sectionKey: string): string | null {
  return SECCIONES_UN_INTERRUPTOR[sectionKey as SeccionConfigurable["key"]]?.etiqueta ?? null;
}

/**
 * Por qué el diálogo «Permisos» sale en solo lectura a quien no es super admin: la RLS de
 * user_permissions solo deja escribir a un super admin (cualquier otro guardado no hace nada).
 */
export const SOLO_SUPER_ADMIN_CAMBIA_PERMISOS = "Solo un super admin puede cambiar permisos.";

type PermisoGuardado = { section_key: string; can_view?: boolean | null; can_edit?: boolean | null };

/**
 * Estado editable de TODAS las secciones configurables a partir de lo guardado
 * (los permisos de un usuario o los de una plantilla). Conserva el can_edit real;
 * las secciones que no aparecen salen sin «Ver» ni «Puede editar».
 */
export function permisosParaEditar(origen: ReadonlyArray<PermisoGuardado>): PermisoSeccion[] {
  return SECCIONES_CONFIGURABLES.map((seccion) => {
    const guardado = origen.find((p) => p.section_key === seccion.key);
    const guardadoEditar = Boolean(guardado?.can_edit);
    // Un solo interruptor: lo que haya (can_view o can_edit) es «sí», y se guarda en can_view.
    const can_edit = interruptorUnico(seccion.key) ? false : guardadoEditar;
    return { section_key: seccion.key, can_view: Boolean(guardado?.can_view) || guardadoEditar, can_edit };
  });
}

/**
 * Secciones que no sirven sin «Ver» en otra (`{ dependiente: base }`). Al activar la dependiente se
 * activa también «Ver» en la base, y al quitar «Ver» en la base se quita también ella. Hoy, ninguna.
 */
export const NECESITA_VER: Readonly<Record<string, string>> = {};

/** Cambia «Ver» de una sección; al quitarlo se quita también «Puede editar». */
export function cambiarVer(permisos: PermisoSeccion[], sectionKey: string, ver: boolean): PermisoSeccion[] {
  const base = NECESITA_VER[sectionKey];
  const dependientes = Object.keys(NECESITA_VER).filter((k) => NECESITA_VER[k] === sectionKey);
  return permisos.map((p) => {
    if (p.section_key === sectionKey) return { ...p, can_view: ver, can_edit: ver && p.can_edit };
    if (ver && base && p.section_key === base) return { ...p, can_view: true };
    if (!ver && dependientes.includes(p.section_key)) return { ...p, can_view: false, can_edit: false };
    return p;
  });
}

/** Cambia «Puede editar» de una sección; sin «Ver» no se puede activar. */
export function cambiarEditar(permisos: PermisoSeccion[], sectionKey: string, editar: boolean): PermisoSeccion[] {
  const unico = interruptorUnico(sectionKey) !== null;
  return permisos.map((p) => (p.section_key === sectionKey ? { ...p, can_edit: editar && p.can_view && !unico } : p));
}

/** Los mismos permisos sin edición en ninguna sección (para quien no puede concederla). */
export function sinEdicion(permisos: PermisoSeccion[]): PermisoSeccion[] {
  return permisos.map((p) => (p.can_edit ? { ...p, can_edit: false } : p));
}

/**
 * Secciones que NO cuentan para decidir el rol por los permisos: el Dashboard («Editar»
 * no hace nada), «Facturas · Subida» y «Usuarios» (un solo interruptor cada una).
 */
const SECCIONES_FUERA_DEL_ROL = new Set(["dashboard", "facturas_subida", "usuarios"]);

/**
 * Rol base que corresponde a unos permisos (06/11/2026, «cuando cambias los permisos no se
 * actualiza bien el rol»). Antes el rol solo cambiaba al elegir un rol preconfigurado: al tocar los
 * permisos a mano, alguien que era «Admin» seguía saliendo como «Admin» con solo «Ver». Regla:
 *   - puede gestionar «Usuarios» → admin (la lista y la gestión del equipo exigen el rol admin en el
 *     panel, `useUsersManagement`; con «Usuarios» y otro rol, la pantalla saldría vacía);
 *   - edita en TODAS las secciones que cuentan (si hay alguna) → admin;
 *   - edita en alguna → manager;
 *   - solo ve (o nada) → staff.
 */
export function rolSegunPermisos(origen: ReadonlyArray<PermisoGuardado>): AppRole {
  const permisos = permisosParaEditar(origen);
  if (permisos.some((p) => p.section_key === "usuarios" && p.can_view)) return "admin";
  const cuentan = permisos.filter((p) => !SECCIONES_FUERA_DEL_ROL.has(p.section_key));
  if (cuentan.length > 0 && cuentan.every((p) => p.can_edit)) return "admin";
  if (permisos.some((p) => p.can_edit)) return "manager";
  return "staff";
}

/**
 * Rol que se guarda con unos permisos: el del rol preconfigurado elegido o, si se han
 * tocado a mano, el de un preconfigurado con esos mismos permisos; si no hay ninguno,
 * el que sale de `rolSegunPermisos`.
 */
export function rolAlGuardar(
  permisos: ReadonlyArray<PermisoGuardado>,
  presets: ReadonlyArray<{ id: string; base_role: AppRole; permissions: ReadonlyArray<PermisoGuardado> }>,
  presetElegido: string | null,
): AppRole {
  const elegido = presetElegido ? presets.find((p) => p.id === presetElegido) : undefined;
  if (elegido) return elegido.base_role;
  const igual = presets.find((p) => mismosPermisos(permisos, p.permissions));
  return igual ? igual.base_role : rolSegunPermisos(permisos);
}

/** Nombre legible de un rol base. */
export const NOMBRE_ROL: Record<AppRole, string> = { admin: "Admin", manager: "Manager", staff: "Staff" };

/** ¿Coinciden «Ver» y «Puede editar» en todas las secciones configurables? */
export function mismosPermisos(a: ReadonlyArray<PermisoGuardado>, b: ReadonlyArray<PermisoGuardado>): boolean {
  const pb = permisosParaEditar(b);
  return permisosParaEditar(a).every(
    (p, i) => p.can_view === pb[i].can_view && p.can_edit === pb[i].can_edit,
  );
}

export type DatosPermisos = Pick<ManagedUser, "is_super_admin" | "role" | "permissions">;

/**
 * «Ver» y «Editar» de cada sección, más la fila de Usuarios (va por rol, no por permisos).
 * Las de un solo interruptor llevan `unInterruptor` («Puede subir») y su valor en `ver`
 * (y el mismo en `editar`, para quien solo mire esos dos).
 */
export function seccionesConPermisos(user: DatosPermisos): Array<{
  key: string;
  label: string;
  ayuda: string;
  ver: boolean;
  editar: boolean;
  unInterruptor?: string;
}> {
  const permisos = permisosParaEditar(user.permissions);
  return [
    ...SECCIONES_CONFIGURABLES.map((seccion) => {
      const permiso = permisos.find(p => p.section_key === seccion.key);
      const unico = interruptorUnico(seccion.key);
      if (unico) {
        const si = user.is_super_admin || Boolean(permiso?.can_view);
        return { key: seccion.key, label: seccion.label, ayuda: `${unico}: ${AYUDA_EDICION[seccion.key]}`, ver: si, editar: si, unInterruptor: unico };
      }
      return {
        key: seccion.key,
        label: seccion.label,
        ayuda: `Editar: ${AYUDA_EDICION[seccion.key]}`,
        ver: user.is_super_admin || Boolean(permiso?.can_view),
        editar: user.is_super_admin || Boolean(permiso?.can_edit),
      };
    }),
  ];
}
