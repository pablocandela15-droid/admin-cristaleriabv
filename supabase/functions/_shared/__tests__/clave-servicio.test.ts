import { describe, expect, it, vi } from "vitest";
import { esClaveDeServicio } from "../clave-servicio.ts";

const ENV: Record<string, string> = { SUPABASE_URL: "https://ejemplo.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "eyJservicio.legacy.jwt" };
const env = (n: string) => ENV[n];
const req = (token?: string) => new Request("https://ejemplo.supabase.co/functions/v1/x", { headers: token ? { Authorization: `Bearer ${token}` } : {} });

describe("esClaveDeServicio", () => {
  it("la service role antigua pasa sin llamar a nadie", async () => {
    const f = vi.fn();
    expect(await esClaveDeServicio(req("eyJservicio.legacy.jwt"), { env, fetch: f })).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });
  it("sin token, un JWT de usuario o la anon no pasan y no llaman a nadie", async () => {
    const f = vi.fn();
    for (const t of [undefined, "eyJusuario.jwt.firma", "anon", "sb_publishable_abcdefghijklmnopqrstuvwxyz"]) {
      expect(await esClaveDeServicio(req(t), { env, fetch: f })).toBe(false);
    }
    expect(f).not.toHaveBeenCalled();
  });
  it("una sb_secret_ se comprueba en Auth admin de este proyecto", async () => {
    const f = vi.fn(async (_u: string, init?: RequestInit) => new Response("{}", { status: (init?.headers as Record<string, string>).apikey === "sb_secret_buena_1234567890abcdef" ? 200 : 401 }));
    expect(await esClaveDeServicio(req("sb_secret_buena_1234567890abcdef"), { env, fetch: f as unknown as typeof fetch })).toBe(true);
    expect(f.mock.calls[0][0]).toBe("https://ejemplo.supabase.co/auth/v1/admin/users?page=1&per_page=1");
    expect(await esClaveDeServicio(req("sb_secret_mala_1234567890abcdefgh"), { env, fetch: f as unknown as typeof fetch })).toBe(false);
  });
  it("si Auth no responde, falla cerrado", async () => {
    const f = vi.fn(async () => { throw new Error("red"); });
    expect(await esClaveDeServicio(req("sb_secret_buena_1234567890abcdef"), { env, fetch: f as unknown as typeof fetch })).toBe(false);
  });
});
