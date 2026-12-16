import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Copy, Download, Eye, FileText, Lock, Plus, Trash2, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { confirmar } from "@/components/ui/confirmar";
import { Campo, Selector, leerNumero } from "@/components/proyectos/comunes";
import {
  buscarArticulos, buscarClientes, leerCliente, useBorrarDocumento, useCambiarDocumento, useConfigVentas, useConvertir, useDocumento, useEmitirFactura, useFormasPago,
  useGuardarDocumento, useRectificar, type DocumentoGuardar, type DocumentoLista,
} from "@/hooks/useVentas";
import { calcularTotales, cantidad, euros, fechaCorta, hoy, importe, importeLinea, ivaDeTipo, vencimientosDe } from "@/lib/ventas/calculos";
import { abrirPdfDocumento, descargarPdfDocumento, nombreArchivo } from "@/lib/ventas/pdfDocumento";
import { anotarExportacionVentas } from "@/lib/candadoVentas";
import {
  CONFIG_VENTAS_POR_DEFECTO, ESTADOS, NOMBRE_TIPO, REGIMENES_IVA, documentoAbierto, numeroDocumento, type Articulo, type ClienteVentas, type DocumentoVenta,
  type LineaVenta, type RegimenIva, type TipoDocumento,
} from "@/lib/ventas/tipos";
import { cn } from "@/lib/utils";
import { DialogoClienteVentas } from "./ClientesVentas";
import { CobrosDocumento } from "./CobrosDocumento";
import { EnlaceContaGlass } from "./EnlaceContaGlass";
import { BuscadorConLista, EtiquetaCobro, EtiquetaEstado, Etiqueta } from "./comunes";
import { CABECERA_FIJA } from "@/components/ui/table";

// ---------------------------------------------------------------------------
// Ficha de un presupuesto, un albarán o una factura: cliente, líneas con sus totales al momento, cobros y lo que se
// puede hacer con él (emitir, pasar a albarán o factura, rectificar, PDF). Lo emitido y lo que llegó de Factusol se
// ve pero no se cambia: la base tampoco lo dejaría.
// ---------------------------------------------------------------------------

interface LineaForm {
  clave: string;
  articulo_id: string | null;
  codigo: string;
  descripcion: string;
  cantidad: string;
  alto: string;
  ancho: string;
  precio: string;
  dto1: string;
  dto2: number;
  dto3: number;
  iva_pct: number;
  coste: number;
}

interface Formulario {
  fecha: string;
  serie: string;
  estado: string;
  cliente_id: string | null;
  cliente_nombre: string;
  cliente_nif: string;
  cliente_direccion: string;
  cliente_cp: string;
  cliente_poblacion: string;
  cliente_provincia: string;
  cliente_pais: string;
  cliente_telefono: string;
  cliente_email: string;
  regimen_iva: RegimenIva;
  recargo_equivalencia: boolean;
  descuento_pct: string;
  pronto_pago_pct: string;
  retencion_pct: string;
  forma_pago_id: string;
  referencia: string;
  observaciones: string;
  notas_privadas: string;
  validez_dias: string;
  motivo_rectificacion: string;
  proyecto_id: string | null;
  lineas: LineaForm[];
}

let contador = 0;
const claveNueva = () => `l${++contador}`;
const n = (v: number | null | undefined) => (v ? String(v).replace(".", ",") : "");

const lineaVacia = (iva: number): LineaForm => ({ clave: claveNueva(), articulo_id: null, codigo: "", descripcion: "", cantidad: "1", alto: "", ancho: "", precio: "",
  dto1: "", dto2: 0, dto3: 0, iva_pct: iva, coste: 0 });

function formularioDe(d: DocumentoVenta | null, lineas: LineaVenta[], tipo: TipoDocumento, validez: number): Formulario {
  return {
    fecha: d?.fecha ?? hoy(), serie: d?.serie ?? "", estado: d?.estado ?? (tipo === "factura" ? "borrador" : "pendiente"),
    cliente_id: d?.cliente_id ?? null, cliente_nombre: d?.cliente_nombre ?? "", cliente_nif: d?.cliente_nif ?? "", cliente_direccion: d?.cliente_direccion ?? "",
    cliente_cp: d?.cliente_cp ?? "", cliente_poblacion: d?.cliente_poblacion ?? "", cliente_provincia: d?.cliente_provincia ?? "", cliente_pais: d?.cliente_pais ?? "",
    cliente_telefono: d?.cliente_telefono ?? "", cliente_email: d?.cliente_email ?? "", regimen_iva: d?.regimen_iva ?? "general",
    recargo_equivalencia: d?.recargo_equivalencia ?? false, descuento_pct: n(d?.descuento_pct), pronto_pago_pct: n(d?.pronto_pago_pct), retencion_pct: n(d?.retencion_pct),
    forma_pago_id: d?.forma_pago_id ?? "", referencia: d?.referencia ?? "", observaciones: d?.observaciones ?? "", notas_privadas: d?.notas_privadas ?? "",
    validez_dias: tipo === "presupuesto" ? String(d?.validez_dias ?? validez) : "", motivo_rectificacion: d?.motivo_rectificacion ?? "", proyecto_id: d?.proyecto_id ?? null,
    lineas: lineas.map((l) => ({ clave: claveNueva(), articulo_id: l.articulo_id, codigo: l.codigo ?? "", descripcion: l.descripcion, cantidad: String(l.cantidad).replace(".", ","),
      alto: n(l.alto), ancho: n(l.ancho), precio: String(l.precio).replace(".", ","), dto1: n(l.dto1), dto2: l.dto2, dto3: l.dto3, iva_pct: l.iva_pct, coste: l.coste })),
  };
}

/** Lo que se compara para saber si hay cambios sin guardar (sin las claves internas de las líneas). */
const huella = (f: Formulario) => JSON.stringify({ ...f, lineas: f.lineas.map(({ clave: _c, ...l }) => l) });

