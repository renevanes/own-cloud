import { icoon } from "/shared/iconen.js";
import { bytes, tijd } from "/shared/weergave.js";
import { createGoogleScript } from "./googlescript.js";
import { melding } from "./melding.js";

const SOORTEN = { documenten: "Documenten", fotos: "Foto's", videos: "Video's", geluid: "Geluid", overig: "Al het andere" };
const MB = 1024 ** 2, GROOTTES = [[0, "Geen grens"], [10 * MB, "Tot 10 MB"], [100 * MB, "Tot 100 MB"], [1024 * MB, "Tot 1 GB"]];
/** Wat er in een lijst staat: de titel op de rij, en de uitleg in het venster. */
const LIJST = (d) => ({
  mis: ["Lukte nog niet", "We proberen het vanzelf opnieuw."],
  anders: ["Ook hier gewijzigd", "Wat jij hier wijzigde blijft staan. Verandert het daarna ook bij de dienst, dan komt die versie ernaast, met de naam van de dienst erbij."],
  hierweg: ["Hier weggegooid", "Deze halen we niet opnieuw op. Bij de dienst staan ze er nog."],
  weg: [d.weg, "Deze blijven hier gewoon staan."],
  filter: ["Valt buiten je filter", "Kies bij Filters wat er mee moet."],
  dicht: ["Mag of past niet", d.dicht],
  soort: ["Geen bestand", d.geen],
  buiten: d.buiten,
});
export const GOOGLE = {
  script: true, // kan ook met een script (src/gdrive/script.ts)
  sec: "googledrive", dienst: "google-drive", dlg: "gdriveDlg", titel: "Google Drive bijhouden", koppel: "Google Drive koppelen", uitleg: "Gebruik Google Drive en je cloud naast elkaar. Wat er in Google bij komt of verandert, komt vanzelf hierheen. In Google verandert er niets.",
  alles: "Alles uit Mijn Drive", kijken: "Bezig met kijken wat er in je Drive staat.", weg: "In Google weggegooid", dicht: "Van sommige bestanden staat de eigenaar downloaden niet toe. Bestanden boven 8 GB passen niet in Bestanden.", geen: "Formulieren, sites en snelkoppelingen bestaan alleen bij Google.",
  buiten: ["Niet in Mijn Drive", "Gedeeld met jou, of van een computer. Alleen Mijn Drive komt mee. Maak in Google een kopie in Mijn Drive als je het hier wilt."],
  doel: "Haalde je ditzelfde account al op met Takeout? Kies dan die map, dan komt er niets dubbel. Is het een ander account, kies dan een nieuwe naam.",
};

