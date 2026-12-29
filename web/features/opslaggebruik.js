/**
 * Opslag: waar de ruimte aan opgaat, in GB en in procenten, en wat er weg kan (src/opslag). Wat je weggooit bij Grootste eerst
 * en Dubbele bestanden gaat naar de prullenbak; alleen Opruimen wist definitief, en vraagt dat altijd eerst.
 */
import { bytes } from "/shared/weergave.js";
import { foldSections, phoneScreen } from "./fold.js";

const NAAM = {
  mail: ["Mail", "Berichten met hun bijlagen"], postvakken: ["Extra postvakken", "Mail in de andere postvakken waar je in kunt"], fotos: ["Foto's", ""], videos: ["Video's", ""], bestanden: ["Bestanden", ""], versies: ["Oude versies van bestanden", ""], kluis: ["Kluis", ""], appbackups: ["Back-ups van andere apps", "Ook wat ze de laatste 30 dagen opruimden"],
  import: ["Overstappen", "Opgestuurde bestanden die nog verwerkt worden"], weg: ["Prullenbak en spam", "Kun je hieronder legen"],
  database: ["Database", "Tekst van je mail, agenda, taken, contacten en de zoekindex"], app: ["De applicatie zelf", "Eigen Cloud met alles voor video, pdf en tekstherkenning"],
  assistent: ["Assistent", "Het taalmodel op je server"], tijdelijk: ["Tijdelijk", "Werkruimte en voorbeelden van foto's, ruimt zichzelf op"], resten: ["Resten", "Hoort nergens meer bij, kan weg"], oud: ["Oude databases", "Bewaard na een overname"],
  systeem: ["Systeem van de server", "Linux en de rest van de server"],
};
const OPRUIMEN = {
  mailprullenbak: ["Prullenbak van je mail", "Wil je de prullenbak van je mail definitief legen?"], spam: ["Spam", "Wil je alle spam definitief wissen?"],
  fotoprullenbak: ["Prullenbak van je foto's", "Wil je de foto's en video's in de prullenbak definitief wissen?"], bestandenprullenbak: ["Prullenbak van Bestanden", "Wil je de prullenbak van Bestanden definitief legen?"],
  bestandsversies: ["Oude versies van bestanden", "Wil je alle oude versies van je bestanden wissen? Je bestanden zelf blijven staan."],
  resten: ["Resten op de server", "Dit zijn bestanden van mail en foto's die al gewist zijn. Wil je ze van de server halen?"],
  oud: ["Oude databases", "Deze zijn bewaard toen een andere server het overnam, langer dan een maand geleden. Wil je ze wissen?"],
};
const SOORT = { mail: "Mail", fotos: "Foto of video", bestanden: "Bestand" };
const getal = (n) => Number(n).toLocaleString("nl-NL");
const deel = (n, van) => { const p = van > 0 ? (n / van) * 100 : 0; return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`; };
const PER_KEER = 6, GROOTSTE = 3;

export function createOpslaggebruik({ api, esc, section, openers, melding, reloadMail, photosChanged, houdBij }) {
  const root = section("opslaggebruik", "Opslag"), fold = { open: "Waar het aan opgaat" };
  let o = null, groot = null, dubbel = null, toon = PER_KEER, beurt = 0;
  const $ = (s) => root.querySelector(s);

  /** Eén regel per onderdeel: naam, hoeveel, welk deel, en een balk die dat deel laat zien. Op de telefoon klappen de kleine onderdelen dicht. */
  function balken(delen) {
    const totaal = delen.reduce((n, d) => n + d.bytes, 0), rij = [...delen].sort((a, b) => b.bytes - a.bytes), klein = phoneScreen() && rij.length > GROOTSTE + 1 ? rij.splice(GROOTSTE) : [];
    const lijst = (l) => `<ul class="opslag-delen">${l.map((d) => {
      const [naam, uitleg] = NAAM[d.id] ?? [d.naam, ""];
      return `<li><p><span class="grow">${esc(naam)}${uitleg ? `<small>${uitleg}</small>` : ""}</span><b>${bytes(d.bytes)}</b><span class="deel">${deel(d.bytes, totaal)}</span></p><div class="kosten-meter" aria-hidden="true"><i style="width:${(d.bytes / totaal) * 100}%"></i></div></li>`;
    }).join("")}</ul>`;
    return `${lijst(rij)}${klein.length ? `<details class="opslag-klein"><summary data-teken="puntjes">Nog ${klein.length} kleinere, samen ${bytes(klein.reduce((n, d) => n + d.bytes, 0))}</summary>${lijst(klein)}</details>` : ""}`;
  }
  function kop() {
    const s = o.schijf, [in_, van] = s ? [s.gebruikt, s.totaal] : [o.telt, o.limiet], pct = van ? (in_ / van) * 100 : 0;
    const vrij = s ? s.vrij : Math.max(0, van - in_);
    return `<div class="kosten-kop"><p><b>${bytes(in_)}</b> in gebruik</p>${van ? `<div class="kosten-meter ${pct >= 90 ? "over" : pct >= 80 ? "bijna" : ""}" role="meter" aria-label="In gebruik" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${Math.min(100, pct)}%"></i></div><p class="muted">${deel(in_, van)} van ${bytes(van)}, nog ${bytes(vrij)} vrij</p>` : ""}</div>`;
  }

  function opruimen() {
    const l = o.opruimen.filter((x) => x.bytes > 0);
    return `${l.length ? `<ul class="feature-list">${l.map((x) => `<li><span class="grow">${OPRUIMEN[x.id][0]}<small>${bytes(x.bytes)}, ${x.aantal === 1 ? "1 item" : `${getal(x.aantal)} items`}</small></span><button type="button" class="ghost" data-wis="${x.id}">Legen</button></li>`).join("")}</ul>` : `<p class="muted">Er valt nu niets op te ruimen.</p>`}
      ${o.cluster ? `<p class="muted">In je back-ups blijft het nog een tijd bewaard. Met de <a href="#instellingen/tijdmachine">Tijdmachine</a> haal je het dan terug.</p>` : ""}`;
  }
  function dubbelen() {
    if (!o.dubbel.aantal) return `<p class="muted">Je hebt geen dubbele bestanden.</p>`;
    if (!dubbel) return `<p class="muted">Bezig met laden…</p>`;
    const plek = (x) => `${esc(x.naam)}${x.in ? ` in ${esc(x.in)}` : ""}`;
    return `<p>Dezelfde inhoud staat ${o.dubbel.aantal === 1 ? "één keer" : `${getal(o.dubbel.aantal)} keer`} te veel. Eén exemplaar blijft altijd staan, de rest gaat naar de prullenbak.</p>
      <button type="button" class="primary" data-dubbel="">Alle dubbele weggooien</button>
      <ul class="feature-list">${dubbel.slice(0, PER_KEER).map((g) => `<li><span class="grow">${esc(g.houd.naam)}<small>Blijft: ${plek(g.houd)}</small><small>Weg: ${g.weg.slice(0, 3).map(plek).join(", ")}${g.aantal > 3 ? ` en nog ${g.aantal - 3}` : ""}</small></span><b class="kosten-bedrag">${bytes(g.bytes)}</b><button type="button" class="ghost" data-dubbel="${g.sha256}">Weggooien</button></li>`).join("")}</ul>
      <p class="muted">Op de server staat dezelfde inhoud maar één keer. Weggooien geeft dus vooral overzicht en ruimte in je limiet.</p>`;
  }
  function grootste() {
    if (!groot) return `<p class="muted">Bezig met laden…</p>`;
    if (!groot.length) return `<p class="muted">Je hebt nog niets bewaard.</p>`;
    return `<ul class="feature-list">${groot.slice(0, toon).map((x, i) => `<li><button type="button" class="link grow" data-open="${i}"><b>${esc(x.naam || "(geen onderwerp)")}</b><small>${SOORT[x.soort]}${x.van ? `, ${esc(x.van)}` : x.in ? `, ${esc(x.in)}` : ""}, ${new Date(x.datum).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" })}</small></button><b class="kosten-bedrag">${bytes(x.bytes)}</b><button type="button" class="ghost" data-weg="${i}" aria-label="Weggooien: ${esc(x.naam)}">Weggooien</button></li>`).join("")}</ul>${groot.length > toon ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}`;
  }

  function teken() {
    const eigen = o.delen.reduce((n, d) => n + d.bytes, 0), kan = o.opruimen.reduce((n, x) => n + x.bytes, 0);
    root.innerHTML = `<h2>Opslag</h2>${kop()}
      ${o.schijf ? `<h3>Waar het aan opgaat</h3>${balken(o.schijf.delen)}<p class="muted">Dit staat op de schijf van je server. Het percentage is het deel van wat in gebruik is.${o.schijf.gespaard >= 1e6 ? ` Je cloud pakt oude mail en documenten vanzelf in. Dat scheelt nu ${bytes(o.schijf.gespaard)}.` : ""} Wat snel moet zijn en wat goedkoper mag, kies je bij <a href="#instellingen/opslagsoorten">Soorten opslag</a>.</p>` : ""}
      <h3 ${o.schijf ? `data-state="${bytes(eigen)}"` : ""}>${o.schijf ? "Wat jij bewaart" : "Waar het aan opgaat"}</h3>${o.delen.length ? balken(o.delen) : `<p class="muted">Je hebt nog niets bewaard.</p>`}
      <h3 data-state="${bytes(kan)}">Opruimen</h3>${opruimen()}
      <h3 data-state="${bytes(o.dubbel.bytes)}">Dubbele bestanden</h3>${dubbelen()}
      <h3>Grootste eerst</h3>${grootste()}
      ${o.mensen?.length ? `<h3>Per persoon</h3>${balken(o.mensen)}<p class="muted">Een limiet stel je in bij <a href="#instellingen/gebruikers">Gebruikers</a>.</p>` : ""}`;
    foldSections(root, fold);
  }

  root.addEventListener("click", async (e) => {
    const k = e.target.closest("button"); if (!k) return;
    const { wis, dubbel: sha, open, weg } = k.dataset;
    try {
      if (k.hasAttribute("data-meer")) { toon += 12; return teken(); }
      if (open !== undefined) return await openen(groot[open]);
      if (wis) {
        if (!confirm(`${OPRUIMEN[wis][1]}\n\nDit kun je hier niet ongedaan maken.`)) return;
        k.disabled = true; const r = await api("/api/opslag/opruimen", { method: "POST", body: { wat: wis } });
        await laad(true); melding(`Opgeruimd: ${bytes(r.bytes)}.`);
        if (wis === "fotoprullenbak") photosChanged(); else if (wis === "mailprullenbak" || wis === "spam") reloadMail();
      } else if (sha !== undefined) {
        k.disabled = true; const r = await api("/api/opslag/dubbel", { method: "POST", body: sha ? { sha256: sha } : {} });
        await laad(); melding(r.aantal === 1 ? "Eén dubbel bestand ligt in de prullenbak." : `${getal(r.aantal)} dubbele bestanden liggen in de prullenbak.`);
      } else if (weg !== undefined) { k.disabled = true; await weggooien(groot[weg]); }
    } catch (err) { k.disabled = false; melding(err.message); }
  });
  async function openen(x) {
    if (x.soort === "fotos") return openers.fotos(x, groot.filter((y) => y.soort === "fotos"));
    return openers[x.soort](x.soort === "bestanden" ? await api(`/api/bestanden/${x.id}`) : x);
  }
  async function weggooien(x) {
    const url = { mail: `/api/mail/messages/${x.id}`, fotos: `/api/photos/${x.id}`, bestanden: `/api/bestanden/${x.id}` }[x.soort], bij = () => { if (x.soort === "mail") reloadMail(); if (x.soort === "fotos") photosChanged(); return laad(); };
    await api(url, { method: "DELETE" }); await bij();
    melding("Ligt in de prullenbak.", async () => {
      await (x.soort === "mail" ? api(url, { method: "PATCH", body: { folder: x.folder } }) : api(`${url}/${x.soort === "fotos" ? "restore" : "terugzetten"}`, { method: "POST" }));
      await bij();
    });
  }

  async function laad(vers = false) {
    const mijn = ++beurt;
    try {
      const nieuw = await api(`/api/opslag${vers ? "?vers=1" : ""}`); if (mijn !== beurt) return;
      o = nieuw; teken();
      const [g, d] = await Promise.all([api("/api/opslag/groot"), o.dubbel.aantal ? api("/api/opslag/dubbel") : { groepen: [] }]); if (mijn !== beurt) return;
      groot = g.items; dubbel = d.groepen; teken();
    } catch (err) { if (mijn === beurt) root.innerHTML = `<h2>Opslag</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  houdBij("opslaggebruik", (knop) => (knop ? laad(true) : false)); // meten kost werk: alleen als je erom vraagt
  return { show: (naam) => { if (naam !== "opslaggebruik") return; toon = PER_KEER; if (!o) root.innerHTML = `<h2>Opslag</h2><p class="muted">Bezig met meten…</p>`; laad(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createOpslaggebruik, instellingen: (d, naam) => d.show(naam) };
