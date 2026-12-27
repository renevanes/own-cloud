import { appNummer } from "../koppelingen/apps.js";

/**
 * Inloggen bij Microsoft voor het lezen van een postvak. Microsoft neemt voor IMAP geen wachtwoorden meer aan, alleen OAuth.
 * We gebruiken de apparaatcode: je tikt een korte code in op microsoft.com en logt daar in. Dat werkt voor elke cloud, op
 * elk adres, zonder geheim in de code.
 *   https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code
 *   https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth
 * Nodig is het app-ID van een registratie bij Microsoft (openbaar, geen geheim). Zie README.md, "Mail kopiëren".
 */

const SCOPE = "https://outlook.office.com/IMAP.AccessAsUser.All offline_access";
const base = () => process.env.MAILKOPIE_TEST_MICROSOFT || "https://login.microsoftonline.com/common/oauth2/v2.0";

export const APP_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** Dezelfde app als voor OneDrive en Outlook. */
export const microsoftAppId = () => appNummer("microsoft");

export class MicrosoftError extends Error {
  /** Opnieuw proberen heeft geen zin: de gebruiker moet zelf opnieuw inloggen. */
  constructor(message: string, readonly loginAgain = false, readonly code = "") { super(message); }
}

export interface Tokens { access: string; refresh: string; expires: number }

async function post(path: string, form: Record<string, string>) {
  let res: Response;
  try {
    res = await fetch(`${base()}/${path}`, { method: "POST", body: new URLSearchParams(form), signal: AbortSignal.timeout(20_000), redirect: "error" });
  } catch { throw new MicrosoftError("Microsoft is nu niet bereikbaar. Probeer het later opnieuw."); }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, body };
}

function fail(body: Record<string, unknown>, status: number): MicrosoftError {
  const code = String(body.error ?? ""), text = String(body.error_description ?? "");
  if (code === "invalid_grant" || code === "interaction_required") return new MicrosoftError("Microsoft wil dat je opnieuw inlogt. Kies 'Opnieuw inloggen'.", true, code);
  if (code === "unauthorized_client" || code === "invalid_client" || /AADSTS(700016|7000218|50059)/.test(text))
    return new MicrosoftError("Microsoft herkent het app-ID niet, of de app mag nog niet zonder geheim inloggen ('Allow public client flows'). Kijk de registratie na.", false, code);
  if (code === "authorization_declined" || code === "access_denied") return new MicrosoftError("Je hebt bij Microsoft geen toestemming gegeven. Probeer het opnieuw.", true, code);
  if (code === "expired_token" || code === "bad_verification_code") return new MicrosoftError("De code is verlopen. Vraag een nieuwe aan.", true, code);
  return new MicrosoftError(`Microsoft gaf een fout (${code || status}).`, false, code);
}

const tokens = (b: Record<string, unknown>, old = ""): Tokens => ({
  access: String(b.access_token ?? ""), refresh: String(b.refresh_token ?? old), expires: Date.now() + (Number(b.expires_in) || 3600) * 1000,
});

export async function startLogin(clientId: string) {
  const r = await post("devicecode", { client_id: clientId, scope: SCOPE });
  if (!r.ok || !r.body.device_code) throw fail(r.body, r.status);
  // Alleen een adres van Microsoft zelf op het scherm zetten.
  let url = String(r.body.verification_uri ?? "");
  try { const u = new URL(url); if (u.protocol !== "https:" || !/(^|\.)(microsoft\.com|microsoftonline\.com|live\.com)$/.test(u.hostname)) throw 0; } catch { url = "https://microsoft.com/devicelogin"; }
  return { deviceCode: String(r.body.device_code), code: String(r.body.user_code), url, interval: Math.max(1, Number(r.body.interval) || 5), expires: Date.now() + (Number(r.body.expires_in) || 900) * 1000 };
}

/** Is er al ingelogd? null = nog niet. */
export async function pollLogin(clientId: string, deviceCode: string): Promise<Tokens | "langzamer" | null> {
  const r = await post("token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: clientId, device_code: deviceCode });
  if (r.ok) return tokens(r.body);
  if (r.body.error === "authorization_pending") return null;
  if (r.body.error === "slow_down") return "langzamer";
  throw fail(r.body, r.status);
}

export async function refreshLogin(clientId: string, refresh: string): Promise<Tokens> {
  const r = await post("token", { grant_type: "refresh_token", client_id: clientId, refresh_token: refresh, scope: SCOPE });
  if (!r.ok) throw fail(r.body, r.status);
  return tokens(r.body, refresh);
}
