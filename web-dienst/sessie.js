/** Vragen aan de Dienst. Is de sessie verlopen, dan terug naar het inlogscherm. */
import { setToken, token, zetMe } from "./basis.js";
import { renderLogin } from "./inloggen.js";

export async function api(path, opts = {}) {
  const headers = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Staff ${token}`;
  let r;
  try { r = await fetch(path, { method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }); }
  catch { throw new Error("De dienst is niet bereikbaar. Controleer je verbinding."); }
  if (opts.raw) { if (!r.ok) throw new Error(`Mislukt (${r.status})`); return r; }
  let j = null;
  try { j = await r.json(); } catch { /* geen JSON */ }
  if (r.status === 401 && token && !opts.login) { setToken(null); zetMe(null); renderLogin(); throw new Error("Je bent uitgelogd. Log opnieuw in."); }
  if (!r.ok) throw new Error(j?.error ?? `Mislukt (${r.status})`);
  return j;
}
