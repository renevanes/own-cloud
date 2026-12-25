// taal: niet vertalen (fouten voor bouwers, in het Engels)
/**
 * Een uitbreiding is één HTML-bestand met alles erin. Bovenaan staat wat het is en wat het nodig heeft:
 *
 *   <script type="application/json" id="eigen-cloud">{ "id": "nl.voorbeeld.weer", "name": "Weer", "version": "1.0.0", … }</script>
 *
 * Dit bestand heeft geen andere onderdelen van de cloud nodig, zodat ook de controle voor bouwers het gebruikt (scripts/uitbreiding.ts).
 */
import crypto from "node:crypto";

export const MAX_BESTAND = 1024 * 1024;
/** Wat een uitbreiding kan vragen. Zichzelf aanmelden voor seintjes kan niet: er draait niets als het venster dicht is. */
export const VRAAGBAAR = ["calendar:read", "calendar:write", "tasks:read", "tasks:write", "notes:read", "notes:write", "contacts:read", "contacts:write", "files:read", "files:write", "photos:read", "mail:read", "mail:draft", "notify:send"] as const;
export type Tekst = string | { nl?: string; en?: string };
export interface Geheim { id: string; name: Tekst; host: string; help?: Tekst }
export interface Manifest {
  id: string; name: Tekst; version: string; description: Tekst; author: string; site?: string; stage?: "stable" | "trial";
  rights: string[]; hosts: string[]; secrets: Geheim[];
}
const mis = (tekst: string): never => { throw Object.assign(new Error(tekst), { statusCode: 400 }); };
const KENT = new Set(["id", "name", "version", "description", "author", "site", "stage", "rights", "hosts", "secrets"]);
const host = (h: unknown) => typeof h === "string" && h.length <= 253 && /^(?=.*\.)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(h);

export function leesManifest(html: string): Manifest {
  if (Buffer.byteLength(html) > MAX_BESTAND) mis("The file is larger than 1 MB");
  const alle = [...html.matchAll(/<script\b[^>]*\bid=["']eigen-cloud["'][^>]*>([\s\S]*?)<\/script>/gi)];
  if (alle.length !== 1) mis('The file needs exactly one <script type="application/json" id="eigen-cloud"> with the manifest');
  let m: any; try { m = JSON.parse(alle[0][1]); } catch (e) { mis(`The manifest is not valid JSON: ${(e as Error).message}`); }
  if (!m || typeof m !== "object" || Array.isArray(m)) mis("The manifest must be an object");
  const vreemd = Object.keys(m).find((k) => !KENT.has(k)); if (vreemd) mis(`Unknown field in the manifest: ${vreemd}`);
  const tekst = (w: unknown, naam: string, max: number, verplicht = true): Tekst => {
    const goed = (s: unknown) => typeof s === "string" && s.trim().length > 0 && s.length <= max && !/[\0-\x1f\x7f]/.test(s);
    if (w === undefined && !verplicht) return "";
    if (goed(w)) return w as string;
    if (w && typeof w === "object" && !Array.isArray(w)) { const o = w as Record<string, unknown>, k = Object.keys(o); if (k.length && k.every((x) => ["nl", "en"].includes(x) && goed(o[x]))) return o as Tekst; }
    return mis(`${naam} must be text of at most ${max} characters, or { "nl": …, "en": … }`);
  };
  if (typeof m.id !== "string" || m.id.length > 100 || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(m.id)) mis("id must look like nl.example.weather");
  if (typeof m.version !== "string" || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(m.version)) mis("version must look like 1.0.0");
  if (typeof m.author !== "string" || !m.author.trim() || m.author.length > 80 || /[\0-\x1f\x7f]/.test(m.author)) mis("author must be text of at most 80 characters");
  if (m.site !== undefined && (typeof m.site !== "string" || m.site.length > 300 || !/^https:\/\/[^\s"<>]+$/.test(m.site))) mis("site must start with https://");
  if (m.stage !== undefined && !["stable", "trial"].includes(m.stage)) mis("stage must be stable or trial");
  const lijst = (w: unknown, naam: string, max: number): any[] => (w === undefined ? [] : Array.isArray(w) && w.length <= max ? w : mis(`${naam} must be a list of at most ${max} items`));
  const rights = lijst(m.rights, "rights", VRAAGBAAR.length), hosts = lijst(m.hosts, "hosts", 5);
  for (const r of rights) if (!(VRAAGBAAR as readonly unknown[]).includes(r)) mis(`Unknown right: ${String(r)}. Choose from ${VRAAGBAAR.join(", ")}`);
  for (const h of hosts) if (!host(h)) mis(`Not a host name: ${String(h)}. Write api.example.com, without https:// and without *`);
  const secrets = lijst(m.secrets, "secrets", 5).map((s): Geheim => {
    if (!s || typeof s !== "object" || !/^[a-z][a-z0-9_]{0,29}$/.test(s.id ?? "")) mis("Every secret needs an id of small letters, such as api_key");
    if (!hosts.includes(s.host)) mis(`Secret ${s.id} needs a host that is also in hosts`);
    return { id: s.id, host: s.host, name: tekst(s.name, `The name of secret ${s.id}`, 60), ...(s.help === undefined ? {} : { help: tekst(s.help, `The help of secret ${s.id}`, 300) }) };
  });
  if (new Set(secrets.map((s) => s.id)).size !== secrets.length) mis("Two secrets have the same id");
  return { id: m.id, name: tekst(m.name, "name", 40), version: m.version, description: tekst(m.description, "description", 300), author: m.author.trim(), ...(m.site ? { site: m.site } : {}), stage: m.stage ?? "stable", rights: [...new Set(rights)], hosts: [...new Set(hosts)], secrets };
}
export const vingerafdruk = (html: string) => crypto.createHash("sha256").update(html).digest("hex");
export const inTaal = (t: Tekst | undefined, taal: string): string => (typeof t === "string" ? t : !t ? "" : (t as Record<string, string>)[taal] ?? t.en ?? t.nl ?? "");

/** Dingen die in het afgesloten venster niet werken. Geen beveiliging (die zit in het venster zelf), wel handig om vooraf te weten. */
export function waarschuwingen(html: string): string[] {
  const uit: string[] = [], zonder = html.replace(/<!--[\s\S]*?-->/g, "");
  if (/<script\b[^>]*\bsrc=/i.test(zonder)) uit.push("A <script src> will not load: put the code in the file");
  if (/<link\b[^>]*\brel=["']?stylesheet/i.test(zonder)) uit.push("A linked stylesheet will not load: put it in a <style>");
  if (/<img\b[^>]*\bsrc=["']?https?:/i.test(zonder)) uit.push("Pictures from the internet will not load: use a data: address");
  if (/<iframe\b/i.test(zonder)) uit.push("An iframe will stay empty");
  if (/(?<![.\w])fetch\s*\(|XMLHttpRequest|new WebSocket/.test(zonder)) uit.push("The page has no network: use cloud.api() and cloud.fetch()");
  if (/\b(?:localStorage|sessionStorage|indexedDB|document\.cookie)\b/.test(zonder)) uit.push("Browser storage is closed: use cloud.storage");
  if (/(?<![.\w])(?:alert|confirm|prompt)\s*\(/.test(zonder)) uit.push("alert, confirm and prompt do nothing here: show it in the page");
  return uit;
}
