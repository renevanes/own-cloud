/** Een nagebootste website van een leverancier, met alles waar een webtaak op kan stuiten: inloggen, cookies, een lijst met facturen, een formulier, een nieuw venster en een bestelknop. */
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface NepWebsite { poort: number; log: string[]; besteld: number; stand: { maand: number; mens: boolean; ander: boolean; uit?: boolean; /** De website kreeg een nieuw menu: zo heet de link naar de facturen nu. */ menu?: string }; sluit: () => Promise<void> }
export const pdf = (n: string) => Buffer.from(`%PDF-1.4\n% factuur ${n}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];

export async function nepWebsite(): Promise<NepWebsite> {
  const w: NepWebsite = { poort: 0, log: [], besteld: 0, stand: { maand: 11, mens: false, ander: false }, sluit: () => new Promise((k) => { srv.closeAllConnections(); srv.close(() => k()); }) };
  const kop = (t: string, s = "") => `<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${t}</title><style>body{font:16px sans-serif;margin:12px}button,a,input,select{font-size:16px;padding:8px;display:inline-block}li{padding:4px}</style><body>${s}`;
  const srv = http.createServer(async (q, r) => {
    const u = new URL(q.url ?? "/", "http://x"), in_ = !w.stand.uit && /ingelogd=ja/.test(q.headers.cookie ?? ""); let lijf = ""; for await (const d of q) lijf += d; w.log.push(`${q.method} ${u.pathname}${u.search}${lijf ? ` ${lijf}` : ""}`);
    const html = (t: string, s: string, extra = {}) => { r.writeHead(200, { "content-type": "text/html; charset=utf-8", ...extra }); r.end(kop(t, s)); };
    if (w.stand.mens) return html("Even controleren", "<h1>Bevestig dat je een mens bent</h1>");
    if (u.pathname === "/login" && q.method === "POST") { const f = new URLSearchParams(lijf); if (f.get("wachtwoord") !== "geheim-123") return html("Inloggen", "<p role=alert>Klopt niet</p>"); w.stand.uit = false; r.writeHead(303, { location: "/overzicht", "set-cookie": ["ingelogd=ja; Path=/; HttpOnly", "volger=1; Path=/; Max-Age=999999"] }); return r.end(); }
    if (u.pathname.endsWith(".pdf") && in_) { r.writeHead(200, { "content-type": "application/pdf", ...(u.searchParams.has("open") ? {} : { "content-disposition": `attachment; filename="factuur-${u.pathname.slice(1, -4)}.pdf"` }) }); return r.end(pdf(u.pathname)); }
    if (u.pathname === "/bestel" && q.method === "POST") { w.besteld++; return html("Bedankt", "<h1>Je bestelling is geplaatst</h1>"); }
    if (u.pathname === "/zoek") return html("Zoeken", `<h1>Resultaat voor ${u.searchParams.get("q")} vanaf ${u.searchParams.get("van")} in ${u.searchParams.get("soort")}</h1>`);
    if (!in_) return html("Inloggen", `<div id="cookiemelding" style="position:fixed;inset:0;background:#fff"><p>Wij gebruiken cookies.</p><button onclick="this.parentElement.remove()">Alles accepteren</button><button onclick="this.parentElement.remove()">Weigeren</button></div>
      <h1>Inloggen</h1><form method="post" action="/login"><label>E-mail <input name="email" type="email"></label><br><label>Wachtwoord <input name="wachtwoord" type="password"></label><br><button>Inloggen</button></form>`);
    if (u.pathname === "/facturen") {
      const m = w.stand.maand, regel = (i: number) => { const x = ((m - i) % 12 + 12) % 12; return `<li><span>${MAANDEN[x]}</span> <a href="/2026-${x + 1}.pdf">Factuur ${MAANDEN[x]} 2026</a></li>`; };
      return html("Facturen", `<h1>Facturen</h1>${w.stand.ander ? "<p>Tijdelijk niet beschikbaar</p>" : `<ul>${[0, 1, 2].map(regel).join("")}</ul>`}<p><a href="/open.pdf?open" target="_blank">Voorwaarden</a> <button onclick="const a=document.createElement('a');a.href=window.URL.createObjectURL(new Blob(['a;b']));a.download='overzicht.csv';a.click()">Exporteer</button></p>`);
    }
    if (u.pathname === "/venster") return html("Venster", "<h1>Klein venster</h1><button onclick=\"window.close()\">Sluiten</button>");
    return html("Overzicht", `<h1>Welkom</h1><table><tr><th>Verbruik</th><td>${100 + w.stand.maand} kWh</td></tr><tr><th>Tegoed</th><td>€ 12,50</td></tr></table>
      ${w.stand.menu ? `<ul><li><a href="/venster">Verbruik</a></li><li><a href="/facturen">${w.stand.menu}</a></li><li><a href="/venster">Klantenservice</a></li><li><a href="/venster">Mijn gegevens</a></li></ul>` : ""}
      <nav>${w.stand.menu ? "" : `<a href="/facturen">Mijn facturen</a>`} <button onclick="window.open('/venster','_blank','width=300,height=300')">Klein venster</button></nav>
      <form action="/zoek"><label>Zoekwoord <input name="q"></label><br><label>Vanaf <input name="van"></label><br><label>Soort <select name="soort"><option value="alles">Alles</option><option value="g">Gas</option><option value="s">Stroom</option></select></label><br><button>Zoeken</button></form>
      <form method="post" action="/bestel" onsubmit="return confirm('Weet je het zeker?')"><button>Bestelling plaatsen</button></form><script>localStorage.setItem('gezien','ja')</script>`);
  });
  await new Promise<void>((k) => srv.listen(0, "127.0.0.1", k)); w.poort = (srv.address() as AddressInfo).port; return w;
}
