/**
 * De hulp op de openbare site: een pagina per app en per onderwerp. De app verwijst ernaar vanaf elk scherm (web/shared/hulpadres.js).
 *
 * De uitleg staat op één plek en dat is niet hier: "Hoe doe ik dat?" komt uit src/wegwijzer/hulp.ts (dezelfde zinnen als in de zoekbalk van de app), wat je
 * kunt instellen uit het menu (web/shared/menu.js) en de tekst over een app uit de app zelf. Een nieuwe app of een nieuw scherm staat er dus vanzelf op.
 * In site/hulp.js staat alleen de indeling, en in site/hulp/<pagina>.html wat er verder te vertellen is. Uitleg: site/LEESMIJ.md.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { plat } from "../src/plat.js";
import { BASIS, vertaalBestand } from "../src/taal/index.js";
import { HULP, ZELFDE, type Hulp } from "../src/wegwijzer/hulp.js";

const TOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lees = (f: string) => fs.readFileSync(path.join(TOP, f), "utf8"), er = (f: string) => fs.existsSync(path.join(TOP, f));
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const web = (f: string): Promise<any> => import(pathToFileURL(path.join(TOP, "web/shared", f)).href);
const { hulpBestand } = (await web("hulplink.js")) as { hulpBestand: (pagina: string) => string }, { hulpPagina } = (await web("hulpadres.js")) as { hulpPagina: (adres: string) => string };

/** Een bestand met alleen gegevens, in deze taal. */
export async function gegevens(taal: string, bestand: string): Promise<any> {
  return import(`data:text/javascript;charset=utf-8,${encodeURIComponent(vertaalBestand(taal, bestand, lees(bestand)))}`);
}

interface App { id: string; naam: string; uitleg: string; kan: string[]; gegevens: string; prive: boolean }
let apps: Record<string, App[]> | undefined;
/** De apps uit Meer; één keer per proces, want de server laden duurt een paar tellen. */
function appsVan(taal: string): App[] {
  if (!apps) {
    const map = fs.mkdtempSync(path.join(os.tmpdir(), "hulp-"));
    try {
      const uit = execFileSync(process.execPath, ["--import", path.join(TOP, "scripts/ts.mjs"), path.join(TOP, "scripts/hulpgegevens.ts")], { cwd: TOP, encoding: "utf8", maxBuffer: 1 << 24, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, NODE_TEST_CONTEXT: undefined, DATA_DIR: map } });
      apps = JSON.parse(uit) as Record<string, App[]>;
    } finally { fs.rmSync(map, { recursive: true, force: true }); }
  }
  return apps[taal];
}

interface Regel { sec?: string; naar?: string; doe?: string; naam: string; sub?: string; als?: string[]; ook?: boolean }
type Menu = Record<string, { naam: string; onder?: string; tab?: string; als?: string[]; regels: Regel[] }>;
interface Pagina { id: string; naam?: string; intro?: string }
interface Groep { naam: string; over: string; beheer?: boolean; paginas: Pagina[]; apps?: string[]; rest?: true | "prive" }
/** Een filmpje bij een pagina (scripts/films.ts); `stappen` zijn de zinnen die je hoort, met de seconde waarop ze beginnen. */
export interface Film { naam: string; pagina: string; titel: string; duur: number; stappen: [number, string][] }
export interface HulpPagina { bestand: string; bron: string }

/** René Tools is een andere app van dezelfde maker; wie hem niet heeft, zegt dat niets. */
const NIET = /René Tools/;
export const anker = (h: Hulp) => plat(h.nl[0]).replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const vul = (s: string, ...w: string[]) => s.replace(/\{(\d)\}/g, (_h, i) => w[Number(i)]);
export const films = (taal: string): Film[] => (er(`site/video/hulp/${taal}.json`) ? JSON.parse(lees(`site/video/hulp/${taal}.json`)) : []);

/** De filmpjes als plaatjes; een tik brengt je naar het filmpje op zijn hulppagina. */
const filmtegels = (lijst: Film[], taal: string) => `<ul>${lijst.map((f) => `<li><a href="${hulpBestand(f.pagina)}#film-${f.naam}"><img src="%%wortel%%video/hulp/${f.naam}-${taal}.webp" width="720" height="1480" alt="" loading="lazy"><span>${esc(f.titel)}</span></a></li>`).join("")}</ul>`;
/** Een paar filmpjes voor de beginpagina; niets als ze er niet zijn. */
export function filmsKort(taal: string, namen: string[], kop: string, alles: string): string {
  const lijst = namen.flatMap((n) => films(taal).filter((f) => f.naam === n));
  return lijst.length ? `<section class="vak filmpjes"><h2>${kop}</h2>${filmtegels(lijst, taal)}<p class="meer"><a href="hulp.html#filmpjes">${alles}</a></p></section>` : "";
}

/** Op welke pagina een vraag staat. Wat over Instellingen zelf gaat, zoals uitloggen, hoort bij de eerste stappen. */
export const paginaVan = (h: { naar: string }) => hulpPagina(h.naar) || "beginnen";

