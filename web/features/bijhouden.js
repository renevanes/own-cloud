import { blokStand } from "/shared/binnen.js";
import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { melding } from "./melding.js";

const SOORT = {
  agenda: { kop: "Agenda's", icoon: "agenda", naar: "agenda", knop: "Openen in Agenda", aantal: (n, t) => (n === 1 ? "1 agenda" : `${t} agenda's`), in: (n, t) => (n === 1 ? "1 afspraak" : `${t} afspraken`) },
  contacten: { kop: "Contacten", icoon: "contacten", naar: "contacten", knop: "Openen in Contacten", aantal: (n, t) => (n === 1 ? "1 adresboek" : `${t} adresboeken`), in: (n, t) => (n === 1 ? "1 contact" : `${t} contacten`) },
  taken: { kop: "Taken", icoon: "taken", naar: "taken", knop: "Openen in Taken", aantal: (n, t) => (n === 1 ? "1 takenlijst" : `${t} takenlijsten`), in: (n, t) => (n === 1 ? "1 taak" : `${t} taken`) },
};

/** Agenda's, contacten en taken van een andere dienst bijhouden (src/bijhouden): account koppelen, kiezen wat er meekomt en zien hoe het ervoor staat. */
function maak({ api, esc, section, metTerugknop, houdBij }, delen) {
  const TITEL = "Agenda en contacten bijhouden", root = section("bijhouden", TITEL), dlg = document.createElement("dialog");
  dlg.className = "dlg"; dlg.id = "bijhoudenDlg"; document.body.append(dlg);
  let data = null, vorige = "";
  const nf = (n) => Number(n).toLocaleString("nl-NL"), $ = (s) => dlg.querySelector(s), bron = (id) => data.bronnen.find((b) => b.id === id), aan = (b) => b.plekken.filter((p) => p.aan);
  const rij = (attr, icon, naam, sub, fout) => `<li><button type="button" class="meer-row" ${attr}>${icoon(icon)}<span class="grow">${esc(naam)}${sub ? `<small${fout ? ' class="error"' : ""}>${esc(sub)}</small>` : ""}</span>${icoon("rechts", "chev")}</button></li>`;
  const link = (naar, icon, naam, sub) => `<li><a class="meer-row" href="#${naar}">${icoon(icon)}<span class="grow">${esc(naam)}${sub ? `<small>${esc(sub)}</small>` : ""}</span>${icoon("rechts", "chev")}</a></li>`;
  const samen = (l) => Object.keys(SOORT).map((s) => [s, l.filter((p) => p.soort === s).length]).filter(([, n]) => n).map(([s, n]) => SOORT[s].aantal(n, nf(n))).join(", ");
  const inhoud = (p) => SOORT[p.soort].in(p.aantal, nf(p.aantal));

  function stand(b) {
    if (b.stil) return "Stilgezet door de eigenaar van je cloud. Wat al binnen is blijft staan.";
    if (b.lezen) return "Bezig met kijken wat er is.";
    if (!b.gekozen) return b.plekken.length ? `Gevonden: ${samen(b.plekken)}.` : "Er is niets gevonden.";
    if (!aan(b).length) return "Er komt nu niets mee.";
    if (aan(b).some((p) => p.wacht)) return b.telefoon ? "De app op je telefoon haalt het op." : "Bezig met ophalen.";
    const gelukt = Math.max(0, ...aan(b).map((p) => p.gelukt ?? 0)); return gelukt ? `Alles is bijgewerkt. Voor het laatst gekeken om ${tijd(gelukt)}.` : "";
  }
  /** Wat aandacht vraagt gaat voor. */
  function letOp(b) {
    const l = aan(b), mis = l.filter((p) => p.fout || p.weg).length, dubbel = l.some((p) => p.dubbel);
    return mis ? [mis === 1 ? "Bij 1 lukt het niet" : `Bij ${mis} lukt het niet`, true] : dubbel ? ["Er staan afspraken dubbel", true] : ["Openen, overnemen of terughalen", false];
  }
  function kaart(b) {
    const [zin, let_] = letOp(b);
    return `<h3>${esc(b.naam)}</h3><p role="status">${esc(stand(b))}</p>
      ${b.fout ? `<p class="note">${esc(b.fout)}${b.opnieuwAanmelden ? ' <a href="#instellingen/koppelingen">Naar Koppelingen</a>' : ""}</p>` : ""}
      <ul class="meer-group">${b.gekozen ? rij(`data-kies="${b.id}"`, "vink", "Wat er meekomt", samen(aan(b)) || "Nog niets gekozen") : ""}${aan(b).length ? rij(`data-lijst="${b.id}"`, let_ ? "let-op" : "lijst", "Per agenda en lijst", zin, let_) : ""}
        ${b.bestanden ? link("instellingen/opslagdienst", "map", "Bestanden van deze dienst", "Mappen en filters kiezen") : ""}</ul>
      <div class="row-actions">${b.gekozen ? b.telefoon ? "" : `<button type="button" class="ghost" data-nu="${b.id}">Nu kijken</button>` : b.plekken.length ? `<button type="button" class="primary" data-kies="${b.id}" ${data.reden ? "disabled" : ""}>Kiezen wat er meekomt</button>` : ""}</div>`;
  }
  function teken() {
    root.innerHTML = `<header class="sec-head"><h2>${esc(TITEL)}</h2><p class="muted">Gebruik Google, Microsoft, iCloud, Nextcloud of een andere dienst en je cloud naast elkaar. Wat daar verandert, komt vanzelf hierheen. Daar verandert er niets.</p></header>
      ${data.reden ? `<p class="note">${esc(data.reden)}</p>` : ""}${data.bronnen.map(kaart).join("")}
      <div class="row-actions"><button type="button" class="${data.bronnen.length ? "ghost" : "primary"}" data-koppel ${data.reden ? "disabled" : ""}>${data.bronnen.length ? "Nog een account koppelen" : "Account koppelen"}</button></div>`;
    blokStand(root, data.bronnen.length ? "Gekoppeld" : "");
  }
  function neem(d) { data = d; const nu = JSON.stringify(d); if (nu !== vorige) { vorige = nu; teken(); } }
  const laad = async () => neem(await api("/api/bijhouden"));
  /** Een wijziging op de server; het antwoord is meteen de nieuwe stand. */
  async function zet(pad, body, method = "POST") { const d = await api(`/api/bijhouden/${pad}`, { method, body }); neem(d); kijkMee(); return d; }

  // ───────── Vensters ─────────
  const kop = (titel, terug = "") => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-act="terug" aria-label="Terug">${icoon("links")}</button>` : ""}<h2 class="grow">${esc(titel)}</h2><button type="button" class="ghost icoonknop" data-act="sluit" aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const open = (html) => { dlg.innerHTML = html; if (!dlg.open) { dlg.showModal(); metTerugknop(dlg); } };
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest('[data-act="sluit"]')) dlg.close(); });
  async function bewaar(werk) {
    const knoppen = [...dlg.querySelectorAll("button")]; knoppen.forEach((b) => { b.disabled = true; }); $(".error").textContent = "";
    try { await werk(); } catch (e) { if (dlg.open) $(".error").textContent = e.message; else melding(e.message); } finally { knoppen.forEach((b) => { b.disabled = false; }); }
  }

  /** De diensten komen van de server (src/bijhouden). */
  async function koppel() {
    const { diensten } = await api("/api/koppelingen"), sub = { "dav-server": "Alles met CalDAV of CardDAV", outlook: "Outlook, Hotmail of je werk", "google-agenda": "Ook taken. Inloggen bij Google" };
    // Waar eerst iets ingesteld moet worden staat onderaan. Bij de rest vul je alleen iets in of log je in.
    const later = (d) => (d.app || d.samen) && !d.zelfde, lijst = diensten.filter((d) => d.soort === "agenda").sort((a, b) => later(a) - later(b));
    open(`${kop("Account koppelen")}<ul class="meer-group">${rij("data-telefoon", "telefoon", "Google, met de app op je telefoon", "Agenda's en contacten, zonder inloggen")}${lijst.map((d) => rij(`data-dienst="${esc(d.id)}"`, d.id === "dav-server" ? "server" : "agenda", d.naam, later(d) ? "Moet eerst één keer worden ingesteld" : sub[d.id] ?? "")).join("")}</ul>
      <p class="muted">Alleen een agenda van Outlook, zonder app? Deel hem daar met een link, en kies hier in Agenda voor Agenda volgen.</p><p class="error" role="alert"></p>`);
    // Eerst dit venster dicht (dat is een stap terug), dan pas verder.
    $("[data-telefoon]").onclick = () => { addEventListener("popstate", () => setTimeout(() => { location.hash = "instellingen/telefoon"; }), { once: true }); dlg.close(); };
    dlg.querySelectorAll("[data-dienst]").forEach((x) => { x.onclick = () => { dlg.close(); void delen.koppelingen.begin(x.dataset.dienst, () => void laad().then(kijkMee).catch(() => {})).catch((e) => melding(e.message)); }; });
  }
  /** `na`: wat er nog moet als er gekozen is, zoals de app op je telefoon laten ophalen. */
  function kies(id, na) {
    const b = bron(id), was = new Set(aan(b).map((p) => p.id)), vink = (p) => (b.gekozen ? p.aan : p.voorstel), omg = b.omgeving ?? delen.omgevingen.open()?.id ?? data.omgevingen[0]?.id;
    open(`${kop("Wat er meekomt")}<form class="form">${Object.entries(SOORT).map(([s, S]) => [S, b.plekken.filter((p) => p.soort === s)]).filter(([, l]) => l.length).map(([S, l]) => `<fieldset><legend>${S.kop}</legend>${l.map((p) => `<label class="check"><input type="checkbox" name="plek" value="${p.id}" ${vink(p) ? "checked" : ""}><span>${esc(p.naam)}${p.weg ? "<br><small>Staat daar niet meer</small>" : p.eigen ? "" : "<br><small>Van iemand anders</small>"}</span></label>`).join("")}</fieldset>`).join("")}
      ${data.omgevingen.length > 1 ? `<label>Komt in omgeving<select name="omgeving">${data.omgevingen.map((o) => `<option value="${o.id}" ${o.id === omg ? "selected" : ""}>${esc(o.naam)}</option>`).join("")}</select><small>Geldt voor wat je nu aanvinkt.</small></label>` : ""}
      ${b.telefoon ? `<details class="fold"><summary>Hoe werkt dit?</summary><ul class="feature-list">
        <li>De app leest alleen mee. Aan de agenda's op je telefoon verandert niets.</li>
        <li>In je cloud kun je ze bekijken. Kies later Overnemen als je er hier in wilt schrijven.</li>
        <li>Een telefoon bewaart van Google niet alles van vroeger. Oudere afspraken haal je één keer op bij Importeren.</li>
        <li>Mis je een agenda? Zet dan bij de instellingen van je telefoon aan dat het account zijn agenda bijwerkt.</li>
      </ul></details>` : `<label class="check"><input type="checkbox" name="wissen" ${b.wissen ? "checked" : ""}><span>Weggooien ook hier<br><small>Contacten en taken die daar weggaan, gaan dan hier ook weg. Wat je hier zelf wijzigde blijft.</small></span></label>`}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">${b.gekozen ? "Opslaan" : "Beginnen"}</button></div></form>`);
    $("form").onsubmit = (e) => {
      e.preventDefault(); const f = e.target.elements, nu = [...dlg.querySelectorAll("[name=plek]:checked")].map((x) => Number(x.value)), weg = b.plekken.filter((p) => p.soort === "agenda" && was.has(p.id) && !nu.includes(p.id)).map((p) => p.naam);
      if (weg.length && !confirm(`${weg.join(", ")} hier weghalen? Daar blijft alles staan. Wil je de afspraken hier houden, kies dan eerst Overnemen bij Per agenda en lijst.`)) return;
      void bewaar(async () => { await zet(id, { aan: nu, ...(f.wissen ? { wissen: f.wissen.checked } : {}), ...(f.omgeving ? { omgeving: Number(f.omgeving.value) } : {}) }, "PUT"); dlg.close(); na?.(); });
    };
  }
  const OVER = "Wordt je eigen agenda zodra je telefoon alles nog één keer stuurt";
  const zinVan = (p) => (p.over ? OVER : p.weg ? "Staat daar niet meer" : p.fout ? p.fout : p.wacht ? "Bezig met ophalen" : p.dubbel ? `${inhoud(p)}, ook in ${p.dubbel}` : inhoud(p));
  function lijst(id) {
    open(`${kop("Per agenda en lijst")}<ul class="meer-group">${aan(bron(id)).map((p) => rij(`data-plek="${p.id}"`, SOORT[p.soort].icoon, p.naam, zinVan(p), p.fout || p.weg || p.dubbel)).join("")}</ul>`);
    dlg.querySelectorAll("[data-plek]").forEach((x) => { x.onclick = () => plek(id, Number(x.dataset.plek)); });
  }
  function plek(id, nr) {
    const p = aan(bron(id)).find((x) => x.id === nr), S = p && SOORT[p.soort]; if (!p) return lijst(id);
    open(`${kop(p.naam, "ja")}<p class="muted">${esc(p.wacht ? "Bezig met ophalen" : inhoud(p))}${p.gelukt ? `. ${esc(`Voor het laatst gekeken om ${tijd(p.gelukt)}.`)}` : ""}</p>${p.fout && !p.weg ? `<p class="note">${esc(p.fout)}</p>` : ""}${p.weg ? '<p class="note">Dit staat daar niet meer. Wat hier al is, blijft staan.</p>' : ""}
      ${p.mis ? `<p class="note">${esc(p.mis === 1 ? "1 ding daar konden we niet lezen." : `${nf(p.mis)} dingen daar konden we niet lezen.`)}</p>` : ""}<ul class="meer-group">${link(S.naar, S.icoon, S.knop, "")}
      ${p.dubbel ? rij("data-ontdubbel", "kopieer", "Dubbele afspraken opruimen", `Ze staan ook in ${p.dubbel}, van een eerdere import.`) : ""}${p.hierWeg ? rij("data-terughalen", "terugdraai", "Toch weer ophalen", p.hierWeg === 1 ? "1 heb je hier weggegooid" : `${nf(p.hierWeg)} heb je hier weggegooid`) : ""}
      ${p.soort === "agenda" && !p.over ? rij("data-overnemen", "vast", "Overnemen", "Voortaan hier bijhouden, met herinneringen") : ""}</ul><p class="error" role="alert"></p>`);
    $('[data-act="terug"]').onclick = () => lijst(id); $("ul a").onclick = () => dlg.close();
    const doe = (naam, vraag, na) => { const k = $(`[data-${naam}]`); if (k) k.onclick = () => { if (!vraag || confirm(vraag)) void bewaar(async () => { const d = await zet(["plek", nr, naam].join("/")); dlg.close(); melding(na(d)); }); }; };
    doe("ontdubbel", `Afspraken die precies gelijk zijn, gaan weg uit ${p.dubbel}. Wat daar anders is blijft staan. Doorgaan?`, (d) => (d.opgeruimd === 1 ? "1 dubbele afspraak opgeruimd." : `${nf(d.opgeruimd ?? 0)} dubbele afspraken opgeruimd.`));
    doe("terughalen", "", () => "We halen het weer op.");
    doe("overnemen", "Dit wordt een gewone agenda, waar je alles in kunt wijzigen en herinneringen van krijgt. Wat daar nog verandert komt niet meer mee. Doorgaan?", (d) => (d.bronnen.some((b) => b.plekken.some((x) => x.id === nr && x.over)) ? `${OVER}.` : "Overgenomen. Dit is nu je eigen agenda."));
  }

  root.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b || !data) return; const d = b.dataset;
    if (d.kies) return kies(d.kies); if (d.lijst) return lijst(d.lijst);
    b.disabled = true;
    try { if ("koppel" in d) await koppel(); else if (d.nu) await zet(`${d.nu}/nu`); } catch (err) { melding(err.message); }
    b.disabled = false;
  };
  const kijkMee = houdBij("bijhouden", async () => { await laad(); return data.bronnen.some((b) => !b.fout && (b.lezen || aan(b).some((p) => p.wacht))); });

  return { kies: async (id, na) => { await laad(); kies(id, na); }, async show(naam) {
    if (naam !== "bijhouden") return;
    vorige = ""; if (!data) root.innerHTML = `<h2>${esc(TITEL)}</h2><p class="muted">Laden…</p>`;
    try { await laad(); } catch (e) { root.innerHTML = `<h2>${esc(TITEL)}</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => d.show(naam) };
