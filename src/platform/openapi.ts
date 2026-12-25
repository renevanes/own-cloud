// taal: niet vertalen (de beschrijving voor bouwers is in het Engels)
/** De beschrijving van het koppelvlak, gemaakt uit dezelfde tabel als de routes: als OpenAPI 3.1 voor programma's en als bladzijde om te lezen. */
import type { Punt } from "./punten.js";
import { ALLE } from "./sleutels.js";
import { schema } from "./velden.js";

const INLEIDING = "Connect a program to an Eigen Cloud. Create a key in the cloud under Settings, Connect and extend, Keys, give it only the rights the program needs, and send it as `Authorization: Bearer ec_…`. Times are ISO 8601 with a time zone; lists return `{ items }`. Errors are `{ error }` with a sentence for people and the usual status codes. A key can make 300 requests a minute; after 429, wait as long as Retry-After says. Send an `Idempotency-Key` (8 to 128 letters, digits, - or _) with a change to make retrying safe. New fields may be added at any time; existing ones keep their meaning within v1.";
const FOUT = { description: "Error", content: { "application/json": { schema: { type: "object", required: ["error"], properties: { error: { type: "string" } } } } } };

const antwoord = (p: Punt) => {
  if (p.bestand) return { 200: { description: "The file. Range requests are supported.", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } } };
  if (!p.uit) return { 204: { description: "Done" } };
  const een = schema(p.uit, Object.keys(p.uit), true), lijst = { type: "object", required: ["items"], properties: { items: { type: "array", items: een },
    ...(p.query?.offset || p.pad === "/contacts" ? { total: { type: "integer", description: "Number of items on all pages" } } : {}), ...(p.query?.cursor ? { next: { type: ["string", "null"], description: "Pass as `cursor` for the next page" } } : {}) } };
  return { [status(p)]: { description: "OK", content: { "application/json": { schema: p.lijst ? lijst : een } } } };
};
/** Iets nieuws gemaakt: 201. */
export const status = (p: Punt) => (!p.uit ? 204 : p.methode === "POST" && !/\/(?:complete|reopen|notifications)$/.test(p.pad) ? 201 : 200);

export function omschrijving(punten: Punt[], basis: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const p of punten) {
    const query = p.query ? schema(p.query, [], true).properties as Record<string, { description: string }> : {};
    (paths[p.pad] ??= {})[p.methode.toLowerCase()] = {
      operationId: `${p.methode.toLowerCase()}${p.pad.replace(/[{}]/g, "").replace(/[/-]([a-z])/g, (_m, c: string) => c.toUpperCase())}`,
      tags: [p.groep], summary: p.titel, description: [p.uitleg, p.recht ? `Needs the right \`${p.recht}\`.` : ""].filter(Boolean).join(" "), "x-right": p.recht,
      parameters: [...(p.pad.includes("{id}") ? [{ name: "id", in: "path", required: true, schema: { type: "string" } }] : []),
        ...Object.entries(query).map(([name, { description, ...s }]) => ({ name, in: "query", required: !p.body && !!p.verplicht?.includes(name), description, schema: s }))],
      ...(p.body ? { requestBody: { required: true, content: { "application/json": { schema: schema(p.body, p.verplicht, true) } } } } : {}),
      ...(p.upload ? { requestBody: { required: true, content: { "multipart/form-data": { schema: { type: "object", properties: { file: { type: "string", format: "binary" } } } } } } } : {}),
      responses: { ...antwoord(p), "4XX": FOUT },
    };
  }
  return { openapi: "3.1.0", info: { title: "Eigen Cloud", version: "1", description: INLEIDING }, servers: [{ url: `${basis}/api/v1` }], security: [{ key: [] }],
    components: { securitySchemes: { key: { type: "http", scheme: "bearer", description: `Rights: ${ALLE.join(", ")}` } } }, paths };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const md = (s: string) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const soort = (s: any): string => (s.enum ? s.enum.filter((x: unknown) => x !== null).join(" | ") : s.format ?? (s.type === "array" ? `list of ${soort(s.items)}` : Array.isArray(s.type) ? s.type[0] : s.type)) + (Array.isArray(s.type) ? ", or null" : "");
function tabel(titel: string, s: any): string {
  const rijen = Object.entries<any>(s?.properties ?? {});
  return rijen.length ? `<h4>${titel}</h4><table>${rijen.map(([n, x]) => `<tr><td><code>${esc(n)}</code>${s.required?.includes(n) && titel !== "Result" ? " *" : ""}</td><td>${esc(soort(x))}</td><td>${md(x.description ?? "")}</td></tr>`).join("")}</table>` : "";
}
/** Dezelfde beschrijving om te lezen. Zonder scripts. */
export function bladzijde(punten: Punt[]) {
  const groepen = [...new Set(punten.map((p) => p.groep))];
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Eigen Cloud API</title><style>
:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:820px;margin:0 auto;padding:24px 16px}code{font-size:.9em}nav a{margin-right:12px}details{border-top:1px solid #8884;padding:10px 0}summary{cursor:pointer}summary b{display:inline-block;min-width:62px}summary span{color:#808080}
table{border-collapse:collapse;width:100%;font-size:14px}td{border-top:1px solid #8883;padding:4px 8px 4px 0;vertical-align:top;overflow-wrap:anywhere}h4{margin:12px 0 4px}</style>
<h1>Eigen Cloud API</h1><p>${md(INLEIDING)}</p><p><a href="/api/v1/openapi.json">OpenAPI description</a></p>
<pre><code>curl -H "Authorization: Bearer ec_…" https://your-cloud/api/v1/me</code></pre><nav>${groepen.map((g) => `<a href="#${g}">${g}</a>`).join("")}</nav>
${groepen.map((g) => `<h2 id="${g}">${g}</h2>${punten.filter((p) => p.groep === g).map((p) => `<details><summary><b>${p.methode}</b> <code>${esc(p.pad)}</code> <span>${esc(p.titel)}</span></summary><p>${md([p.uitleg, p.recht ? `Needs the right \`${p.recht}\`.` : "Works with every key."].filter(Boolean).join(" "))}</p>${
    tabel("Query", p.query && schema(p.query, p.body ? [] : p.verplicht, true))}${tabel("Body", p.body && schema(p.body, p.verplicht, true))}${tabel(p.lijst ? "Each item" : "Result", p.uit && schema(p.uit, [], true))}</details>`).join("")}`).join("")}</html>`;
}
