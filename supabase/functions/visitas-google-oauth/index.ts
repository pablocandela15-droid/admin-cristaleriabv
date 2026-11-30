// visitas-google-oauth: vuelta del permiso de Google Calendar (pública, verify_jwt = false). Ver ./logica.ts.
import { panelPorDefecto } from "../_shared/rrss/config.ts";
import { appGoogle } from "../_shared/visitas/google-calendar.ts";
import { contextoDeno } from "../_shared/visitas/contexto.ts";
import { claveTokens } from "../_shared/visitas/servicio.ts";
import { manejarOauthGoogle } from "./logica.ts";

Deno.serve((req: Request) => {
  const env = (n: string) => Deno.env.get(n);
  return manejarOauthGoogle(req, {
    db: contextoDeno("visitas-google-oauth").db,
    app: appGoogle(env),
    claveTokens: claveTokens(env),
    redirectUri: `${(env("SUPABASE_URL") ?? "").replace(/\/+$/, "")}/functions/v1/visitas-google-oauth`,
    panelPorDefecto: panelPorDefecto(env),
  });
});
