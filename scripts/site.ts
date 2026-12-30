/**
 * Bouwt de openbare site (GitHub Pages) uit site/: Nederlands in de hoofdmap, elke andere taal in een eigen map.
 *   npm run site              → build/site
 *   npm run site -- <map>     → een andere map
 * De teksten staan in site/*.html, de vertalingen in taal/<taal>/site/. Prijzen en het oordeel over aanbieders komen uit de code
 * zelf, zodat de site niets anders zegt dan de app. De hulp komt uit scripts/hulp.ts. Uitleg: site/LEESMIJ.md.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type Bundle, DEFAULT_COSTS, HETZNER_BUNDLES } from "../src/broker/config.js";
import { BASIS, boek, streek, TALEN, vertaalBestand, vertaling } from "../src/taal/index.js";
import { filmsKort, gegevens, hulp, nietGevonden } from "./hulp.js";

const TOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ADRES = "https://renevanes.github.io/own-cloud/", REPO = "https://github.com/renevanes/own-cloud";
export const PAGINAS = ["index.html", "mogelijkheden.html", "hoe-het-werkt.html", "prijzen.html", "stand.html", "meedoen.html", "veiligheid.html", "kastje.html"];
/** Aanbieders van servers, in de volgorde van de tabel. Bijwerken als er een bij komt. */
const SERVERS = ["scaleway", "hetzner", "upcloud", "ovh", "transip", "leaseweb", "cyso", "leafcloud", "ionos", "syseleven", "safespring", "elastx", "binero", "exoscale", "infomaniak", "cloudscale", "aws", "azure", "google", "digitalocean", "vultr", "akamai"];

const lees = (f: string) => fs.readFileSync(path.join(TOP, f), "utf8");
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const SERVER = `<svg viewBox="-46 -54 92 110" aria-hidden="true"><rect x="-42" y="-50" width="84" height="102" rx="10" fill="#f4fbf8"/>${[0, 1, 2].map((i) => `<rect x="-32" y="${-38 + i * 28}" width="64" height="20" rx="4" fill="#0f5a44"/><rect x="-27" y="${-31 + i * 28}" width="28" height="6" rx="3" fill="#7fd6b5"/><circle cx="22" cy="${-28 + i * 28}" r="3.500" fill="#ffd45e"/>`).join("")}</svg>`;
const KLUIS = '<svg viewBox="-50 -50 100 104" aria-hidden="true"><path d="M-36 40h14v10h-14zM22 40h14v10H22z" fill="#5f9c86"/><rect x="-46" y="-42" width="92" height="84" rx="11" fill="#8fc9b3"/><rect x="-37" y="-33" width="74" height="66" rx="6" fill="#0f5a44"/><circle r="17" fill="none" stroke="#f4fbf8" stroke-width="6"/><path d="M0-24v48M-24 0h48" stroke="#f4fbf8" stroke-width="5"/></svg>';
const OOG = '<svg viewBox="-46 -40 92 80" aria-hidden="true"><rect x="-40" y="-33" width="80" height="66" rx="13" fill="#f4fbf8"/><path d="M-26 0Q0-26 26 0 0 26-26 0Z" fill="#0f5a44"/><circle r="8" fill="#ffd45e"/></svg>';

/** Wat er op de site te zien is. Elke wijziging hieraan is een nieuwe versie van de site. */
const HULPBRON = ["src/wegwijzer/hulp.ts", "web/shared/menu.js", "web/shared/basisapps.js", "scripts/hulp.ts"];
const INHOUD = ["site", "aanbieders.json", ":(glob)taal/*/site/**", "scripts/site.ts", "src/broker/config.ts", "web/shared/soevereiniteit.js", "web/shared/aanbiederfeiten.js", "web/shared/cra.js", "cra/lekken.json"];
/**
 * Versie en datum van de site komen uit de geschiedenis: het aantal wijzigingen en de dag van de laatste. Niemand houdt dus iets bij, en
 * twee mensen botsen er niet op. Daarvoor is de hele geschiedenis nodig (fetch-depth: 0 in pages.yml).
 */