/** Google Drive, OneDrive (onedrive.js) of andere opslag (opslagdienst.js) bijhouden (src/gdrive): eenmaal aanmelden via Koppelingen, daarna hier mappen en filters kiezen en zien hoe ver het is. */
export function createBijhouden(D, { api, esc, section, metTerugknop, houdBij }, delen) {
  const root = section(D.sec, D.titel), lijsten = LIJST(D), plek = {}, dlg = document.createElement("dialog");
  dlg.className = "dlg"; dlg.id = D.dlg; document.body.append(dlg);
  let data = null, vorige = "";
  const nf = (n) => Number(n).toLocaleString("nl-NL"), bestanden = (n) => (n === 1 ? "1 bestand" : `${nf(n)} bestanden`), $ = (s) => dlg.querySelector(s), bron = (id) => data.bronnen.find((b) => b.id === id);
  const rij = (attr, icon, naam, sub) => `<li><button type="button" class="meer-row" ${attr}>${icoon(icon)}<span class="grow">${esc(naam)}<small>${esc(sub)}</small></span>${icoon("rechts", "chev")}</button></li>`;

  function mappenTekst({ alles, mappen }) {
    const aan = mappen.filter((m) => m.aan).length, uit = mappen.length - aan;
    if (alles) return uit ? `Alles, behalve ${uit === 1 ? "1 map" : `${uit} mappen`}` : D.alles;
    return aan ? (aan === 1 ? mappen.find((m) => m.aan).naam : `${aan} mappen`) : "Nog niets gekozen";
  }
  function filterTekst(k) {
    const soorten = k.soorten.length === Object.keys(SOORTEN).length ? "Alle soorten" : k.soorten.map((s) => SOORTEN[s]).join(", ");
    return [soorten, k.vanaf && `Sinds ${new Date(`${k.vanaf}T12:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" })}`, k.max && (GROOTTES.find(([n]) => n === k.max)?.[1] ?? `Tot ${bytes(k.max)}`)].filter(Boolean).join(" · ");
  }
  /** Zegt een dienst niet wat er veranderde, dan lopen we alle mappen langs. Dat doen we minder vaak als er meer mappen zijn. */
  function hoeVaak(b) {
    const uur = Math.round(b.elke / 36e5); if (!D.kies || !uur) return "";
    return uur === 1 ? " We kijken elk uur." : uur < 24 ? ` We kijken elke ${uur} uur, want er zijn veel mappen.` : " We kijken elke dag, want er zijn veel mappen.";
  }
  function stand(b) {
    if (b.stil && (b.aan || b.lezen)) return "Stilgezet door de eigenaar van je cloud. Wat al binnen is blijft staan.";
    if (b.lezen) return b.gelezen ? `${D.kijken} ${`Al ${bestanden(b.gelezen)} gezien.`}` : D.kijken;
    if (!b.aan && !b.binnen) return b.aantal === 1 ? `Er komt 1 bestand mee, van ongeveer ${bytes(b.bytes)}. Je hebt ${bytes(data.vrij)} vrij.` : b.aantal ? `Er komen ${bestanden(b.aantal)} mee, samen ongeveer ${bytes(b.bytes)}. Je hebt ${bytes(data.vrij)} vrij.` : "Met deze keuze komt er niets mee.";
    if (!b.aan) return `Staat stil. ${bestanden(b.binnen)} binnen.`;
    if (b.bezig) return `${nf(b.binnen)} van ${bestanden(b.aantal)} binnen.`;
    return `${bestanden(b.binnen)} binnen.${b.gekeken ? ` Voor het laatst gekeken om ${tijd(b.gekeken)}.` : ""}${hoeVaak(b)}`;
  }
  /** Zolang de map er nog niet is: wat je hier koos, of anders de omgeving die open staat. */
  const omgevingVan = (b) => b.omgeving ?? plek[b.id] ?? delen.omgevingen.open()?.id ?? data.omgevingen[0]?.id;
  function kaart(b) {
    const past = b.nogBytes < data.vrij, apart = Object.keys(lijsten).filter((w) => b.lijsten[w]), titel = data.bronnen.length > 1 || D.kies ? `<h3>${esc(b.naam)}</h3>` : "";
    return `${titel}<p role="status">${esc(stand(b))}</p>${b.aan && b.aantal ? `<span class="over-balk"><i style="width:${Math.floor((b.binnen / b.aantal) * 100)}%"></i></span>` : ""}
      ${b.fout ? `<p class="note">${esc(b.fout)}${b.opnieuwAanmelden && !b.script ? ' <a href="#instellingen/koppelingen">Naar Koppelingen</a>' : ""}</p>${b.opnieuwAanmelden && b.script ? `<div class="row-actions"><button type="button" class="ghost" data-script="${b.id}">Script opnieuw maken</button></div>` : ""}` : ""}
      ${!b.lezen && !past && !b.fout ? '<p class="note">Dit past niet in je vrije ruimte. Kies minder mappen, of een grens aan de grootte.</p>' : ""}
      <ul class="meer-group">${rij(`data-mappen="${b.id}"`, "map", "Mappen", mappenTekst(b.keuze))}${rij(`data-filters="${b.id}"`, "aanuit", "Filters", filterTekst(b.keuze))}
        ${b.map ? `<li><a class="meer-row" href="#bestanden/${b.map.id}">${icoon("ophalen")}<span class="grow">Komt in Bestanden<small>${esc(b.map.naam)}</small></span>${icoon("rechts", "chev")}</a></li>` : rij(`data-doel="${b.id}"`, "ophalen", "Komt in Bestanden", b.mapnaam + (b.mapBestaat ? ", die is er al" : ""))}
        ${data.omgevingen.length > 1 ? rij(`data-omgeving="${b.id}"`, "wissel", "Omgeving", data.omgevingen.find((o) => o.id === omgevingVan(b))?.naam ?? "") : ""}
        ${b.script || b.samen ? `<li><a class="meer-row" href="#instellingen/bijhouden">${icoon("agenda")}<span class="grow">Agenda's, contacten en taken<small>Uit hetzelfde account</small></span>${icoon("rechts", "chev")}</a></li>` : ""}
        ${apart.length ? rij(`data-letop="${b.id}"`, "info", "Wat niet meekomt of anders is", apart.map((w) => `${lijsten[w][0]}: ${nf(b.lijsten[w])}`).slice(0, 2).join(" · ")) : ""}</ul>
      <div class="row-actions">${b.aan ? `<button type="button" class="ghost" data-nu="${b.id}">Nu kijken</button><button type="button" class="ghost" data-uit="${b.id}">Pauzeren</button>` : `<button type="button" class="primary" data-aan="${b.id}" ${b.opnieuwAanmelden || data.reden ? "disabled" : ""}>${b.binnen ? "Verdergaan" : "Beginnen"}</button>`}</div>`;
  }
  function teken() {
    root.innerHTML = `<header class="sec-head"><h2>${esc(D.titel)}</h2><p class="muted">${esc(D.uitleg)}</p></header>
      ${data.reden ? `<p class="note">${esc(data.reden)}</p>` : ""}${data.bronnen.map(kaart).join("")}
      <div class="row-actions"><button type="button" class="${data.bronnen.length ? "ghost" : "primary"}" data-koppel ${data.reden ? "disabled" : ""}>${data.bronnen.length ? "Nog een account koppelen" : D.koppel}</button></div>`;
  }
  async function laad() {
    data = await api(`/api/gdrive?dienst=${D.dienst}`); const nu = JSON.stringify({ ...data, vrij: Math.round(data.vrij / 1e8) });
    if (nu !== vorige) { vorige = nu; teken(); }
  }
  async function zet(id, body, pad = "", method = "PUT") { const b = await api(`/api/gdrive/${id}${pad}`, { method, body }); data.bronnen = data.bronnen.map((x) => (x.id === id ? b : x)); vorige = ""; teken(); kijkMee(); }

  // ───────── Vensters ─────────
  const kop = (titel, terug = "") => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-act="terug" aria-label="Terug">${icoon("links")}</button>` : ""}<h2 class="grow">${esc(titel)}</h2><button type="button" class="ghost icoonknop" data-act="sluit" aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const open = (html) => { dlg.innerHTML = html; if (!dlg.open) { dlg.showModal(); metTerugknop(dlg); } };
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest('[data-act="sluit"]')) dlg.close(); });
  async function bewaar(werk) {
    const knoppen = [...dlg.querySelectorAll("button")]; knoppen.forEach((b) => { b.disabled = true; }); $(".error").textContent = "";
    try { await werk(); dlg.close(); } catch (e) { $(".error").textContent = e.message; } finally { knoppen.forEach((b) => { b.disabled = false; }); }
  }

  /** Bladeren door de mappen bij de dienst. Een vinkje geldt voor alles in die map, tenzij een map daaronder een eigen keuze heeft. */
  function kiesMappen(id) {
    const k = structuredClone(bron(id).keuze), pad = []; let beurt = 0;
    const eigen = (m) => k.mappen.find((x) => x.id === m), hierAan = () => { for (const p of [...pad].reverse()) { const e = eigen(p.id); if (e) return e.aan; } return k.alles; };
    const onder = (m) => k.mappen.some((x) => x.ouders.includes(m));
    function zetMap(m, aan) {
      // Wie een map kiest, kiest alles wat erin zit.
      k.mappen = k.mappen.filter((x) => x.id !== m.id && !x.ouders.includes(m.id));
      if (aan !== hierAan()) k.mappen.push({ id: m.id, naam: m.naam, aan, ouders: pad.map((p) => p.id) });
    }
    async function toon() {
      const nr = ++beurt, hier = pad.at(-1);
      open(`${kop(hier?.naam ?? "Mappen", pad.length ? "ja" : "")}
        ${hier ? "" : `<label class="check"><input type="checkbox" data-alles ${k.alles ? "checked" : ""}> ${esc(D.alles)}</label>`}<div data-lijst><p class="muted">Laden…</p></div>
        <p class="error" role="alert"></p><div class="row"><small class="grow muted" data-som>${esc(mappenTekst(k))}</small><button type="button" class="primary" data-klaar>Opslaan</button></div>`);
      if (hier) $('[data-act="terug"]').onclick = () => { pad.pop(); void toon(); };
      else $("[data-alles]").onchange = (e) => { k.alles = e.target.checked; k.mappen = []; void toon(); };
      $("[data-klaar]").onclick = () => bewaar(() => zet(id, { keuze: k }));
      let mappen; try { ({ mappen } = await api(`/api/gdrive/${id}/mappen${hier ? `?in=${encodeURIComponent(hier.id)}` : ""}`)); } catch (e) { if (nr === beurt && dlg.open) { $("[data-lijst]").innerHTML = ""; $(".error").textContent = e.message; } return; }
      if (nr !== beurt || !dlg.open) return;
      const vak = $("[data-lijst]");
      vak.innerHTML = mappen.length ? `<ul class="gdrive-mappen">${mappen.map((m, i) => `<li><input type="checkbox" data-kies="${i}" aria-label="${esc(m.naam)}" ${(eigen(m.id)?.aan ?? hierAan()) ? "checked" : ""}><button type="button" class="meer-row" data-in="${i}">${icoon("map")}<span class="grow">${esc(m.naam)}${onder(m.id) ? "<small>Deels gekozen</small>" : ""}</span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>` : '<p class="muted">Hier zijn geen mappen.</p>';
      vak.onchange = (e) => { zetMap(mappen[e.target.dataset.kies], e.target.checked); $("[data-som]").textContent = mappenTekst(k); e.target.closest("li").querySelector("small")?.remove(); };
      vak.onclick = (e) => { const b = e.target.closest("[data-in]"); if (b) { pad.push(mappen[b.dataset.in]); void toon(); } };
    }
    void toon();
  }

  function kiesFilters(id) {
    const k = bron(id).keuze, groottes = GROOTTES.some(([n]) => n === k.max) ? GROOTTES : [...GROOTTES, [k.max, `Tot ${bytes(k.max)}`]];
    open(`${kop("Filters")}<form class="form"><fieldset><legend>Soorten</legend>${Object.entries(SOORTEN).map(([s, naam]) => `<label class="check"><input type="checkbox" name="soort" value="${s}" ${k.soorten.includes(s) ? "checked" : ""}> ${esc(naam)}</label>`).join("")}</fieldset>
      <label>Gewijzigd sinds<input type="date" name="vanaf" value="${esc(k.vanaf ?? "")}"><small>Leeg is alles, hoe oud ook.</small></label>
      <label>Grootte<select name="max">${groottes.map(([n, t]) => `<option value="${n}" ${n === k.max ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      <p class="muted">Wat al binnen is, blijft staan en houden we bij.</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    $("form").onsubmit = (e) => { e.preventDefault(); const f = e.target; void bewaar(() => zet(id, { keuze: { ...k, soorten: [...f.querySelectorAll("[name=soort]:checked")].map((x) => x.value), vanaf: f.vanaf.value || null, max: Number(f.max.value) } })); };
  }
  function kiesDoel(id) {
    const b = bron(id);
    open(`${kop("Komt in Bestanden")}<form class="form"><label>Map<input name="map" maxlength="80" required value="${esc(b.mapnaam)}"><small>${esc(D.doel)}</small></label>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    $("form").onsubmit = (e) => { e.preventDefault(); void bewaar(() => zet(id, { mapnaam: e.target.elements.map.value, ...(b.mapWeg ? begin(id) : {}) })); };
  }
  function kiesOmgeving(id) {
    const b = bron(id), nu = omgevingVan(b);
    open(`${kop("Omgeving")}<form class="form"><label>In welke omgeving hoort dit?<select name="omgeving">${data.omgevingen.map((o) => `<option value="${o.id}" ${o.id === nu ? "selected" : ""}>${esc(o.naam)}</option>`).join("")}</select></label>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    $("form").onsubmit = (e) => { e.preventDefault(); const o = Number(e.target.elements.omgeving.value); void bewaar(async () => { plek[id] = o; if (b.map) await zet(id, { omgeving: o }); else teken(); }); };
  }
  // ───────── Koppelen ─────────
  /** Google kan op twee manieren. Het script is het makkelijkst: dan hoeft er geen project bij Google Cloud te komen. */
  function kiesManier() {
    open(`${kop(D.koppel)}<ul class="meer-group">${rij("data-manier=script", "regels", "Met een script (makkelijkst)", "Twee keer kopiëren en plakken bij Google. Doe dit op een computer.")}${rij("data-manier=project", "sleutel", "Met een eigen project bij Google Cloud", "Meer stappen. Voor wie dat liever zelf beheert.")}</ul><p class="error" role="alert"></p>`);
    $("[data-manier=script]").onclick = () => void script.kies(); $("[data-manier=project]").onclick = () => { dlg.close(); void delen.koppelingen.begin(D.dienst).catch((e) => melding(e.message)); };
  }
  /** Uit een lijst van diensten. Wie voor zijn agenda al is aangemeld, hoeft dat niet nog eens te doen. */
  function kiesDienst() {
    const { gekoppeld, diensten } = data, erbij = async (k) => { try { await api("/api/gdrive", { method: "POST", body: { koppeling: k } }); vorige = ""; await laad(); kijkMee(); } catch (e) { melding(e.message); } };
    open(`${kop(D.koppel)}${gekoppeld.length ? `<ul class="meer-group">${gekoppeld.map((k) => rij(`data-erbij="${esc(k.id)}"`, "vink", k.naam, "Al gekoppeld voor je agenda en contacten")).join("")}</ul>` : ""}
      <ul class="meer-group">${diensten.map((d) => rij(`data-dienst="${esc(d.id)}"`, d.id === D.dienst ? "server" : "wolk", d.naam, d.id === D.dienst ? "Alles met WebDAV" : "")).join("")}</ul>`);
    dlg.querySelectorAll("[data-erbij]").forEach((x) => { x.onclick = () => { dlg.close(); void erbij(x.dataset.erbij); }; });
    dlg.querySelectorAll("[data-dienst]").forEach((x) => { x.onclick = () => { dlg.close(); void delen.koppelingen.begin(x.dataset.dienst, (k) => void erbij(k.id)).catch((e) => melding(e.message)); }; });
  }
  const script = createGoogleScript({ api, esc, dlg, open, kop, gestart: () => kijkMee(), klaar: (mag) => { if (!mag.includes("drive")) location.hash = "instellingen/bijhouden"; } });

  /** Bij het beginnen hoort de omgeving die op het scherm staat. */
  const begin = (id) => { const b = bron(id), o = data.omgevingen.length > 1 && !b.map ? omgevingVan(b) : undefined; return { aan: true, ...(o ? { omgeving: o } : {}) }; };
  function letOp(id) {
    const b = bron(id);
    open(`${kop("Wat niet meekomt of anders is")}<ul class="meer-group">${Object.keys(lijsten).filter((w) => b.lijsten[w]).map((w) => rij(`data-wat="${w}"`, "info", lijsten[w][0], bestanden(b.lijsten[w]))).join("")}</ul>`);
    dlg.querySelectorAll("[data-wat]").forEach((x) => { x.onclick = () => void toonLijst(id, x.dataset.wat).catch((e) => melding(e.message)); });
  }
  async function toonLijst(id, wat, vanaf = 0) {
    const r = await api(`/api/gdrive/${id}/lijst?wat=${wat}&vanaf=${vanaf}`), sub = (i) => i.mis ?? (wat === "dicht" ? (i.groot ? bytes(i.grootte) : "Downloaden mag niet") : i.waar);
    open(`${kop(lijsten[wat][0], "ja")}<p class="muted">${esc(lijsten[wat][1])}</p><ul class="feature-list">${r.items.map((i) => `<li>${i.map ? `<a href="#bestanden/${i.map}" data-act="sluit">${esc(i.naam)}</a>` : `<b>${esc(i.naam)}</b>`}${sub(i) ? `<small>${esc(sub(i))}</small>` : ""}</li>`).join("")}</ul><p class="error" role="alert"></p>
      <div class="row-actions">${wat === "hierweg" ? '<button type="button" class="primary" data-terughalen>Toch weer ophalen</button>' : ""}${vanaf ? '<button type="button" class="ghost" data-blad="-50">Vorige</button>' : ""}${r.meer ? '<button type="button" class="ghost" data-blad="50">Volgende</button>' : ""}</div>`);
    $('[data-act="terug"]').onclick = () => letOp(id);
    dlg.querySelectorAll("[data-blad]").forEach((x) => { x.onclick = () => void toonLijst(id, wat, vanaf + Number(x.dataset.blad)).catch((e) => melding(e.message)); });
    const t = $("[data-terughalen]"); if (t) t.onclick = () => void bewaar(() => zet(id, undefined, "/terughalen", "POST"));
  }

  root.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b || !data) return; const d = b.dataset;
    if (d.mappen) kiesMappen(d.mappen); else if (d.filters) kiesFilters(d.filters); else if (d.doel) kiesDoel(d.doel); else if (d.omgeving) kiesOmgeving(d.omgeving); else if (d.letop) letOp(d.letop);
    else {
      b.disabled = true;
      try { if (d.script) await script.stappen(d.script); else if ("koppel" in d && D.script) kiesManier(); else if ("koppel" in d && D.kies) kiesDienst(); else if ("koppel" in d) await delen.koppelingen.begin(D.dienst); else if (d.aan) await zet(d.aan, begin(d.aan)); else if (d.uit) await zet(d.uit, { aan: false }); else if (d.nu) await zet(d.nu, undefined, "/nu", "POST"); } catch (err) { melding(err.message); }
      b.disabled = false;
    }
  };
  const kijkMee = houdBij(D.sec, async () => { const wacht = await script.kijk(); await laad(); return wacht || data.bronnen.some((b) => !b.fout && (b.lezen || b.bezig)); });

  return { async show(naam) {
    if (naam !== D.sec) return;
    vorige = ""; if (!data) root.innerHTML = `<h2>${esc(D.titel)}</h2><p class="muted">Laden…</p>`;
    try { await laad(); } catch (e) { root.innerHTML = `<h2>${esc(D.titel)}</h2><p class="error">${esc(e.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (kern, delen) => createBijhouden(GOOGLE, kern, delen), instellingen: (d, naam) => d.show(naam) };