export function EditorDocumento({ id, tipoNuevo, puedeEditar, onCerrar, onAbrir }: {
  /** null = documento nuevo del tipo `tipoNuevo`. */
  id: string | null; tipoNuevo: TipoDocumento; puedeEditar: boolean; onCerrar: () => void; onAbrir: (id: string) => void;
}) {
  const { data: completo, isLoading, error } = useDocumento(id);
  const { data: configLeida } = useConfigVentas();
  const config = configLeida ?? CONFIG_VENTAS_POR_DEFECTO;
  const { data: formas = [] } = useFormasPago();
  const guardar = useGuardarDocumento();
  const borrar = useBorrarDocumento();
  const cambiar = useCambiarDocumento();
  const emitir = useEmitirFactura();
  const convertir = useConvertir();
  const rectificar = useRectificar();

  const d = completo?.documento ?? null;
  const tipo = d?.tipo ?? tipoNuevo;
  const nombre = NOMBRE_TIPO[tipo];
  const abierto = puedeEditar && (!d || documentoAbierto(d));
  /** Factura en borrador: sin número hasta emitirla. Las emitidas (del panel o de Factusol) se editan sin emitirse otra vez. */
  const borrador = tipo === "factura" && (!d || d.estado === "borrador");
  const [f, setF] = useState<Formulario>(() => formularioDe(null, [], tipoNuevo, config.validez_presupuesto_dias));
  const inicial = useRef(huella(f));
  const [clienteNuevo, setClienteNuevo] = useState<string | null>(null);
  const [datosCliente, setDatosCliente] = useState(false);
  const [medidas, setMedidas] = useState(false);
  // PDF sin precios de las líneas y/o sin el total (albaranes) o sin observaciones (albaranes y facturas). Solo afecta al PDF, no se guarda.
  const [pdfSinPrecios, setPdfSinPrecios] = useState(false);
  const [pdfSinTotal, setPdfSinTotal] = useState(false);
  const [pdfSinObservaciones, setPdfSinObservaciones] = useState(false);
  // Presupuestos: logotipo y datos de la empresa en el PDF, apagado por defecto.
  const [pdfConMembrete, setPdfConMembrete] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  /** Texto del motivo mientras se pregunta para rectificar; null = no se está preguntando. */
  const [motivo, setMotivo] = useState<string | null>(null);

  // Al cargar (o recargar tras guardar) el documento, el formulario parte de lo guardado.
  const version = d ? `${d.id}|${d.actualizado_en}` : `nuevo|${tipoNuevo}`;
  useEffect(() => {
    const nuevo = formularioDe(d, completo?.lineas ?? [], tipo, config.validez_presupuesto_dias);
    if (!d && nuevo.lineas.length === 0) nuevo.lineas = [lineaVacia(config.iva_general)];
    setF(nuevo);
    inicial.current = huella(nuevo);
    setMedidas((completo?.lineas ?? []).some((l) => l.alto || l.ancho));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al cambiar de documento o de versión guardada
  }, [version]);

  const sucio = abierto && huella(f) !== inicial.current;
  const set = <K extends keyof Formulario>(k: K, v: Formulario[K]) => setF((x) => ({ ...x, [k]: v }));
  const setLinea = (clave: string, cambios: Partial<LineaForm>) => setF((x) => ({ ...x, lineas: x.lineas.map((l) => (l.clave === clave ? { ...l, ...cambios } : l)) }));

  const lineasCalculo = useMemo(() => f.lineas.map((l) => ({ cantidad: leerNumero(l.cantidad), precio: leerNumero(l.precio), dto1: leerNumero(l.dto1), dto2: l.dto2,
    dto3: l.dto3, iva_pct: l.iva_pct })), [f.lineas]);
  const opciones = { regimen_iva: f.regimen_iva, recargo_equivalencia: f.recargo_equivalencia, descuento_pct: leerNumero(f.descuento_pct),
    pronto_pago_pct: leerNumero(f.pronto_pago_pct), retencion_pct: leerNumero(f.retencion_pct) };
  // Lo cerrado enseña los totales guardados (los de Factusol no se recalculan).
  const totales = abierto || !d ? calcularTotales(lineasCalculo, opciones, config)
    : { neto: d.neto, base_imponible: d.base_imponible, cuota_iva: d.cuota_iva, cuota_recargo: d.cuota_recargo, retencion_importe: d.retencion_importe, total: d.total, desglose: d.desglose };
  const formaPago = formas.find((x) => x.id === f.forma_pago_id) ?? null;
  const tiposIva = [...new Set([config.iva_general, config.iva_reducido, config.iva_superreducido, 0, ...f.lineas.map((l) => l.iva_pct)])].sort((a, b) => b - a);

  // ── Cliente ───────────────────────────────────────────────────────────────
  function ponerCliente(c: ClienteVentas) {
    setF((x) => ({
      ...x, cliente_id: c.id, cliente_nombre: c.nombre, cliente_nif: c.nif ?? "", cliente_direccion: c.direccion ?? "", cliente_cp: c.cp ?? "",
      cliente_poblacion: c.poblacion ?? "", cliente_provincia: c.provincia ?? "", cliente_pais: c.pais ?? "", cliente_telefono: c.telefono ?? c.movil ?? "",
      cliente_email: c.email ?? "", regimen_iva: c.regimen_iva, recargo_equivalencia: c.recargo_equivalencia, descuento_pct: n(c.descuento_pct),
      retencion_pct: n(c.retencion_pct), forma_pago_id: c.forma_pago_id ?? x.forma_pago_id,
    }));
  }

  // ── Líneas ────────────────────────────────────────────────────────────────
  function anadirArticulo(a: Articulo) {
    const nueva: LineaForm = { ...lineaVacia(ivaDeTipo(a.iva_tipo, config)), articulo_id: a.id, codigo: a.codigo, descripcion: a.descripcion_larga?.trim() || a.descripcion,
      precio: String(a.precio).replace(".", ","), coste: a.coste };
    setF((x) => {
      // Si la última línea está en blanco, el artículo la ocupa.
      const ultima = x.lineas[x.lineas.length - 1];
      const enBlanco = ultima && !ultima.descripcion.trim() && !ultima.precio.trim() && !ultima.codigo;
      return { ...x, lineas: enBlanco ? [...x.lineas.slice(0, -1), nueva] : [...x.lineas, nueva] };
    });
  }
  const mover = (i: number, salto: number) => setF((x) => {
    const j = i + salto;
    if (j < 0 || j >= x.lineas.length) return x;
    const l = [...x.lineas];
    [l[i], l[j]] = [l[j], l[i]];
    return { ...x, lineas: l };
  });

  // ── Guardar y acciones ────────────────────────────────────────────────────
  function cargaParaGuardar(): DocumentoGuardar | null {
    if (!f.cliente_nombre.trim()) { toast.error("Elige el cliente o escribe su nombre."); return null; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.fecha)) { toast.error("Pon la fecha del documento."); return null; }
    for (const k of ["descuento_pct", "pronto_pago_pct", "retencion_pct"] as const) {
      const v = leerNumero(f[k]);
      if (v < 0 || v > 100) { toast.error("Los porcentajes van de 0 a 100."); return null; }
    }
    const lineas = f.lineas.filter((l) => l.descripcion.trim() || leerNumero(l.precio) !== 0 || l.codigo);
    for (const l of lineas) {
      const dto = leerNumero(l.dto1);
      if (dto < 0 || dto > 100) { toast.error("El descuento de una línea va de 0 a 100 %."); return null; }
    }
    const o = (v: string) => v.trim() || null;
    const validez = Math.round(leerNumero(f.validez_dias));
    return {
      tipo, serie: f.serie.trim().toUpperCase() || undefined, fecha: f.fecha, estado: tipo === "presupuesto" ? f.estado : undefined,
      cliente_id: f.cliente_id, cliente_nombre: f.cliente_nombre.trim(), cliente_nif: o(f.cliente_nif), cliente_direccion: o(f.cliente_direccion), cliente_cp: o(f.cliente_cp),
      cliente_poblacion: o(f.cliente_poblacion), cliente_provincia: o(f.cliente_provincia), cliente_pais: o(f.cliente_pais), cliente_telefono: o(f.cliente_telefono),
      cliente_email: o(f.cliente_email), regimen_iva: f.regimen_iva, recargo_equivalencia: f.recargo_equivalencia, descuento_pct: leerNumero(f.descuento_pct),
      pronto_pago_pct: leerNumero(f.pronto_pago_pct), retencion_pct: leerNumero(f.retencion_pct), forma_pago_id: f.forma_pago_id || null,
      vencimientos: vencimientosAlGuardar(), referencia: o(f.referencia), observaciones: o(f.observaciones), notas_privadas: o(f.notas_privadas),
      validez_dias: tipo === "presupuesto" && validez >= 1 && validez <= 365 ? validez : null, motivo_rectificacion: o(f.motivo_rectificacion), proyecto_id: f.proyecto_id,
      lineas: lineas.map((l) => ({ articulo_id: l.articulo_id, codigo: o(l.codigo), descripcion: l.descripcion.trim(), cantidad: leerNumero(l.cantidad),
        alto: leerNumero(l.alto) || null, ancho: leerNumero(l.ancho) || null, precio: leerNumero(l.precio), dto1: leerNumero(l.dto1), dto2: l.dto2, dto3: l.dto3,
        iva_pct: l.iva_pct, coste: l.coste })),
    };
  }

  /**
   * Los de un borrador se calculan al emitirlo (con su fecha y su total definitivos). Una factura emitida ya los tiene:
   * se rehacen con el total nuevo y la forma de pago (si no tiene días, se dejan los que tenía).
   */
  function vencimientosAlGuardar() {
    if (tipo !== "factura" || borrador || !d?.vencimientos.length) return [];
    return formaPago && formaPago.dias.length > 0 ? vencimientosDe(totales.total, f.fecha, formaPago.dias) : d.vencimientos;
  }

  /** Guarda si hace falta y devuelve el id (null si no se pudo). */
  async function guardarDocumento(avisar = true): Promise<string | null> {
    if (d && !sucio) return d.id;
    const carga = cargaParaGuardar();
    if (!carga) return null;
    try {
      const nuevoId = await guardar.mutateAsync({ id: d?.id ?? null, documento: carga });
      inicial.current = huella(f);
      if (avisar) toast.success(d ? "Guardado." : `${nombre.uno} guardad${tipo === "factura" ? "a" : "o"}.`);
      if (!d) onAbrir(nuevoId);
      return nuevoId;
    } catch (e) {
      toast.error((e as Error).message);
      return null;
    }
  }

  const con = async (accion: () => Promise<void>) => {
    setOcupado(true);
    try {
      await accion();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  const emitirFactura = () => con(async () => {
    const idGuardado = await guardarDocumento(false);
    if (!idGuardado) return;
    if (!(await confirmar({
      titulo: "Emitir la factura",
      descripcion: `Recibirá el siguiente número de la serie ${f.serie || config.serie_factura} con fecha ${fechaCorta(f.fecha)} y un total de ${euros(totales.total)}. Una factura emitida ya no se puede cambiar ni borrar: se corrige con una rectificativa.`,
      accion: "Emitir", destructiva: false,
    }))) return;
    const emitida = await emitir.mutateAsync({ id: idGuardado, fecha: f.fecha });
    toast.success(`Factura ${numeroDocumento(emitida)} emitida.`);
  });

  const pasarA = (destino: "albaran" | "factura") => con(async () => {
    const idGuardado = await guardarDocumento(false);
    if (!idGuardado) return;
    const nuevoId = await convertir.mutateAsync({ origenes: [idGuardado], tipo: destino });
    toast.success(destino === "factura" ? "Factura creada en borrador: revísala y emítela." : "Albarán creado.");
    onAbrir(nuevoId);
  });

  const rectificarFactura = () => con(async () => {
    if (!d || motivo === null) return;
    const nuevoId = await rectificar.mutateAsync({ id: d.id, motivo: motivo.trim() });
    setMotivo(null);
    toast.success("Rectificativa creada en borrador con las líneas en negativo: ajústala y emítela.");
    onAbrir(nuevoId);
  });

  const borrarDocumento = () => con(async () => {
    if (!d) return;
    if (!(await confirmar({ titulo: `Borrar ${nombre.articulo} ${numeroDocumento(d)}`, descripcion: tipo === "factura" ? "Es un borrador: no gasta número." : "Su número no se volverá a usar.", accion: "Borrar" }))) return;
    await borrar.mutateAsync(d.id);
    toast.success("Borrado.");
    onCerrar();
  });

  const pdf = (descargar: boolean) => con(async () => {
    if (!d || !completo) return;
    if (sucio) { toast.error("Guarda los cambios antes de sacar el PDF."); return; }
    const datos = { documento: d, lineas: completo.lineas, config, formaPago: formas.find((x) => x.id === d.forma_pago_id) ?? null, rectificada: completo.rectificada,
      codigoCliente: tipo === "presupuesto" ? null : completo.clienteCodigo, ocultarObservaciones: tipo !== "presupuesto" && pdfSinObservaciones, conMembrete: tipo === "presupuesto" && pdfConMembrete, ...(tipo === "albaran" ? { ocultarPrecios: pdfSinPrecios, ocultarTotal: pdfSinTotal } : {}) };
    await (descargar ? descargarPdfDocumento(datos) : abrirPdfDocumento(datos));
    anotarExportacionVentas(`FactuGlass: ${nombreArchivo(d)} (${descargar ? "descargado" : "abierto"})`);
  });

  async function cerrar() {
    if (sucio && !(await confirmar({ titulo: "Hay cambios sin guardar", descripcion: "Si cierras ahora se pierden.", accion: "Cerrar sin guardar" }))) return;
    onCerrar();
  }

  async function guardarNotas() {
    if (!d || f.notas_privadas === (d.notas_privadas ?? "")) return;
    try {
      await cambiar.mutateAsync({ id: d.id, cambios: { notas_privadas: f.notas_privadas.trim() || null } });
      toast.success("Notas guardadas.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function cambiarEstado(estado: string) {
    if (!d) return;
    try {
      await cambiar.mutateAsync({ id: d.id, cambios: { estado } });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const titulo = d ? `${d.rectifica_id ? "Factura rectificativa" : nombre.uno} ${numeroDocumento(d)}` : `Nuev${tipo === "factura" ? "a" : "o"} ${nombre.uno.toLowerCase()}`;
  const trabajando = ocupado || guardar.isPending;
  const relacionados: { etiqueta: string; docs: DocumentoLista[] }[] = completo ? [
    { etiqueta: "Sale de", docs: completo.origenes }, { etiqueta: "De aquí salió", docs: completo.destinos },
    { etiqueta: "Rectifica a", docs: completo.rectificada ? [completo.rectificada] : [] }, { etiqueta: "Rectificada por", docs: completo.rectificativas },
  ].filter((r) => r.docs.length > 0) : [];

  return (
    <Dialog open onOpenChange={(o) => !o && cerrar()}>
      <DialogContent className="max-h-[96dvh] w-[calc(100%-0.5rem)] max-w-6xl gap-3 p-3 sm:p-5" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {titulo}
            {d && <EtiquetaEstado d={d} />}
            {d && <EtiquetaCobro d={d} />}
            {d?.origen === "factusol" && <Etiqueta tono="gris">De Factusol</Etiqueta>}
          </DialogTitle>
          <DialogDescription>
            {!d ? (tipo === "factura" ? "Nace como borrador, sin número: lo recibe al emitirla." : "Recibe su número al guardarlo.")
              : !documentoAbierto(d) ? <span className="inline-flex items-center gap-1"><Lock className="h-3.5 w-3.5" aria-hidden="true" />{d.origen === "factusol" ? "Llegó de Factusol: se consulta, se cobra y se imprime, pero no se cambia." : "Emitida: ya no se cambia. Para corregirla, haz una rectificativa."}</span>
              : borrador ? "Borrador: puedes cambiarlo todo hasta emitirla."
              : d.origen === "factusol" ? `Del ${fechaCorta(d.fecha)}. Llegó de Factusol: si l${tipo === "factura" ? "a" : "o"} cambias aquí, una nueva importación no l${tipo === "factura" ? "a" : "o"} pisa.`
              : tipo === "factura" ? `Emitida el ${fechaCorta(d.fecha)}: conserva su número y su fecha. Si ya está en ContaGlass, su asiento se rehace al guardar.`
              : `Del ${fechaCorta(d.fecha)}.`}
          </DialogDescription>
        </DialogHeader>

        {id && isLoading ? <p className="text-sm text-muted-foreground">Cargando…</p>
          : id && (error || !completo) ? <p className="text-sm text-destructive">{error ? (error as Error).message : "Este documento ya no existe."}</p>
          : (
            <div className="space-y-4">
              {relacionados.length > 0 && (
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  {relacionados.map((r) => (
                    <span key={r.etiqueta} className="flex flex-wrap items-center gap-1">
                      <span className="text-muted-foreground">{r.etiqueta}:</span>
                      {r.docs.map((o) => (
                        <button key={o.id} type="button" className="text-primary underline-offset-2 hover:underline" onClick={async () => {
                          if (sucio && !(await confirmar({ titulo: "Hay cambios sin guardar", descripcion: "Si abres el otro documento se pierden.", accion: "Abrir sin guardar" }))) return;
                          onAbrir(o.id);
                        }}>
                          {NOMBRE_TIPO[o.tipo].uno.toLowerCase()} {numeroDocumento(o)}
                        </button>
                      ))}
                    </span>
                  ))}
                </p>
              )}

              {/* ── Cliente y datos del documento ── */}
              <div className="grid gap-3 lg:grid-cols-2">
                <fieldset className="space-y-2 rounded-md border p-3">
                  <legend className="px-1 text-sm font-medium">Cliente</legend>
                  {abierto && (
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <BuscadorConLista<ClienteVentas>
                          etiqueta="Buscar cliente por nombre, NIF, teléfono o código"
                          buscar={buscarClientes} clave={(c) => c.id} onElegir={ponerCliente}
                          pintar={(c) => (
                            <>
                              <span className="block truncate font-medium">{c.nombre}</span>
                              <span className="block truncate text-xs text-muted-foreground">{[c.codigo ? `n.º ${c.codigo}` : null, c.nif, c.poblacion, c.telefono].filter(Boolean).join(" · ")}</span>
                            </>
                          )}
                          pie={(texto, cerrarLista) => (
                            <button type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent" onClick={() => { cerrarLista(); setClienteNuevo(texto); }}>
                              <UserPlus className="h-4 w-4" aria-hidden="true" />Crear cliente nuevo{texto.trim() ? ` «${texto.trim()}»` : ""}
                            </button>
                          )}
                        />
                      </div>
                      {/* Siempre a la vista: dar de alta el cliente sin tener que buscarlo antes. */}
                      <Button type="button" variant="outline" className="shrink-0" onClick={() => setClienteNuevo("")} aria-label="Nuevo cliente">
                        <UserPlus aria-hidden="true" /><span className="hidden sm:inline">Nuevo cliente</span>
                      </Button>
                    </div>
                  )}
                  {f.cliente_nombre || !abierto ? (
                    <div className="text-sm">
                      <p className="font-medium">{f.cliente_nombre || "—"}</p>
                      <p className="text-muted-foreground">
                        {[f.cliente_nif && `NIF ${f.cliente_nif}`, f.cliente_direccion, [f.cliente_cp, f.cliente_poblacion].filter(Boolean).join(" "), f.cliente_provincia, f.cliente_telefono, f.cliente_email]
                          .filter(Boolean).join(" · ") || "Sin más datos."}
                      </p>
                      {abierto && (
                        <button type="button" className="mt-1 text-xs text-primary underline-offset-2 hover:underline" onClick={() => setDatosCliente((v) => !v)}>
                          {datosCliente ? "Ocultar los datos" : "Cambiar los datos solo en este documento"}
                        </button>
                      )}
                    </div>
                  ) : <p className="text-sm text-muted-foreground">Busca un cliente o <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => setDatosCliente(true)}>escribe sus datos a mano</button> (venta de mostrador).</p>}
                  {abierto && datosCliente && (
                    <div className="grid gap-2 sm:grid-cols-6">
                      <Campo id="ed-cn" etiqueta="Nombre o razón social" className="sm:col-span-4"><Input id="ed-cn" value={f.cliente_nombre} onChange={(e) => set("cliente_nombre", e.target.value)} /></Campo>
                      <Campo id="ed-cnif" etiqueta="NIF" className="sm:col-span-2"><Input id="ed-cnif" value={f.cliente_nif} onChange={(e) => set("cliente_nif", e.target.value)} /></Campo>
                      <Campo id="ed-cdir" etiqueta="Dirección" className="sm:col-span-4"><Input id="ed-cdir" value={f.cliente_direccion} onChange={(e) => set("cliente_direccion", e.target.value)} /></Campo>
                      <Campo id="ed-ccp" etiqueta="C. P." className="sm:col-span-2"><Input id="ed-ccp" value={f.cliente_cp} onChange={(e) => set("cliente_cp", e.target.value)} /></Campo>
                      <Campo id="ed-cpob" etiqueta="Población" className="sm:col-span-2"><Input id="ed-cpob" value={f.cliente_poblacion} onChange={(e) => set("cliente_poblacion", e.target.value)} /></Campo>
                      <Campo id="ed-cprov" etiqueta="Provincia" className="sm:col-span-2"><Input id="ed-cprov" value={f.cliente_provincia} onChange={(e) => set("cliente_provincia", e.target.value)} /></Campo>
                      <Campo id="ed-cpais" etiqueta="País" className="sm:col-span-2"><Input id="ed-cpais" value={f.cliente_pais} onChange={(e) => set("cliente_pais", e.target.value)} /></Campo>
                      <Campo id="ed-ctel" etiqueta="Teléfono" className="sm:col-span-3"><Input id="ed-ctel" inputMode="tel" value={f.cliente_telefono} onChange={(e) => set("cliente_telefono", e.target.value)} /></Campo>
                      <Campo id="ed-cmail" etiqueta="Email" className="sm:col-span-3"><Input id="ed-cmail" type="email" value={f.cliente_email} onChange={(e) => set("cliente_email", e.target.value)} /></Campo>
                    </div>
                  )}
                </fieldset>

                <fieldset className="grid content-start gap-2 rounded-md border p-3 sm:grid-cols-6">
                  <legend className="px-1 text-sm font-medium">Documento</legend>
                  <Campo id="ed-fecha" etiqueta="Fecha" className="sm:col-span-2"><Input id="ed-fecha" type="date" disabled={!abierto || (tipo === "factura" && !borrador)} value={f.fecha} onChange={(e) => set("fecha", e.target.value)} /></Campo>
                  <Campo id="ed-serie" etiqueta="Serie" className="sm:col-span-1">
                    <Input id="ed-serie" disabled={!abierto || (!!d && !borrador)} maxLength={4} value={f.serie} onChange={(e) => set("serie", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                      placeholder={tipo === "presupuesto" ? config.serie_presupuesto : tipo === "albaran" ? config.serie_albaran : config.serie_factura} />
                  </Campo>
                  <Campo id="ed-fp" etiqueta="Forma de pago" className="sm:col-span-3">
                    <Selector id="ed-fp" disabled={!abierto} value={f.forma_pago_id} onChange={(v) => set("forma_pago_id", v)}>
                      <option value="">Sin indicar</option>
                      {formas.filter((x) => x.activo || x.id === f.forma_pago_id).map((x) => <option key={x.id} value={x.id}>{x.descripcion}</option>)}
                    </Selector>
                  </Campo>
                  <Campo id="ed-ref" etiqueta="Referencia (obra, pedido del cliente…)" className="sm:col-span-4"><Input id="ed-ref" disabled={!abierto} value={f.referencia} onChange={(e) => set("referencia", e.target.value)} /></Campo>
                  {tipo === "presupuesto" && (
                    <Campo id="ed-validez" etiqueta="Validez (días)" className="sm:col-span-2"><Input id="ed-validez" inputMode="numeric" disabled={!abierto} value={f.validez_dias} onChange={(e) => set("validez_dias", e.target.value)} /></Campo>
                  )}
                  {tipo === "presupuesto" && d && (
                    <Campo id="ed-estado" etiqueta="Estado" className="sm:col-span-3">
                      <Selector id="ed-estado" disabled={!puedeEditar} value={abierto ? f.estado : d.estado} onChange={(v) => (abierto ? set("estado", v) : cambiarEstado(v))}>
                        {ESTADOS.presupuesto.map((e) => <option key={e.valor} value={e.valor}>{e.etiqueta}</option>)}
                      </Selector>
                    </Campo>
                  )}
                  <Campo id="ed-regimen" etiqueta="IVA" className="sm:col-span-3">
                    <Selector id="ed-regimen" disabled={!abierto} value={f.regimen_iva} onChange={(v) => set("regimen_iva", v as RegimenIva)}>
                      {REGIMENES_IVA.map((r) => <option key={r.valor} value={r.valor}>{r.etiqueta}</option>)}
                    </Selector>
                  </Campo>
                  <label className="flex items-center gap-2 self-end pb-2 text-sm sm:col-span-3">
                    <input type="checkbox" disabled={!abierto || f.regimen_iva !== "general"} checked={f.recargo_equivalencia} onChange={(e) => set("recargo_equivalencia", e.target.checked)} />
                    Recargo de equivalencia
                  </label>
                  {d?.rectifica_id && (
                    <Campo id="ed-motivo" etiqueta="Motivo de la rectificación" className="sm:col-span-6"><Input id="ed-motivo" disabled={!abierto} value={f.motivo_rectificacion} onChange={(e) => set("motivo_rectificacion", e.target.value)} /></Campo>
                  )}
                </fieldset>
              </div>

              {/* ── Líneas ── */}
              <section className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-medium">Líneas</h3>
                  {abierto && (
                    <div className="min-w-[240px] flex-1">
                      <BuscadorConLista<Articulo>
                        etiqueta="Añadir un artículo (código o descripción)"
                        buscar={buscarArticulos} clave={(a) => a.id} onElegir={anadirArticulo}
                        pintar={(a) => (
                          <span className="flex items-baseline gap-2">
                            <span className="w-24 shrink-0 truncate text-xs text-muted-foreground">{a.codigo}</span>
                            <span className="min-w-0 flex-1 truncate">{a.descripcion}</span>
                            <span className="shrink-0 tabular-nums">{euros(a.precio)}</span>
                          </span>
                        )}
                      />
                    </div>
                  )}
                  {abierto && <Button size="sm" variant="outline" onClick={() => setF((x) => ({ ...x, lineas: [...x.lineas, lineaVacia(config.iva_general)] }))}><Plus />Línea libre</Button>}
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={medidas} onChange={(e) => setMedidas(e.target.checked)} />Medidas</label>
                </div>
                {/* Con menos de 1024 px cada línea es una ficha (campos apilados, sin scroll horizontal); desde ahí, una tabla. */}
                <div className="rounded-md border">
                  <table className="block w-full text-sm lg:table">
                    <thead className={`hidden text-xs text-muted-foreground lg:table-header-group ${CABECERA_FIJA}`}>
                      <tr>
                        <th className="w-24 px-2 py-1.5 text-left font-medium">Código</th>
                        <th className="px-2 py-1.5 text-left font-medium">Descripción</th>
                        {medidas && <th className="w-36 px-2 py-1.5 text-left font-medium">Alto × ancho</th>}
                        <th className="w-20 px-2 py-1.5 text-right font-medium">Cantidad</th>
                        <th className="w-24 px-2 py-1.5 text-right font-medium">Precio</th>
                        <th className="w-16 px-2 py-1.5 text-right font-medium">Dto. %</th>
                        <th className="w-20 px-2 py-1.5 text-right font-medium">IVA</th>
                        <th className="w-24 px-2 py-1.5 text-right font-medium">Importe</th>
                        {abierto && <th className="w-24 px-1 py-1.5"><span className="sr-only">Acciones</span></th>}
                      </tr>
                    </thead>
                    <tbody className="block divide-y lg:table-row-group">
                      {f.lineas.length === 0 && <tr className="block lg:table-row"><td colSpan={9} className="block px-2 py-3 text-muted-foreground lg:table-cell">Sin líneas.</td></tr>}
                      {f.lineas.map((l, i) => {
                        const imp = abierto || !completo?.lineas[i] ? importeLinea(lineasCalculo[i]) : completo.lineas[i].importe;
                        const m2 = leerNumero(l.alto) * leerNumero(l.ancho);
                        const celda = "h-11 px-2 lg:h-9";
                        // Ficha (móvil y tablet): rejilla de 6 columnas con el nombre de cada campo encima. Tabla (lg): celdas normales.
                        const fila = "grid grid-cols-6 gap-x-2 gap-y-1.5 p-2 align-top lg:table-row lg:p-0";
                        const td = (ancho: string, orden: string, extra = "p-0 lg:p-1") => cn("block lg:table-cell", ancho, orden, extra);
                        const rotulo = (t: string) => <span className="mb-0.5 block text-xs text-muted-foreground lg:hidden" aria-hidden="true">{t}</span>;
                        return abierto ? (
                          <tr key={l.clave} className={fila}>
                            <td className={td("col-span-3", "order-2")}>{rotulo("Código")}<Input aria-label={`Código de la línea ${i + 1}`} className={celda} value={l.codigo} onChange={(e) => setLinea(l.clave, { codigo: e.target.value, articulo_id: null })} /></td>
                            <td className={td("col-span-6", "order-1")}>
                              {rotulo(`Línea ${i + 1}`)}
                              <Textarea aria-label={`Descripción de la línea ${i + 1}`} rows={Math.min(Math.max(l.descripcion.split("\n").length, 1), 6)} className="min-h-11 resize-y px-2 py-1.5 lg:min-h-9"
                                value={l.descripcion} onChange={(e) => setLinea(l.clave, { descripcion: e.target.value })} />
                            </td>
                            {medidas && (
                              <td className={td("col-span-6", "order-4")}>
                                {rotulo("Alto × ancho")}
                                <div className="flex items-center gap-1">
                                  <Input aria-label={`Alto de la línea ${i + 1}`} inputMode="decimal" className={cn(celda, "text-right")} value={l.alto} onChange={(e) => setLinea(l.clave, { alto: e.target.value })} />
                                  <span aria-hidden="true">×</span>
                                  <Input aria-label={`Ancho de la línea ${i + 1}`} inputMode="decimal" className={cn(celda, "text-right")} value={l.ancho} onChange={(e) => setLinea(l.clave, { ancho: e.target.value })} />
                                </div>
                                {m2 > 0 && Math.abs(m2 - leerNumero(l.cantidad)) > 0.00005 && (
                                  <button type="button" className="mt-0.5 py-1 text-xs text-primary underline-offset-2 hover:underline lg:py-0" onClick={() => setLinea(l.clave, { cantidad: String(Math.round(m2 * 10000) / 10000).replace(".", ",") })}>
                                    Poner {cantidad(m2)} como cantidad
                                  </button>
                                )}
                              </td>
                            )}
                            <td className={td("col-span-2", "order-5")}>{rotulo("Cantidad")}<Input aria-label={`Cantidad de la línea ${i + 1}`} inputMode="decimal" className={cn(celda, "text-right")} value={l.cantidad} onChange={(e) => setLinea(l.clave, { cantidad: e.target.value })} /></td>
                            <td className={td("col-span-2", "order-6")}>{rotulo("Precio")}<Input aria-label={`Precio de la línea ${i + 1}`} inputMode="decimal" className={cn(celda, "text-right")} value={l.precio} onChange={(e) => setLinea(l.clave, { precio: e.target.value })} /></td>
                            <td className={td("col-span-2", "order-7")}>{rotulo("Dto. %")}<Input aria-label={`Descuento de la línea ${i + 1}`} inputMode="decimal" className={cn(celda, "text-right")} placeholder="0" value={l.dto1} onChange={(e) => setLinea(l.clave, { dto1: e.target.value })} /></td>
                            <td className={td("col-span-3", "order-3")}>
                              {rotulo("IVA")}
                              <select aria-label={`IVA de la línea ${i + 1}`} className="h-11 w-full rounded-md border bg-background px-1 text-right text-base lg:h-9 lg:text-sm" value={l.iva_pct} onChange={(e) => setLinea(l.clave, { iva_pct: Number(e.target.value) })}>
                                {tiposIva.map((t) => <option key={t} value={t}>{cantidad(t, 2)} %</option>)}
                              </select>
                            </td>
                            <td className={td("col-span-2 self-center", "order-8", "px-0 py-1 text-left font-medium tabular-nums lg:px-2 lg:py-2.5 lg:text-right lg:font-normal")}>
                              <span className="font-normal text-muted-foreground lg:hidden">Importe </span>{importe(imp)}
                            </td>
                            <td className={td("col-span-4", "order-9")}>
                              <div className="flex justify-end">
                                <Button size="icon" variant="ghost" className="h-11 w-11 lg:h-8 lg:w-8" aria-label={`Subir la línea ${i + 1}`} disabled={i === 0} onClick={() => mover(i, -1)}><ArrowUp /></Button>
                                <Button size="icon" variant="ghost" className="h-11 w-11 lg:h-8 lg:w-8" aria-label={`Bajar la línea ${i + 1}`} disabled={i === f.lineas.length - 1} onClick={() => mover(i, 1)}><ArrowDown /></Button>
                                <Button size="icon" variant="ghost" className="h-11 w-11 text-destructive lg:h-8 lg:w-8" aria-label={`Quitar la línea ${i + 1}`} onClick={() => setF((x) => ({ ...x, lineas: x.lineas.filter((o) => o.clave !== l.clave) }))}><X /></Button>
                              </div>
                            </td>
                          </tr>
                        ) : (
                          <tr key={l.clave} className={fila}>
                            <td className={td("col-span-6", "order-2", "p-0 text-xs text-muted-foreground lg:px-2 lg:py-1.5")}>{l.codigo}</td>
                            <td className={td("col-span-6", "order-1", "whitespace-pre-line p-0 lg:px-2 lg:py-1.5")}>{l.descripcion}</td>
                            {medidas && <td className={td("col-span-6", "order-3", "p-0 lg:px-2 lg:py-1.5")}>{[l.alto, l.ancho].filter(Boolean).join(" × ")}</td>}
                            <td className={td("col-span-2", "order-4", "p-0 tabular-nums lg:px-2 lg:py-1.5 lg:text-right")}>{rotulo("Cantidad")}{cantidad(leerNumero(l.cantidad))}</td>
                            <td className={td("col-span-2", "order-5", "p-0 tabular-nums lg:px-2 lg:py-1.5 lg:text-right")}>{rotulo("Precio")}{cantidad(leerNumero(l.precio))}</td>
                            <td className={td("col-span-2", "order-6", "p-0 tabular-nums lg:px-2 lg:py-1.5 lg:text-right")}>{rotulo("Dto. %")}{[leerNumero(l.dto1), l.dto2, l.dto3].filter(Boolean).map((x) => cantidad(x, 2)).join(" + ") || <span className="lg:hidden">—</span>}</td>
                            <td className={td("col-span-2", "order-7", "p-0 tabular-nums lg:px-2 lg:py-1.5 lg:text-right")}>{rotulo("IVA")}{cantidad(l.iva_pct, 2)} %</td>
                            <td className={td("col-span-4", "order-8", "p-0 text-right font-medium tabular-nums lg:px-2 lg:py-1.5 lg:font-normal")}>{rotulo("Importe")}{importe(imp)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* ── Totales y textos ── */}
              <div className="grid gap-3 lg:grid-cols-[1fr_340px]">
                <div className="space-y-2">
                  <Campo id="ed-obs" etiqueta="Observaciones (salen en el documento)"><Textarea id="ed-obs" rows={3} disabled={!abierto} value={f.observaciones} onChange={(e) => set("observaciones", e.target.value)} /></Campo>
                  <Campo id="ed-notas" etiqueta="Notas privadas (no salen en el documento)">
                    <Textarea id="ed-notas" rows={2} disabled={!puedeEditar} value={f.notas_privadas} onChange={(e) => set("notas_privadas", e.target.value)} />
                  </Campo>
                  {d && !abierto && puedeEditar && f.notas_privadas !== (d.notas_privadas ?? "") && <Button size="sm" variant="outline" onClick={guardarNotas} disabled={cambiar.isPending}>Guardar las notas</Button>}
                </div>
                <div className="space-y-2 rounded-md border p-3 text-sm">
                  {abierto && (
                    <div className="grid grid-cols-3 gap-2">
                      <Campo id="ed-dto" etiqueta={<span className="text-xs">Dto. %</span>}><Input id="ed-dto" inputMode="decimal" placeholder="0" className="h-9 text-right" value={f.descuento_pct} onChange={(e) => set("descuento_pct", e.target.value)} /></Campo>
                      <Campo id="ed-pp" etiqueta={<span className="text-xs">Pronto pago %</span>}><Input id="ed-pp" inputMode="decimal" placeholder="0" className="h-9 text-right" value={f.pronto_pago_pct} onChange={(e) => set("pronto_pago_pct", e.target.value)} /></Campo>
                      <Campo id="ed-ret" etiqueta={<span className="text-xs">Retención %</span>}><Input id="ed-ret" inputMode="decimal" placeholder="0" className="h-9 text-right" value={f.retencion_pct} onChange={(e) => set("retencion_pct", e.target.value)} /></Campo>
                    </div>
                  )}
                  <dl className="space-y-1">
                    {(totales.neto !== totales.base_imponible) && <Fila etiqueta="Importe bruto" valor={euros(totales.neto)} />}
                    {totales.desglose.some((g) => g.descuento !== 0) && <Fila etiqueta={`Descuento ${cantidad(opciones.descuento_pct, 2)} %`} valor={euros(-totales.desglose.reduce((t, g) => t + g.descuento, 0))} />}
                    {totales.desglose.some((g) => g.pronto_pago !== 0) && <Fila etiqueta={`Pronto pago ${cantidad(opciones.pronto_pago_pct, 2)} %`} valor={euros(-totales.desglose.reduce((t, g) => t + g.pronto_pago, 0))} />}
                    <Fila etiqueta="Base imponible" valor={euros(totales.base_imponible)} />
                    {totales.desglose.filter((g) => g.cuota !== 0 || g.iva_pct !== 0).map((g) => (
                      <Fila key={`iva${g.iva_pct}`} etiqueta={`IVA ${cantidad(g.iva_pct, 2)} % de ${importe(g.base)}`} valor={euros(g.cuota)} />
                    ))}
                    {totales.desglose.filter((g) => g.recargo !== 0).map((g) => (
                      <Fila key={`re${g.iva_pct}`} etiqueta={`Recargo ${cantidad(g.recargo_pct, 2)} % de ${importe(g.base)}`} valor={euros(g.recargo)} />
                    ))}
                    {totales.retencion_importe !== 0 && <Fila etiqueta={`Retención IRPF ${cantidad(opciones.retencion_pct, 2)} %`} valor={euros(-totales.retencion_importe)} />}
                    <div className="flex items-baseline justify-between border-t pt-2 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{euros(totales.total)}</dd></div>
                  </dl>
                  {f.regimen_iva !== "general" && <p className="text-xs text-muted-foreground">{REGIMENES_IVA.find((r) => r.valor === f.regimen_iva)?.leyenda}</p>}
                  {tipo === "factura" && (d?.vencimientos.length
                    ? <p className="text-xs text-muted-foreground">Vencimientos: {d.vencimientos.map((v) => `${fechaCorta(v.fecha)} (${euros(v.importe)})`).join(", ")}</p>
                    : abierto && borrador && formaPago && formaPago.dias.length > 0 && totales.total !== 0
                      ? <p className="text-xs text-muted-foreground">Al emitirla vencerá: {vencimientosDe(totales.total, f.fecha, formaPago.dias).map((v) => `${fechaCorta(v.fecha)} (${euros(v.importe)})`).join(", ")}</p>
                      : null)}
                </div>
              </div>

              {/* ── Cobros ── */}
              {d && (tipo === "albaran" || (tipo === "factura" && d.estado === "emitida")) && completo && (
                <CobrosDocumento documento={d} cobros={completo.cobros} puedeEditar={puedeEditar} />
              )}

              {/* ── Enlace con ContaGlass ── */}
              {d && tipo === "factura" && d.estado === "emitida" && completo && <EnlaceContaGlass documento={d} />}

              {/* ── Opción del PDF de presupuestos ── */}
              {d && tipo === "presupuesto" && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-md border bg-muted/30 px-3 py-2 text-sm">
                  <span className="font-medium">En el PDF:</span>
                  <label className="flex items-center gap-2">
                    <Switch checked={pdfConMembrete} onCheckedChange={setPdfConMembrete} aria-label="Mostrar el logotipo y los datos de la empresa en el PDF" />
                    Logotipo y datos de la empresa
                  </label>
                </div>
              )}

              {/* ── Opciones del PDF de albaranes y facturas ── */}
              {d && tipo !== "presupuesto" && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-md border bg-muted/30 px-3 py-2 text-sm">
                  <span className="font-medium">En el PDF:</span>
                  {tipo === "albaran" && (
                    <>
                      <label className="flex items-center gap-2">
                        <Switch checked={!pdfSinPrecios} onCheckedChange={(v) => setPdfSinPrecios(!v)} aria-label="Mostrar los precios de las líneas en el PDF" />
                        Precios de las líneas
                      </label>
                      <label className="flex items-center gap-2">
                        <Switch checked={!pdfSinTotal} onCheckedChange={(v) => setPdfSinTotal(!v)} aria-label="Mostrar el total en el PDF" />
                        Total
                      </label>
                    </>
                  )}
                  <label className="flex items-center gap-2">
                    <Switch checked={!pdfSinObservaciones} onCheckedChange={(v) => setPdfSinObservaciones(!v)} aria-label="Mostrar las observaciones en el PDF" />
                    Observaciones
                  </label>
                </div>
              )}

              {/* ── Acciones ── */}
              {/* Pegada al borde de abajo del diálogo: el `-bottom-*` compensa su relleno (si no, se ve contenido por debajo).
                  En el móvil, Borrar, Ver PDF y Descargar van solo con icono para que la barra no se coma la pantalla. */}
              <div className="sticky -bottom-3 z-10 -mx-3 -mb-3 flex flex-wrap items-center gap-2 border-t bg-card px-3 py-2 sm:-bottom-5 sm:-mx-5 sm:-mb-5 sm:px-5">
                {d && abierto && d.origen === "panel" && (tipo !== "factura" || borrador) && <Button variant="ghost" className="text-destructive" aria-label="Borrar" onClick={borrarDocumento} disabled={trabajando}><Trash2 /><span className="hidden sm:inline">Borrar</span></Button>}
                {d && <Button variant="outline" aria-label="Ver PDF" onClick={() => pdf(false)} disabled={trabajando}><Eye /><span className="hidden sm:inline">Ver PDF</span></Button>}
                {d && <Button variant="outline" aria-label="Descargar el PDF" onClick={() => pdf(true)} disabled={trabajando}><Download /><span className="hidden sm:inline">Descargar</span></Button>}
                <span className="ml-auto" aria-hidden="true" />
                {d && puedeEditar && tipo === "presupuesto" && <Button variant="outline" onClick={() => pasarA("albaran")} disabled={trabajando}><Copy />Pasar a albarán</Button>}
                {d && puedeEditar && tipo === "presupuesto" && <Button variant="outline" onClick={() => pasarA("factura")} disabled={trabajando}><FileText />Pasar a factura</Button>}
                {d && puedeEditar && tipo === "albaran" && d.estado === "pendiente" && <Button variant="outline" onClick={() => pasarA("factura")} disabled={trabajando}><FileText />Facturar</Button>}
                {d && puedeEditar && tipo === "factura" && d.estado === "emitida" && <Button variant="outline" onClick={() => setMotivo("")} disabled={trabajando}>Rectificar</Button>}
                {abierto && <Button variant={borrador && d ? "outline" : "default"} onClick={() => guardarDocumento()} disabled={trabajando || (!!d && !sucio)}>{d ? (sucio ? "Guardar cambios" : "Guardado") : "Guardar"}</Button>}
                {abierto && borrador && d && <Button onClick={emitirFactura} disabled={trabajando || f.lineas.length === 0}>Emitir factura</Button>}
                {!abierto && <Button variant="outline" onClick={onCerrar}>Cerrar</Button>}
              </div>
            </div>
          )}
        {motivo !== null && (
          <Dialog open onOpenChange={(o) => !o && setMotivo(null)}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Rectificar la factura</DialogTitle>
                <DialogDescription>Se crea una rectificativa en borrador con las mismas líneas en negativo. Podrás ajustarla antes de emitirla.</DialogDescription>
              </DialogHeader>
              <Campo id="ed-motivo-nuevo" etiqueta="Motivo (sale en la rectificativa)"><Input id="ed-motivo-nuevo" autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} onKeyDown={(e) => e.key === "Enter" && rectificarFactura()} /></Campo>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setMotivo(null)}>Cancelar</Button>
                <Button onClick={rectificarFactura} disabled={trabajando}>Crear rectificativa</Button>
              </div>
            </DialogContent>
          </Dialog>
        )}
        {clienteNuevo !== null && (
          <DialogoClienteVentas nombreInicial={clienteNuevo} puedeEditar onCerrar={() => setClienteNuevo(null)} onGuardado={async (c) => {
            setClienteNuevo(null);
            ponerCliente((await leerCliente(c.id).catch(() => null)) ?? c);
          }} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Fila({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return <div className="flex items-baseline justify-between gap-2"><dt className="text-muted-foreground">{etiqueta}</dt><dd className="tabular-nums">{valor}</dd></div>;
}