export function versie() {
  const git = (...a: string[]) => execFileSync("git", a, { cwd: TOP, encoding: "utf8" }).trim();
  // Een controle op GitHub haalt alleen de laatste stand op. Daar klopt het nummer niet, en dat is niet erg: die site komt nergens te staan.
  if (git("rev-parse", "--is-shallow-repository") === "true") return { nummer: "0", datum: new Date() };
  // Versie 1 is de dag dat de site er kwam; oudere wijzigingen aan de prijzen tellen niet mee.
  const sinds = (f: string) => git("log", "--first-parent", "--diff-merges=first-parent", "--diff-filter=A", "-s", "--format=%H", "HEAD", "--", f).split("\n").pop();
  const wijzigingen = (vanaf: string, paden: string[]) => git("rev-list", "--first-parent", `${vanaf}..HEAD`, "--", ...paden).split("\n").filter(Boolean);
  // De bronnen van de hulp tellen mee vanaf de dag dat de hulp erbij kwam.
  const eerste = sinds("site/index.html")!, hulpErbij = sinds("site/hulp.js"), bronnen = hulpErbij ? [...INHOUD, ...HULPBRON] : INHOUD;
  const alle = new Set([...wijzigingen(eerste, INHOUD), ...(hulpErbij ? wijzigingen(hulpErbij, HULPBRON) : [])]);
  return { nummer: String(1 + alle.size), datum: new Date(git("log", "-1", "--first-parent", "--format=%cI", "HEAD", "--", ...bronnen)) };
}

/** Losse zinnen die dit bestand zelf maakt; ze staan in site/zinnen.js, zodat ze net zo vertaald worden als de rest. */
type Zinnen = Record<string, string>;
const zinnen = async (taal: string): Promise<Zinnen> => (await gegevens(taal, "site/zinnen.js")).default;

function film(naam: "kort" | "lang", taal: string, wortel: string, z: Zinnen) {
  const een = (vorm: "breed" | "telefoon", maat: string) => `<video class="${vorm === "breed" ? "liggend" : "staand"}" controls playsinline preload="none" ${maat} poster="${wortel}beeld/${naam}-${vorm}.jpg" aria-label="${esc(z[naam])}"><source src="${wortel}video/${naam}-${vorm}.mp4" type="video/mp4"></video>`;
  return een("breed", 'width="1280" height="720"') + een("telefoon", 'width="720" height="1280"') + (taal !== BASIS ? `<p class="klein">${z.filmtaal}</p>` : "");
}

async function aanbieders(taal: string, z: Zinnen) {
  const { AANBIEDERS, KLASSEN, klasse } = (await import(pathToFileURL(path.join(TOP, "web/shared/soevereiniteit.js")).href)) as any;
  const zoek = taal === BASIS ? () => undefined : vertaling(taal, "web/shared/soevereiniteit.js"), t = (s: string) => esc(zoek(s, true) ?? s), land = new Intl.DisplayNames(streek(taal), { type: "region" });
  const rij = (id: string) => {
    const a = AANBIEDERS[id], k = KLASSEN[klasse(a)];
    return `<tr><th scope="row">${esc(a.naam)}</th><td data-kop="${z.eigenaar}">${t(a.eigenaar.wie)}${a.eigenaar.land ? ` (${land.of(a.eigenaar.land)})` : ""}</td><td data-kop="${z.oordeel}"><span class="oordeel ${k.toon}">${t(k.naam)}</span></td></tr>`;
  };
  return `<table><thead><tr><th scope="col">${z.aanbieder}</th><th scope="col">${z.eigenaar}</th><th scope="col">${z.oordeel}</th></tr></thead><tbody>${SERVERS.map(rij).join("")}</tbody></table>`;
}

