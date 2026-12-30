/** Een nagebootste leverancier zoals KPN en Ziggo: inloggen met een code, een vinkje in een webcomponent, een menu, en facturen achter een plaatje of een eigen pagina. */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { pdf } from "./nep-website.js";

export interface NepLeverancier { poort: number; log: string[]; onthouden: boolean; stand: { maand: number }; sluit: () => Promise<void> }
/** Zoals bij KPN: het vakje zit in de component, de tekst staat ernaast. */
export const VINKJE = `<script>customElements.define("mijn-vinkje", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = '<span><input type="checkbox" style="width:20px;height:20px"></span><slot></slot>'; } get checked() { return this.shadowRoot.querySelector("input").checked; } });
  customElements.define("mijn-plaatje", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = '<svg width="24" height="24"><rect width="24" height="24"/></svg>'; } });</script>`;
export const MENU = `<header><nav><a href="/">Overzicht</a> <a href="/facturen">Facturen</a> <a href="/app">Download de app</a></nav></header>`;
/** De nieuwste is een plaatje met een link, de tweede heeft een eigen pagina, de rest is een knop. */
export const lijst = (maand: number) => `<main><h1>Facturen</h1><table>${Array.from({ length: maand }, (_, i) => maand - i).map((n) => `<tr><td>Factuur 2026-${n}</td><td>${n === 2 ? `<button onclick="location.href='/factuur/2'">Pdf bekijken</button>` : n === 1 ? `<button onclick="location.href='/pdf/1.pdf'">Download</button>` : `<a href="/pdf/${n}.pdf"><mijn-plaatje name="ui:file-pdf"></mijn-plaatje></a>`}</td></tr>`).join("")}</table></main><footer><a href="/app">Download onze app</a></footer>`;

export async function nepLeverancier(): Promise<NepLeverancier> {
  const w: NepLeverancier = { poort: 0, log: [], onthouden: false, stand: { maand: 3 }, sluit: () => new Promise((k) => { srv.closeAllConnections(); srv.close(() => k()); }) };
  const srv = http.createServer(async (q, r) => {
    const u = new URL(q.url ?? "/", "http://x"), binnen = /sessie=ja/.test(q.headers.cookie ?? ""); let lijf = ""; for await (const d of q) lijf += d; w.log.push(`${q.method} ${u.pathname}`);
    const html = (s: string) => { r.writeHead(200, { "content-type": "text/html; charset=utf-8" }); r.end(`<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Voorbeeld Telecom</title><style>body{font:16px sans-serif;margin:12px}button,a,input{font-size:16px;padding:8px}</style>${VINKJE}<body>${s}`); };
    if (u.pathname === "/login" && q.method === "POST") return html(`<h1>Vul je code in</h1><form method="post" action="/code"><p>We stuurden een sms.</p><input name="code" inputmode="numeric"><input type="hidden" name="onthoud"><p><mijn-vinkje>Onthoud dit apparaat</mijn-vinkje></p><button onclick="this.form.onthoud.value = document.querySelector('mijn-vinkje').checked">Bevestigen</button></form>`);
    if (u.pathname === "/code" && q.method === "POST") { const f = new URLSearchParams(lijf); if (f.get("code") !== "48213") return html("<p role=alert>De code klopt niet</p>"); w.onthouden = f.get("onthoud") === "true"; r.writeHead(303, { location: "/", "set-cookie": "sessie=ja; Path=/; Max-Age=86400" }); return void r.end(); }
    if (!binnen) return html(`<h1>Welkom</h1><form method="post" action="/login"><label>Mailadres <input name="email" type="email"></label> <button>Volgende</button></form>`);
    const n = /^\/pdf\/(\d+)\.pdf$/.exec(u.pathname)?.[1]; if (n) { r.writeHead(200, { "content-type": "application/pdf", "content-disposition": `attachment; filename="factuur-2026-${n}.pdf"` }); return void r.end(pdf(n)); }
    if (u.pathname === "/facturen") return html(MENU + lijst(w.stand.maand));
    if (u.pathname === "/factuur/2") return html(`${MENU}<main><h1>Factuur 2026-2</h1><p>€ 42,35</p><button onclick="location.href='/pdf/2.pdf'">Download pdf</button></main>`);
    return html(`${MENU}<main><h1>Goedemorgen</h1><p>Je hebt één abonnement.</p></main>`);
  });
  await new Promise<void>((k) => srv.listen(0, "127.0.0.1", k)); w.poort = (srv.address() as AddressInfo).port; return w;
}
