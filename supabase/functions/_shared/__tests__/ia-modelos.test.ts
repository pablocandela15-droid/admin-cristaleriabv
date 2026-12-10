import { beforeEach, describe, expect, it, vi } from "vitest";
import { vaciarCacheModelos } from "../modelo-funcion";
import {
  AJUSTES_IA_POR_FUNCION, claudeDisponible, claveIA, CLAUDE_HAIKU, CLAUDE_SONNET, configModeloIA, MARCA_CLAVE_CLAUDE, MODELO_CLAUDE_POR_FUNCION,
  modeloIA, modeloUtilizable, resolverModeloIA,
} from "../ia/modelos";

const env = (valores: Record<string, string>) => (n: string) => valores[n];
const SOLO_OPENAI = env({ OPENAI_API_KEY: "sk-openai" });
const SOLO_CLAUDE = env({ ANTHROPIC_API_KEY: "sk-ant-x" });
const LAS_DOS = env({ OPENAI_API_KEY: "sk-openai", ANTHROPIC_API_KEY: "sk-ant-x" });

function clienteCon(fila: { modelo?: string | null; modelo_respaldo?: string | null } | null) {
  const maybeSingle = vi.fn(() => Promise.resolve({ data: fila, error: null }));
  return { from: vi.fn(() => ({ select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })) })) };
}