const geld = (v: string, taal: string) => Number(v).toLocaleString(streek(taal), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const vul = (s: string, ...w: (string | number)[]) => s.replace(/\{(\d)\}/g, (_h, i) => String(w[Number(i)]));
const bundels = (taal: string, z: Zinnen) => `<div class="bundels">${HETZNER_BUNDLES.map((b) => {
  const i = b.includes, naam = z[`naam_${b.id}`];
  return `<div><h3>${naam}</h3><p class="prijs">€ ${geld(b.monthly.value, taal)}</p><ul><li>${i.dataServers === 1 ? z.een_server : vul(z.servers, i.dataServers)}</li><li>${vul(z.opslag, i.storageGb)}</li><li>${vul(z.mensen, i.users ?? 1)}</li>${b.extraUserMonthly ? `<li>${vul(z.extra, geld(b.extraUserMonthly.value, taal))}</li>` : ""}</ul><p class="klein">${z[`uitleg_${b.id}`]}</p></div>`;
}).join("")}</div>`;

/** Waar een maandbedrag heen gaat, in centen. Wat na kosten en btw overblijft is voor de Dienst, zodat de som altijd klopt. */
export function verdeling(b: Bundle) {
  const c = DEFAULT_COSTS, cent = (n: number) => Math.round(n * 100), totaal = cent(Number(b.monthly.value));
  const servers = cent(b.placement.reduce((som, p) => som + Number(c.servers[p.size]) + (p.provider === "scaleway" ? Number(c.scalewayServerMonthly) : 0), 0));
  const opslag = cent(b.includes.storageGb * Number(c.storageGbMonthly) * b.storage.length), betaling = cent(Number(c.customerMonthly)), btw = totaal - Math.round(totaal / 1.21);
  return { servers, opslag, betaling, service: totaal - btw - servers - opslag - betaling, btw, totaal };
}
function verdelingTabel(taal: string, z: Zinnen) {
  const v = HETZNER_BUNDLES.map(verdeling), rij = (naam: string, k: keyof ReturnType<typeof verdeling>) => `<tr${k === "totaal" ? ' class="totaal"' : ""}><th scope="row">${naam}</th>${v.map((x) => `<td>€ ${geld(String(x[k] / 100), taal)}</td>`).join("")}</tr>`;
  return `<table class="bedragen"><thead><tr><th scope="col">${z.per_maand}</th>${HETZNER_BUNDLES.map((b) => `<th scope="col">${z[`naam_${b.id}`]}</th>`).join("")}</tr></thead><tbody>${rij(z.totaal, "totaal")}${rij(z.kosten_servers, "servers")}${rij(z.kosten_opslag, "opslag")}${rij(z.kosten_betaling, "betaling")}${rij(z.kosten_service, "service")}${rij(z.kosten_btw, "btw")}</tbody></table>`;
}
/** Compleet met vijf mensen: wat het samen kost. */
const SAMEN = 5, compleet = HETZNER_BUNDLES.find((b) => b.id === "compleet")!;
const samen = Number(compleet.monthly.value) + (SAMEN - (compleet.includes.users ?? 1)) * Number(compleet.extraUserMonthly?.value ?? 0);

/**
 * De knop onder de pakketten. Heeft de standaardaanbieder zijn wachtlijst open ("wachtlijst": true in aanbieders.json), dan schrijf je je
 * daar in; anders laat je op GitHub weten dat je interesse hebt.
 */
export type Aanbieder = { url: string; standaard?: boolean; wachtlijst?: boolean };
function interesse(taal: string, z: Zinnen, lijst: Aanbieder[]) {
  const a = lijst.find((x) => x.standaard), open = a?.wachtlijst === true && /^https:\/\/[a-z0-9.-]+\/?$/.test(a.url);
  const naar = open ? `${a!.url.replace(/\/$/, "")}/wachtlijst${taal === BASIS ? "" : `?taal=${taal}`}` : `${REPO}/issues/new`;
  return `<p><a class="knop" href="${naar}">${open ? z.wachtlijst : z.interesse}</a></p>\n<p class="klein">${open ? z.wachtlijst_uitleg : z.interesse_uitleg}</p>`;
}

/** Een opgelost lek (cra/lekken.json), met de tekst in elke andere taal onder de naam van die taal. */
export type Lek = { datum: string; ernst: string; versies: string; opgelost: string; wat: string; gevolg: string; doen: string } & Partial<Record<string, unknown>>;
const datum = (d: string, taal: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(streek(taal), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
function lekken(taal: string, z: Zinnen, lijst: Lek[]) {
  if (!lijst.length) return `<p>${z.geen_lekken}</p>`;
  return [...lijst].sort((a, b) => b.datum.localeCompare(a.datum)).map((l) => {
    const t = { ...l, ...(l[taal] as Partial<Lek> | undefined) };
    return `<h3>${esc(t.wat)}</h3><p>${esc(t.gevolg)}</p><p>${vul(z.lek_versies, esc(l.versies), esc(l.opgelost), datum(l.datum, taal), z[`ernst_${l.ernst}`])} ${esc(t.doen)}</p>`;
  }).join("");
}
/** Tot wanneer er updates komen. Staat er pas als de maker de termijn koos (web/shared/cra.js), en telt vanaf de laatste versie. */
async function termijn(taal: string, z: Zinnen) {
  const { GEKOZEN, STOPT, updatesTot } = (await import(pathToFileURL(path.join(TOP, "web/shared/cra.js")).href)) as any;
  return GEKOZEN ? `<p><b>${vul(z.updates_tot, datum(updatesTot(JSON.parse(lees("changelog.json"))[0].date), taal))}</b>${STOPT ? "" : ` ${z.updates_schuift}`}</p>` : "";
}

/** Bouwt de site en geeft de pagina's terug die er in elke taal zijn. */
export async function bouw(doel: string, lijst: Aanbieder[] = JSON.parse(lees("aanbieders.json")), dicht: Lek[] = JSON.parse(lees("cra/lekken.json"))): Promise<string[]> {
  fs.rmSync(doel, { recursive: true, force: true }); fs.mkdirSync(doel, { recursive: true });
  for (const m of ["video", "beeld"]) fs.cpSync(path.join(TOP, "site", m), path.join(doel, m), { recursive: true });
  fs.copyFileSync(path.join(TOP, "web/icon.svg"), path.join(doel, "icon.svg"));
  fs.copyFileSync(path.join(TOP, "web/fonts/geist-latin-wght-normal.woff2"), path.join(doel, "geist.woff2"));
  fs.copyFileSync(path.join(TOP, "web/fonts/OFL.txt"), path.join(doel, "geist-licentie.txt"));
  fs.writeFileSync(path.join(doel, "stijl.css"), lees("web/shared/tokens.css").replace(/\/fonts\/[\w-]+\.woff2/, "geist.woff2") + lees("site/stijl.css"));
  const merk = /MERK = '(.+?)';/.exec(lees("web/shared/iconen.js"))![1];
  const { NAGEKEKEN } = (await import(pathToFileURL(path.join(TOP, "web/shared/soevereiniteit.js")).href)) as any;
  const v = versie();
  const plek = (taal: string) => (taal === BASIS ? "" : `${taal}/`);
  const url = (taal: string, pagina: string) => ADRES + plek(taal) + (pagina === "index.html" ? "" : pagina);
  let alle: string[] = [];
  for (const taal of TALEN) {
    const map = path.join(doel, plek(taal)), wortel = taal === BASIS ? "" : "../", z = await zinnen(taal);
    fs.mkdirSync(map, { recursive: true });
    fs.writeFileSync(path.join(map, "pagina.js"), vertaalBestand(taal, "site/pagina.js", lees("site/pagina.js")));
    const schil = vertaalBestand(taal, "site/_schil.html", lees("site/_schil.html")), tabel = await aanbieders(taal, z);
    const uitleg = await hulp(taal), bronnen = [...PAGINAS.map((p) => ({ bestand: p, bron: vertaalBestand(taal, `site/${p}`, lees(`site/${p}`)) })), ...uitleg.paginas];
    fs.writeFileSync(path.join(map, "zoek.json"), uitleg.zoek); alle = bronnen.map((b) => b.bestand);
    for (const { bestand: pagina, bron } of bronnen) {
      const titel = /<title>(.*?)<\/title>\s*/.exec(bron)!;
      // De inleiding is ook de omschrijving voor zoekmachines, dus daar staat geen opmaak in.
      const omschrijving = /<p class="inleiding">([^<]*)<\/p>/.exec(bron)![1].replaceAll('"', "&quot;");
      const waarden: Record<string, string> = {
        inhoud: bron.replace(titel[0], ""), titel: titel[1], omschrijving, wortel, taalmap: plek(taal), merk, repo: REPO, versie: v.nummer, bijgewerkt: v.datum.toLocaleDateString(streek(taal), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" }), basis: ADRES, adres: url(taal, pagina), "pagina-js": "pagina.js",
        talen: TALEN.map((t) => `<link rel="alternate" hreflang="${t}" href="${url(t, pagina)}">`).join("\n"),
        taalkeuze: TALEN.filter((t) => t !== taal).map((t) => `<a class="taal" lang="${t}" hreflang="${t}" href="${wortel}${plek(t)}${pagina}">${t === BASIS ? "Nederlands" : boek(t).naam}</a>`).join(" "),
        server: SERVER, kluis: KLUIS, oog: OOG, "video-kort": film("kort", taal, wortel, z), "video-lang": film("lang", taal, wortel, z), filmpjes: filmsKort(taal, ["rondleiding", "mail", "agenda", "toestel"], z.filmpjes, z.filmpjes_alle), aanbieders: tabel, termijn: await termijn(taal, z), lekken: lekken(taal, z, dicht), bundels: bundels(taal, z), interesse: interesse(taal, z, lijst), verdeling: verdelingTabel(taal, z), "samen-totaal": geld(samen.toFixed(2), taal), "samen-per-persoon": geld((samen / SAMEN).toFixed(2), taal),
        "prijs-klein": geld(HETZNER_BUNDLES[0].monthly.value, taal), nagekeken: new Date(`${NAGEKEKEN}T12:00:00Z`).toLocaleDateString(streek(taal), { day: "numeric", month: "long", year: "numeric" }),
      };
      const vulIn = (s: string): string => s.replace(/%%([\w-]+)%%/g, (_h, k) => { if (waarden[k] === undefined) throw new Error(`${pagina}: %%${k}%% bestaat niet`); return vulIn(waarden[k]); });
      const klaar = vulIn(schil).replace(`<a href="${pagina}">`, `<a href="${pagina}" aria-current="page">`).replace(pagina.startsWith("hulp-") ? '<a href="hulp.html">' : /$^/, '<a href="hulp.html" aria-current="true">');
      fs.writeFileSync(path.join(map, pagina), labels(klaar).replace(/€ (?=\d)/g, "€&nbsp;"));
    }
  }
  fs.writeFileSync(path.join(doel, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${TALEN.flatMap((t) => alle.map((p) => `<url><loc>${url(t, p)}</loc></url>`)).join("")}</urlset>\n`);
  fs.writeFileSync(path.join(doel, ".nojekyll"), "");
  // Een oud of verkeerd adres, ook in een submap: daarom met het hele adres erin, en in elke taal.
  const weg = await Promise.all(TALEN.map((t) => nietGevonden(t, ADRES + plek(t))));
  fs.writeFileSync(path.join(doel, "404.html"), `<!doctype html>\n<html lang="${BASIS}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${weg[0].titel}</title><link rel="icon" href="${ADRES}icon.svg" type="image/svg+xml"><link rel="stylesheet" href="${ADRES}stijl.css"></head><body><main class="lees vak">${weg.map((w) => `<section>${w.html}</section>`).join("")}</main></body></html>\n`);
  return alle;
}

/** Op een telefoon staat een tabel onder elkaar; dan hoort bij elk vakje de kop van zijn kolom. */
const labels = (html: string) => html.replace(/<table[^>]*>.*?<\/table>/gs, (tabel) => {
  const koppen = [...tabel.matchAll(/<th scope="col">(.*?)<\/th>/g)].map((m) => m[1]);
  return tabel.replace(/<tr[^>]*>.*?<\/tr>/gs, (rij) => { let i = 0; return rij.replace(/<td>/g, () => `<td data-kop="${koppen[++i]}">`); });
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const doel = path.resolve(process.argv[2] ?? path.join(TOP, "build/site"));
  await bouw(doel); console.log(`De site staat in ${doel}, versie ${versie().nummer}`);
}
