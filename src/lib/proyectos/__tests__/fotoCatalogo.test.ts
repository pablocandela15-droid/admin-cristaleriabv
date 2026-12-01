import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { caducada, huella, nombreFoto } from "../fotoCatalogo";

describe("fotos de catálogo (caché de 1 hora)", () => {
  it("el nombre lleva catálogo, página y la huella de lo resaltado (sin importar orden ni mayúsculas)", () => {
    expect(nombreFoto("vbh--ventana", 12, ["Secustik", "7015"])).toMatch(/^vbh--ventana--p12--[a-z0-9]+\.png$/);
    expect(huella(["Secustik", "7015"])).toBe(huella(["7015", "secustik"]));
    expect(huella(["Secustik"])).not.toBe(huella(["Cremona"]));
  });

  it("caduca pasada 1 hora", () => {
    const ahora = Date.parse("2026-12-01T18:00:00Z");
    expect(caducada("2026-12-01T17:30:00Z", ahora)).toBe(false);
    expect(caducada("2026-12-01T16:59:00Z", ahora)).toBe(true);
    expect(caducada(null, ahora)).toBe(true);
  });
});