beforeEach(() => {
  vaciarCacheModelos();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("reparto de Claude", () => {
  it("todas las funciones de IA de texto tienen modelo y ajustes", () => {
    for (const f of ["procesar-factura", "ocr-trabajo", "clasificar-productos", "procesar-logs-web", "resumen-logs-web", "web-simulador"]) {
      expect(MODELO_CLAUDE_POR_FUNCION[f], f).toBe(CLAUDE_HAIKU);
    }
    for (const f of ["web-chat", "chat-facturas", "rrss-ia", "newsletter-ia", "analizar-peticion", "visitas-ia"]) {
      expect(MODELO_CLAUDE_POR_FUNCION[f], f).toBe(CLAUDE_SONNET);
      expect(AJUSTES_IA_POR_FUNCION[f], f).toBeTruthy();
    }
  });
  it("solo modelos de Claude actuales, sin sufijo de fecha", () => {
    for (const m of Object.values(MODELO_CLAUDE_POR_FUNCION)) expect(m).toMatch(/^claude-(haiku|sonnet|opus)-5-5$/);
  });
});

describe("claudeDisponible y claveIA", () => {
  it("Claude se usa si hay clave y no se ha forzado OpenAI", () => {
    expect(claudeDisponible(SOLO_OPENAI)).toBe(false);
    expect(claudeDisponible(SOLO_CLAUDE)).toBe(true);
    expect(claudeDisponible(env({ ANTHROPIC_API_KEY: "  " }))).toBe(false);
    expect(claudeDisponible(env({ ANTHROPIC_API_KEY: "sk-ant-x", IA_PROVEEDOR: "OpenAI" }))).toBe(false);
  });
  it("claveIA: la de OpenAI del proceso si existe; si solo hay Claude, una marca que NO es la clave", () => {
    expect(claveIA("chat", env({ OPENAI_API_KEY: "general", OPENAI_API_KEY_CHAT: "del-chat", ANTHROPIC_API_KEY: "sk-ant-x" }))).toBe("del-chat");
    expect(claveIA("otros", SOLO_CLAUDE)).toBe(MARCA_CLAVE_CLAUDE);
    expect(claveIA("otros", SOLO_CLAUDE)).not.toContain("sk-ant");
    expect(claveIA("otros", env({}))).toBe("");
  });
});

describe("resolverModeloIA", () => {
  const elegidoDefecto = (modelo: string) => ({ modelo, respaldo: null, origen: "defecto" as const });

  it("con las dos claves: Claude, y de respaldo el modelo de OpenAI de siempre", () => {
    expect(resolverModeloIA("rrss-ia", elegidoDefecto(CLAUDE_SONNET), "gpt-4.1-mini", { claude: true, openai: true }))
      .toEqual({ modelo: CLAUDE_SONNET, respaldo: "gpt-4.1-mini", origen: "defecto" });
  });
  it("sin clave de Claude: todo sigue en OpenAI, sin respaldo inventado", () => {
    expect(resolverModeloIA("rrss-ia", elegidoDefecto(CLAUDE_SONNET), "gpt-4.1-mini", { claude: false, openai: true }))
      .toEqual({ modelo: "gpt-4.1-mini", respaldo: null, origen: "defecto" });
  });
  it("solo Claude: sin respaldo", () => {
    expect(resolverModeloIA("rrss-ia", elegidoDefecto(CLAUDE_SONNET), "gpt-4.1-mini", { claude: true, openai: false }))
      .toEqual({ modelo: CLAUDE_SONNET, respaldo: null, origen: "defecto" });
  });
  it("lo elegido en Super Admin manda mientras su proveedor tenga clave", () => {
    const tabla = { modelo: "gpt-5.6-luna", respaldo: "gpt-5.4-mini", origen: "tabla" as const };
    expect(resolverModeloIA("ocr-trabajo", tabla, "gpt-5.6-luna", { claude: true, openai: true })).toEqual(tabla);
    // Elegido de OpenAI pero sin su clave: se usa el de Claude de la función.
    expect(resolverModeloIA("ocr-trabajo", tabla, "gpt-5.6-luna", { claude: true, openai: false }))
      .toEqual({ modelo: CLAUDE_HAIKU, respaldo: null, origen: "defecto" });
  });
  it("sin ninguna clave devuelve lo elegido (la función avisará)", () => {
    const e = elegidoDefecto(CLAUDE_SONNET);
    expect(resolverModeloIA("rrss-ia", e, "gpt-4.1-mini", { claude: false, openai: false })).toBe(e);
  });
});

describe("configModeloIA", () => {
  it("tabla vacía + clave de Claude → el modelo de Claude de la función", async () => {
    expect(await configModeloIA("chat-facturas", "gpt-5.4-mini", { cliente: clienteCon(null), env: LAS_DOS, proceso: "chat" }))
      .toEqual({ modelo: CLAUDE_SONNET, respaldo: "gpt-5.4-mini", origen: "defecto" });
  });
  it("tabla vacía sin clave de Claude → nada cambia", async () => {
    expect(await modeloIA("chat-facturas", "gpt-5.4-mini", { cliente: clienteCon(null), env: SOLO_OPENAI, proceso: "chat" })).toBe("gpt-5.4-mini");
  });
  it("IA_PROVEEDOR=openai vuelve atrás sin desplegar", async () => {
    const forzado = env({ OPENAI_API_KEY: "sk-openai", ANTHROPIC_API_KEY: "sk-ant-x", IA_PROVEEDOR: "openai" });
    expect(await modeloIA("ocr-trabajo", "gpt-5.6-luna", { cliente: clienteCon(null), env: forzado, proceso: "ocr" })).toBe("gpt-5.6-luna");
  });
  it("un modelo elegido en la tabla se respeta", async () => {
    expect(await configModeloIA("newsletter-ia", "gpt-4.1-mini", { cliente: clienteCon({ modelo: "claude-opus-5-5", modelo_respaldo: null }), env: LAS_DOS }))
      .toEqual({ modelo: "claude-opus-5-5", respaldo: "gpt-4.1-mini", origen: "tabla" });
  });
  it("función sin reparto (no está en la tabla de Claude) usa el modelo de siempre", async () => {
    expect(await modeloIA("funcion-nueva", "gpt-4.1-mini", { cliente: clienteCon(null), env: LAS_DOS })).toBe("gpt-4.1-mini");
  });
});

describe("modeloUtilizable (asistente de la web)", () => {
  it("modelo de OpenAI guardado + clave de Claude: se respeta lo guardado", () => {
    expect(modeloUtilizable("web-chat", "gpt-5.4-mini", "gpt-5.4-mini", "chatweb", LAS_DOS).modelo).toBe("gpt-5.4-mini");
  });
  it("modelo de Claude guardado sin clave de Claude: cae al de OpenAI", () => {
    expect(modeloUtilizable("web-chat", CLAUDE_SONNET, "gpt-5.4-mini", "chatweb", SOLO_OPENAI)).toEqual({ modelo: "gpt-5.4-mini", respaldo: null, origen: "defecto" });
  });
  it("modelo de Claude guardado con las dos claves: Claude y respaldo en OpenAI", () => {
    expect(modeloUtilizable("web-chat", CLAUDE_SONNET, "gpt-5.4-mini", "chatweb", LAS_DOS)).toEqual({ modelo: CLAUDE_SONNET, respaldo: "gpt-5.4-mini", origen: "tabla" });
  });
});
