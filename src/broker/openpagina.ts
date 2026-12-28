/** Een eenvoudige openbare pagina van de Dienst in de huisstijl, zonder script: ontbinden (herroepen.ts), de wachtlijst en een uitnodiging. */
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Ctx } from "./context.js";
import { getBrand } from "./brand.js";
import { taalVan } from "../taal/index.js";
import { vertaalOm } from "../taal/berichten.js";

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/** `vast` om alles wat van een mens komt: dat wordt veilig gemaakt en nooit vertaald. */
export function openPagina(ctx: Ctx, req: FastifyRequest, reply: FastifyReply, status: number, titel: string, inhoud: (vast: (s: unknown) => string) => string, taal = taalVan(req),
  b: { name: string; accentColor?: string | null; logoUrl?: string | null } = getBrand(ctx)) {
  const accent = b.accentColor && /^#[0-9a-f]{6}$/i.test(b.accentColor) ? b.accentColor : "#0c6b4e";
  const html = vertaalOm(taal, (v) => {
    const vast = (s: unknown) => v(esc(s));
    return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titel)}</title><style>
@font-face{font-family:"Geist";font-weight:100 900;font-display:swap;src:url("/beheer/fonts/geist-latin-wght-normal.woff2") format("woff2")}
:root{--bg:#f3f5f4;--panel:#fff;--line:#8b9692;--text:#101916;--muted:#5a6763;--accent:${accent};--fout:#a3231c}
@media (prefers-color-scheme:dark){:root{--bg:#0c1110;--panel:#141b19;--line:#66736e;--text:#e8efec;--muted:#97a7a1;--fout:#ff9d94}}
*{box-sizing:border-box}body{margin:0;font:17px/1.5 "Geist",system-ui,sans-serif;background:var(--bg);color:var(--text)}
main{max-width:34rem;margin:0 auto;padding:28px 20px 48px}h1{font-size:27px;line-height:1.2;margin:4px 0 10px}p{margin:0 0 14px}
.merk{color:var(--muted);font-size:15px;margin:0}label{display:block;font-weight:600;margin:0 0 14px}
input,select,textarea{display:block;width:100%;margin-top:5px;padding:12px;font:inherit;font-weight:400;color:inherit;background:var(--panel);border:1px solid var(--line);border-radius:10px}
textarea{min-height:84px;resize:vertical}label small{font-weight:400}.pot{position:absolute;left:-9999px}.onder{margin-top:14px}
fieldset{border:0;padding:0;margin:0 0 14px}legend{font-weight:600;padding:0;margin:0 0 5px}
label.keus{display:flex;gap:10px;align-items:flex-start;padding:11px 12px;margin:0 0 8px;background:var(--panel);border:1px solid var(--line);border-radius:10px;cursor:pointer}
label.keus:has(:checked){border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}label.keus small{display:block}
input[type=radio],input[type=checkbox]{flex:none;width:20px;height:20px;margin:3px 0 0;accent-color:var(--accent)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}details{margin:0 0 14px}summary{cursor:pointer;font-weight:600;padding:6px 0}
button{font:inherit;font-weight:650;padding:14px 18px;border:0;border-radius:10px;background:${accent};color:#fff;width:100%;cursor:pointer}
a.knop{display:block;text-align:center;font-weight:650;padding:14px 18px;margin:10px 0 6px;border-radius:10px;background:${accent};color:#fff;text-decoration:none}
ol.weg{list-style:none;padding:0;margin:18px 0;counter-reset:n}ol.weg>li{counter-increment:n;padding:14px 16px;margin:0 0 10px;background:var(--panel);border:1px solid var(--line);border-radius:12px}
ol.weg>li>b::before{content:counter(n) ". "}ol.weg small{display:block}.beeld{display:block;max-height:56px;margin:0 0 12px}code{font-size:19px;letter-spacing:.05em}
button.stil{background:none;color:inherit;border:1px solid var(--line);margin-top:12px}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.fout{color:var(--fout);font-weight:600}small{color:var(--muted)}dl{margin:0 0 18px}dt{color:var(--muted);font-size:15px}dd{margin:0 0 8px;font-weight:600;overflow-wrap:anywhere}a{color:inherit}
</style></head><body><main>${b.logoUrl ? `<img class="beeld" src="${esc(b.logoUrl)}" alt="">` : ""}<p class="merk">${vast(b.name)}</p>
${inhoud(vast)}
</main></body></html>`;
  }, { html: true });
  return reply.code(status).type("text/html; charset=utf-8").header("content-security-policy", CSP).header("x-content-type-options", "nosniff")
    .header("referrer-policy", "no-referrer").header("cache-control", "no-store").send(html);
}
