import { describe, expect, it } from "vitest";
import { ayudaLogin, cifrarContrasena, descifrarContrasena, servidorSugerido, validarCuenta } from "../cuentas.ts";

describe("validarCuenta", () => {
  it("rellena lo habitual y quita los espacios de la contraseña de aplicación de Gmail", () => {
    const v = validarCuenta({ email: "Cristaleria@Gmail.com", contrasena: "abcd efgh ijkl mnop" }, true);
    expect(v).toEqual({
      ok: true,
      datos: {
        id: null, nombre: "cristaleria@gmail.com", email: "cristaleria@gmail.com", servidor: "imap.gmail.com", puerto: 993,
        usuario: "cristaleria@gmail.com", carpeta: "INBOX", activa: true, contrasena: "abcdefghijklmnop",
      },
    });
    expect(servidorSugerido("info@cristaleriabv.com")).toBe("imap.cristaleriabv.com");
  });
  it("rechaza lo que no vale", () => {
    expect(validarCuenta({ email: "no" }, true).ok).toBe(false);
    expect(validarCuenta({ email: "a@b.es" }, true)).toEqual({ ok: false, error: "Falta la contraseña" });
    expect(validarCuenta({ email: "a@b.es", contrasena: "x", puerto: 143 }, true).ok).toBe(false);
    expect(validarCuenta({ email: "a@b.es", contrasena: "x", servidor: "imap mal" }, true).ok).toBe(false);
    expect(validarCuenta({ id: "x", email: "a@b.es" }, false).ok).toBe(false);
    expect(validarCuenta({ id: "5f0c6a52-6d7e-4a1b-9c2d-3e4f5a6b7c8d", email: "a@b.es" }, false).ok).toBe(true);
  });
});

describe("cifrado de la contraseña", () => {
  it("ida y vuelta; con otra clave no se lee", async () => {
    const c = await cifrarContrasena("mi clave", "secreto-largo-1");
    expect(c).toMatch(/^v1\./);
    expect(c).not.toContain("mi clave");
    expect(await descifrarContrasena(c, "secreto-largo-1")).toBe("mi clave");
    await expect(descifrarContrasena(c, "otro-secreto-2")).rejects.toThrow(/Vuelve a escribirla/);
  });
});

describe("ayudaLogin", () => {
  it("en Gmail recuerda la contraseña de aplicación", () => {
    expect(ayudaLogin("imap.gmail.com", "El servidor no acepta el usuario o la contraseña")).toContain("contraseña de aplicación");
  });
});
