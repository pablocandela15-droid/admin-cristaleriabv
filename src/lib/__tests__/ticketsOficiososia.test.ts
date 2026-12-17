// Tickets en OficiosOsIA (17/12/2026): las peticiones las atiende el equipo de OficiosOsIA desde su
// panel, así que el Super Admin ya no recibe el aviso de petición urgente en la campana.
import { describe, expect, it } from "vitest";
import { vaALaCampana } from "@/hooks/useNotificacionesDashboard";
import { avisoRetirado } from "@/lib/avisosRevisados";

describe("tickets atendidos desde OficiosOsIA", () => {
  it("la petición urgente no va a la campana del Super Admin", () => {
    expect(avisoRetirado("peticion_urgente")).toBe(true);
    expect(vaALaCampana({ tipo: "peticion_urgente", datos: null })).toBe(false);
  });
  it("los demás avisos siguen llegando", () => {
    expect(vaALaCampana({ tipo: "sistema", datos: null })).toBe(true);
  });
});
