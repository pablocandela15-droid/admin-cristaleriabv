/**
 * Dónde vive Facturas (Compras, Cargar y Correo y Drive). Desde el 09/12/2026 es solo del super admin
 * (petición del dueño: «Quita lo de la info de facturas, el chatbot de facturas y lo del correo y muévelo al
 * superadmin»): /super-admin/facturas. La dirección vieja /facturas redirige aquí conservando la consulta.
 */
export const RUTA_FACTURAS = "/super-admin/facturas";

/** «Ver» de un documento: lo abre en Compras › Documentos. */
export const rutaDocumentoFactura = (id: number | string) => `${RUTA_FACTURAS}?tab=compras&modo=documentos&doc=${id}`;