export async function hulp(taal: string): Promise<{ paginas: HulpPagina[]; zoek: string }> {
  const { groepen, kopjes, zin: z } = (await gegevens(taal, "site/hulp.js")).default as { groepen: Groep[]; kopjes: Record<string, [string, string[]][]>; zin: Record<string, string> };
  const menu = (await gegevens(taal, "web/shared/menu.js")).MENU as Menu, basis = (await gegevens(taal, "web/shared/basisapps.js")).BASISAPPS as Record<string, Omit<App, "id" | "naam" | "prive">>;
  const erbij = new Map(appsVan(taal).map((a) => [a.id, a])), inTaal = (h: Hulp) => (taal === "nl" ? h.nl : h.en), alleFilms = films(taal);
  const geplaatst = new Set(groepen.flatMap((g) => g.apps ?? []));
  for (const g of groepen) {
    g.paginas.push(...(g.apps ?? []).map((id) => { if (!erbij.has(id)) throw new Error(`site/hulp.js: de app ${id} bestaat niet`); return { id }; }));
    if (g.rest) g.paginas.push(...[...erbij.values()].filter((a) => !geplaatst.has(a.id) && a.prive === (g.rest === "prive")).map((a) => ({ id: a.id })));
  }
  const naam = (p: Pagina) => p.naam ?? erbij.get(p.id)?.naam ?? p.id, intro = (p: Pagina) => p.intro ?? basis[p.id]?.uitleg ?? erbij.get(p.id)?.uitleg ?? "";
  const vragen = Map.groupBy(HULP.filter((h) => !NIET.test(h.nl.join(" "))), paginaVan);

  /** De weg naar een lijst: "Instellingen, Mijn cloud, Mensen". */
  const weg = (id: string): string[] => { const m = menu[id]; return m.tab ? [vul(z.instellingen, naam(groepen.flatMap((g) => g.paginas).find((p) => p.id === m.tab)!))] : [...(m.onder ? weg(m.onder) : []), m.naam]; };
  const voorBeheer = (id: string): boolean => !!menu[id].als?.includes("eigenaar") || (!!menu[id].onder && voorBeheer(menu[id].onder!));
  const instellen = new Map<string, { weg: string; naam: string; sub: string; label: string }[]>();
  for (const [id, m] of Object.entries(menu)) for (const r of m.regels) {
    if (!r.sec || r.ook || menu[r.sec] || r.als?.some((a) => ["aanbieder", "browser", "vertrek", "gevraagd", "overgezet"].includes(a))) continue;
    const p = hulpPagina(`#instellingen/${r.sec}`), label = voorBeheer(id) || r.als?.includes("eigenaar") ? z.beheer : r.als?.includes("app") ? z.app : "";
    instellen.set(p, [...(instellen.get(p) ?? []), { weg: weg(id).join(", "), naam: r.naam, sub: r.sub ?? "", label }]);
  }

  const zoek: { p: string; t: string; u: string; w?: string; b?: string }[] = [], paginas: HulpPagina[] = [];
  const label = (s: string) => (s ? ` <small class="label">${esc(s)}</small>` : "");
  const vraag = (h: Hulp, beheer: boolean) => { const [t, u] = inTaal(h); return `<details id="${anker(h)}"><summary>${esc(t)}${label(h.als?.includes("eigenaar") && !beheer ? z.beheer : h.als?.includes("app") ? z.app : "")}</summary><p>${esc(u)}</p></details>`; };
  const film = (f: Film) => `<div class="filmpje" id="film-${f.naam}"><video controls playsinline preload="none" width="720" height="1480" poster="%%wortel%%video/hulp/${f.naam}-${taal}.webp" aria-label="${esc(f.titel)}"><source src="%%wortel%%video/hulp/${f.naam}-${taal}.mp4" type="video/mp4"></video><div><h3>${esc(f.titel)}</h3><ol class="stappen">${f.stappen.map(([t, s]) => `<li><button type="button" data-naar="${t}">${esc(s)}</button></li>`).join("")}</ol></div></div>`;

  for (const g of groepen) for (const p of g.paginas) {
    const lijst = vragen.get(p.id) ?? [], app = basis[p.id] ?? erbij.get(p.id), bestand = hulpBestand(p.id), erin = instellen.get(p.id) ?? [], eigen = alleFilms.filter((f) => f.pagina === p.id), delen: string[] = [];
    vragen.delete(p.id); instellen.delete(p.id);
    if (app?.kan?.length) delen.push(`<ul class="kunnen">${app.kan.map((k) => `<li>${esc(k)}</li>`).join("")}</ul>`);
    delen.push(...eigen.map(film));
    if (er(`site/hulp/${p.id}.html`)) delen.push(vertaalBestand(taal, `site/hulp/${p.id}.html`, lees(`site/hulp/${p.id}.html`)));
    if (lijst.length) {
      const indeling = kopjes[p.id], deel = (h: Hulp) => h.naar.split("/")[1] ?? "", blok = (l: Hulp[]) => `<div class="vragen">${l.map((h) => vraag(h, !!g.beheer)).join("")}</div>`;
      const stukken = indeling ? [...indeling.map(([kop, w]) => [kop, lijst.filter((h) => w.includes(deel(h)))] as const), [z.overig, lijst.filter((h) => !indeling.some(([, w]) => w.includes(deel(h))))] as const].filter(([, l]) => l.length) : [];
      delen.push(`<section id="hoe"><h2>${z.hoe}</h2>${indeling ? stukken.map(([kop, l]) => `<h3>${esc(kop)}</h3>${blok(l)}`).join("") : blok(lijst)}</section>`);
    }
    if (erin.length) delen.push(`<section id="instellen"><h2>${z.instellen}</h2>${[...Map.groupBy(erin, (r) => r.weg)].map(([w, l]) => `<p class="weg">${esc(w)}</p><dl class="rij">${l.map((r) => `<div><dt>${esc(r.naam)}</dt><dd>${esc(r.sub)}${label(g.beheer ? "" : r.label)}</dd></div>`).join("")}</dl>`).join("")}</section>`);
    if (app?.gegevens) delen.push(`<section id="gegevens"><h2>${z.gegevens}</h2><p>${esc(app.gegevens)}</p>${erbij.has(p.id) ? `<p class="klein">${z.toevoegen} ${z.toevoegen_niet}</p>` : ""}</section>`);
    const rest = g.paginas.filter((x) => x !== p);
    if (rest.length) delen.push(`<nav class="ook" aria-label="${z.ook}"><h2>${z.ook}</h2><p class="opblad">${rest.map((x) => `<a href="${hulpBestand(x.id)}">${esc(naam(x))}</a>`).join("")}</p></nav>`);
    paginas.push({ bestand, bron: `<title>${esc(naam(p))} | ${z.titel}</title>\n<article class="lees hulp vak">\n<p class="kruimel"><a href="hulp.html">${z.hulp}</a> › ${esc(g.naam)}${label(g.beheer ? z.beheer : "")}</p>\n<h1>${esc(naam(p))}</h1>\n<p class="inleiding">${esc(intro(p))}</p>\n${delen.join("\n")}\n</article>\n` });
    zoek.push({ p: bestand, t: naam(p), u: intro(p), ...(app ? { w: app.kan.join(" ") } : {}) });
    for (const h of lijst) { const [t, u] = inTaal(h); zoek.push({ p: `${bestand}#${anker(h)}`, t, u, w: h.woorden, b: naam(p) }); }
    for (const r of erin) zoek.push({ p: `${bestand}#instellen`, t: r.naam, u: `${r.sub ? `${r.sub}. ` : ""}${r.weg}.`, b: naam(p) });
  }
  // Iets zonder pagina zou niemand vinden. Zet de lijst dan in web/shared/hulpadres.js, of een nieuwe pagina in site/hulp.js.
  if (vragen.size || instellen.size) throw new Error(`Geen pagina in de hulp voor: ${[...new Set([...vragen.keys(), ...instellen.keys()])].join(", ")}. Zet in web/shared/hulpadres.js bij welke pagina dat hoort.`);

  const tegels = groepen.filter((g) => g.paginas.length).map((g) => `<section><h2>${esc(g.naam)}</h2><p class="klein">${esc(g.over)}</p><ul>${g.paginas.map((p) => `<li><a href="${hulpBestand(p.id)}">${esc(naam(p))}</a></li>`).join("")}</ul></section>`).join("");
  const filmpjes = alleFilms.length ? `<section class="filmpjes" id="filmpjes"><h2>${z.filmpjes}</h2><p class="klein">${z.filmpjes_uitleg}</p>${filmtegels(alleFilms, taal)}</section>` : "";
  paginas.unshift({ bestand: "hulp.html", bron: `<title>${z.titel}</title>\n<article class="lees hulp begin vak">\n<h1>${z.hulp}</h1>\n<p class="inleiding">${z.inleiding}</p>\n<form class="zoek" id="zoek" role="search" hidden><label for="zoekveld">${z.zoek}</label><input id="zoekveld" type="search" autocomplete="off" placeholder="${z.voorbeeld}"></form>\n<div id="gevonden" aria-live="polite" data-niets="${z.niets}" hidden></div>\n<div class="onderwerpen">${tegels}</div>\n${filmpjes}\n</article>\n` });
  return { paginas, zoek: JSON.stringify({ zelfde: ZELFDE, regels: zoek }) };
}
/** De tekst van de pagina die je ziet als een adres niet bestaat; in elke taal, want GitHub kent er maar één. */
export async function nietGevonden(taal: string, wortel: string) {
  const { zin: z } = (await gegevens(taal, "site/hulp.js")).default as { zin: Record<string, string> };
  return { titel: z.niet_gevonden, html: `<h2 lang="${taal}">${z.niet_gevonden}</h2><p lang="${taal}">${z.niet_gevonden_uitleg}</p><p><a class="knop" lang="${taal}" href="${wortel}hulp.html">${z.naar_hulp}</a></p>`, basis: taal === BASIS };
}
