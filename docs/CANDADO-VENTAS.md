# Candado de «Ventas» (contraseña extra de FactuGlass y ContaGlass)

Pedido por el dueño el 10/12/2026: FactuGlass y ContaGlass van detrás de «Ventas», que pide una **contraseña extra**; se **cierra solo** al rato de no usarse y queda **registro** de quién entra.

## Cómo se usa

- **Escondido tras el logotipo (dueño, 14/12/2026).** Ni FactuGlass, ni ContaGlass, ni «Ventas» salen en el menú lateral: se entra pulsando la cúpula de la cabecera del menú (al lado de «Admin Panel»), que no tiene aspecto de botón. Cerrado, sale un diálogo con la contraseña; con la buena, otra ventana para elegir FactuGlass o ContaGlass, con «Cerrar Ventas» debajo. Abierto, el logotipo lleva directo a elegir. Con el menú plegado (carril de iconos) la cúpula no se ve: hay que desplegarlo. Quien no tiene permiso de ninguno de los dos ve la cúpula, pero no hace nada. Del 10 al 14/12/2026 «Ventas» era un desplegable del menú. Escribir la dirección (`/ventas`, `/contabilidad`) con el candado cerrado enseña el mismo formulario en vez de la página. Cerrado, ni el diálogo ni esa página nombran los módulos (dueño, 12/12/2026): dicen «Ventas está cerrado» y «Pide una contraseña extra. Se cierra solo al rato de no usarse.».
- **Una sola contraseña** para los dos módulos. La pone, cambia o quita el super admin en **FactuGlass › Ajustes** o **ContaGlass › Ajustes**, apartado «Seguridad de Ventas» (es el mismo apartado en los dos). Puede llevar cualquier carácter y tener el largo que se quiera (hasta 1000 caracteres; las de más de 72 bytes se resumen con SHA-256 antes de bcrypt para que cuenten enteras), sin mínimo: cuanto más corta, más fácil de adivinar, aunque cinco fallos seguidos bloquean un cuarto de hora. Para cambiarla o quitarla hay que escribir la actual. Al cambiarla, las demás sesiones tienen que escribir la nueva.
- **Vale para un inicio de sesión.** Otro dispositivo, otro navegador o volver a iniciar sesión la piden otra vez. También el super admin.
- **Cierre automático.** A los minutos sin usar el panel que se elijan en ese apartado (15 por defecto; entre 2 y 240 en la base) y, como mucho, a las 12 horas de abrirlo.
- **Cinco fallos seguidos** en un cuarto de hora dejan a ese usuario esperando.
- **Sin contraseña puesta** el logotipo lleva directo a elegir, sin pedir nada ni ofrecer «Cerrar Ventas».
- **Si se olvida:** no se puede leer (solo se guarda su huella bcrypt). Se borra desde la base de datos con `update private.candado_ventas set hash = null where id = 1;` y se pone otra en el panel.

## Registro de accesos

En el mismo apartado (solo super admin): quién abre y cierra «Ventas», contraseñas incorrectas, bloqueos por fallar cinco veces, cierres automáticos, exportaciones (PDF de FactuGlass y CSV de ContaGlass) y cambios de la contraseña o de los minutos; con usuario, hora e IP. Los cambios en los datos (facturas, asientos, clientes…) siguen en Super Admin › Auditoría, como los de cualquier otro módulo.

Límite conocido: un cierre automático solo queda apuntado si el navegador sigue abierto para avisar; si se cerró el navegador, la sesión caduca igual en la base pero sin apunte.

## Cómo está hecho

- **Base de datos** (`supabase/migrations/20261210300000_candado_ventas.sql`): tablas `private.candado_ventas` (huella y minutos), `private.candado_desbloqueos` (sesiones con «Ventas» abierto) y `private.candado_accesos` (registro), sin acceso desde el panel. `has_section_permission()` niega `ventas` y `contabilidad` a todo el mundo (super admin incluido) mientras `private.candado_abierto()` sea falso para la sesión del JWT: así se cierran de golpe la RLS de todas las tablas `ventas_*` y `conta_*` y sus funciones. Funciones del panel: `candado_estado`, `candado_desbloquear`, `candado_bloquear`, `candado_latido`, `candado_poner_clave`, `candado_ajustar`, `candado_anotar_exportacion` y `candado_accesos`.
- **Ojo con safeupdate:** en Supabase las peticiones del panel la llevan cargada y rechaza un `DELETE` o `UPDATE` sin `WHERE` también dentro de las funciones («DELETE requires a WHERE clause», lo que impedía poner la contraseña hasta la migración `20261211100000_candado_clave_libre.sql`). PGlite no la tiene: `scripts/test-candado-ventas.mjs` revisa el texto de las funciones `candado_*`, `ventas_*` y `conta_*`.
- **No cierra `clientes`**: la tabla la comparten Proyectos y Presupuestos.
- **Tampoco tapa Super Admin › Auditoría**: el super admin sigue viendo allí, sin la contraseña extra, los cambios hechos en las tablas de los dos módulos (con sus valores de antes y después).
- **Panel:** `src/lib/candadoVentas.ts` (estado compartido y llamadas), `src/hooks/useCierreAutomaticoVentas.ts` (lo monta `AppSidebar`; actividad, latido cada 30 s como mucho y cierre por inactividad; si otra pestaña sigue en uso, no cierra; una importación de Factusol o ContaSOL en marcha cuenta como actividad, `avisarActividadVentas`), `src/components/candado/` (`MenuVentas` con `LogoVentas`, `DialogoCandado`, `FormularioCandado`, `CandadoVentas` como puerta de las dos páginas, que además vacía sus datos en memoria, y `SeguridadVentas`).
- **Pruebas:** `scripts/test-candado-ventas.mjs` (base de datos, dentro de `npm run test:nucleo:db`) y `src/components/candado/__tests__/`.
