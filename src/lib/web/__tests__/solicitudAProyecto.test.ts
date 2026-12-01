/** Web › Presupuestos › «Pasar a proyecto»: el cliente y el proyecto que salen de una solicitud de la web. */
import { describe, expect, it } from "vitest";
import type { PresupuestoLista } from "@/hooks/usePresupuestos";
import type { Cliente } from "@/lib/proyectos/tipos";
import {
  clienteDeLaSolicitud, clienteNuevoDeLaSolicitud, nombreProyectoDeLaSolicitud, notasDeLaSolicitud, proyectoDeLaSolicitud, tipoTrabajoDeCategoria,
} from "@/lib/web/solicitudAProyecto";

const solicitud = (extra: Partial<PresupuestoLista> = {}): PresupuestoLista => ({
  id: "pres-1",
  numero: "P-2026-0007",
  estado: "solicitud",
  origen: "web",
  cliente_nombre: " Ana López ",
  cliente_telefono: "650 06 63 23",
  cliente_email: "Ana@Correo.es",
  cliente_direccion: "C/ Mayor 3",
  cliente_poblacion: "Crevillent",
  notas_cliente: "Mejor por la tarde",
  fecha: "2026-11-30",
  validez_dias: 30,
  subtotal: 462.81,
  total: 560,
  enviado_en: null,
  respondido_en: null,
  creado_en: "2026-11-30T10:00:00Z",
  actualizado_en: "2026-11-30T10:00:00Z",
  precioWeb: 560,
  numLineas: 1,
  pedido: { descripcion: "Mampara a medida · Frontal", detalle: "120 × 190 cm, transparente", categoria: "mamparas" },
  ...extra,
});

const cliente = (extra: Partial<Cliente>): Cliente => ({
  id: "c1", nombre: "Cliente", nif: null, telefono: null, email: null, direccion: null, poblacion: null, tipo: "particular", que_hace: null,
  condiciones_pago: null, origen: null, descuentos: {}, cobra_visita: false, notas: null, activo: true, creado_en: "2026-11-01T00:00:00Z", ...extra,
});

describe("solicitud de la web → proyecto", () => {
  it("el tipo de trabajo sale de la categoría de la calculadora", () => {
    expect(tipoTrabajoDeCategoria("mamparas")).toBe("mamparas");
    expect(tipoTrabajoDeCategoria("domino")).toBe("vidrio");
    expect(tipoTrabajoDeCategoria("otros")).toBe("vidrio");
    expect(tipoTrabajoDeCategoria("inventada")).toBeNull();
    expect(tipoTrabajoDeCategoria(null)).toBeNull();
  });

  it("reutiliza el cliente con el mismo teléfono (solo cifras, con o sin +34) o el mismo correo", () => {
    const porTel = cliente({ id: "tel", telefono: "+34 650066323" });
    const porCorreo = cliente({ id: "correo", email: "ana@correo.es " });
    expect(clienteDeLaSolicitud(solicitud(), [cliente({ id: "otro", telefono: "999" }), porTel, porCorreo])?.id).toBe("tel");
    expect(clienteDeLaSolicitud(solicitud(), [porCorreo])?.id).toBe("correo");
    expect(clienteDeLaSolicitud(solicitud({ cliente_telefono: null, cliente_email: null }), [porTel, porCorreo])).toBeNull();
    expect(clienteDeLaSolicitud(solicitud(), [])).toBeNull();
  });

  it("si no estaba, el cliente nuevo lleva los datos de la web (particular, origen web)", () => {
    expect(clienteNuevoDeLaSolicitud(solicitud())).toEqual({
      nombre: "Ana López", telefono: "650 06 63 23", email: "Ana@Correo.es", direccion: "C/ Mayor 3", poblacion: "Crevillent", tipo: "particular", origen: "web",
    });
  });

  it("el proyecto: nombre propuesto, obra, tipo de trabajo, «Selección de cliente» y la solicitud de origen", () => {
    expect(nombreProyectoDeLaSolicitud(solicitud())).toBe("Mampara a medida · Ana López");
    expect(nombreProyectoDeLaSolicitud(solicitud({ pedido: null }))).toBe("Solicitud web · Ana López");
    const p = proyectoDeLaSolicitud(solicitud(), "  Mampara baño Ana ");
    expect(p).toMatchObject({
      nombre: "Mampara baño Ana", tipo_trabajo: "mamparas", direccion: "C/ Mayor 3", poblacion: "Crevillent", estado: "cliente", presupuesto_id: "pres-1",
    });
    expect(proyectoDeLaSolicitud(solicitud()).nombre).toBe("Mampara a medida · Ana López");
  });

  it("las notas dicen de qué solicitud viene, lo que pidió, lo que escribió y el precio que vio", () => {
    const n = notasDeLaSolicitud(solicitud());
    expect(n).toContain("P-2026-0007 del 30/11/2026");
    expect(n).toContain("Ha pedido: Mampara a medida · Frontal\n120 × 190 cm, transparente");
    expect(n).toContain("Comentario del cliente: Mejor por la tarde");
    expect(n).toMatch(/Precio que vio en la web \(IVA incl\.\): 560,00\s€/);
    expect(notasDeLaSolicitud(solicitud({ pedido: null, notas_cliente: null, precioWeb: null }))).toBe("Viene de la solicitud web P-2026-0007 del 30/11/2026.");
  });
});
