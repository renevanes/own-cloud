import { icoon } from "/shared/iconen.js";
import { bytes } from "/shared/weergave.js";
import { knopRij } from "./compliancelijsten.js";
import { foldSections, phoneScreen } from "./fold.js";

/**
 * Bewaartermijnen (src/bewaartermijn): hoe lang een map, een label of een map van je mail blijft, wat tot die tijd niet weg mag, en de lijst met wat nu weg mag.
 * Ook het venster om één bestand of map vast te zetten tot een datum; dat opent vanuit het menu bij een bestand.
 */
const TERMIJN = { "4w": "Vier weken", "3m": "Drie maanden", "6m": "Een half jaar", "12m": "Een jaar", "24m": "Twee jaar", "36m": "Drie jaar", "60m": "Vijf jaar", "84m": "Zeven jaar", "120m": "Tien jaar", "180m": "Vijftien jaar", "240m": "Twintig jaar" };
const MAILMAP = { inbox: "Postvak IN", archive: "Archief", sent: "Verzonden" };
const VANAF = { wijziging: "Vanaf de laatste wijziging", jaar: "Vanaf het einde van dat jaar", komst: "Vanaf dat het in je cloud kwam" }, VANAF_MAIL = { wijziging: "Vanaf de datum van het bericht", jaar: "Vanaf het einde van dat jaar" };
const VAST = { 0: "Mag het gewoon weg", 1: "Kan het niet weg", 2: "Kan het niet weg en niet anders worden" };
const DAARNA = { vraag: "Op een lijst, jij zegt wat weg mag", vanzelf: "Vanzelf naar de prullenbak", niets: "Niets, het blijft staan" };
/** Waarom dit voorstel: zie src/bewaartermijn/voorstel.ts voor de bronnen. */
const WAAROM = {
  sollicitanten: "Gegevens van sollicitanten gaan vier weken na het einde weg. Met hun toestemming mag een jaar.",
  salaris: "Salarisgegevens horen bij je administratie, en die bewaar je zeven jaar.",
  "uit-dienst": "De meeste gegevens van iemand die uit dienst is, bewaar je hooguit twee jaar.",
  administratie: "Je administratie moet je van de Belastingdienst zeven jaar bewaren. Gaat het om een pand, kies dan tien jaar.",
};
/** Wat anderen bij je invullen (src/bewaartermijn/buiten.ts), in het verslag van wat er weg ging. */
const BUITEN = { antwoorden: "Antwoorden op vragenlijsten", boekingen: "Afspraken die iemand zelf maakte", aanvragen: "Aanvragen", klantvragen: "Vragen van klanten" };
const getal = (n) => Number(n).toLocaleString("nl-NL");
const dag = (d) => new Date(typeof d === "string" ? `${d}T12:00:00` : d).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
const bestanden = (n) => (n === 1 ? "1 bestand" : `${getal(n)} bestanden`), berichten = (n) => (n === 1 ? "1 bericht" : `${getal(n)} berichten`);
const tel = (soort, n) => (soort === "map" ? bestanden(n) : berichten(n));
const heet = (r) => (r.soort === "mailmap" ? MAILMAP[r.naam] ?? r.naam : r.soort === "buiten" ? BUITEN[r.naam] ?? r.naam : r.naam);
const PER_BLAD = () => (phoneScreen() ? 6 : 25);

export function createBewaartermijnen({ api, esc, section, melding, reloadMail, houdBij }, delen) {
  const root = section("bewaartermijnen", "Bewaartermijnen"), fold = { open: null };
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "bewaarDlg"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });
  const open = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); dialog.scrollTop = 0; }, $ = (s) => dialog.querySelector(s);
  const kop = (tekst) => `<div class="row"><h3 class="grow">${tekst}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const mis = (err) => { const p = $(".error"); if (dialog.open && p) p.textContent = err.message; else melding(err.message); };
  const kies = (naam, label, keuzes, nu, hulp = "") => `<label>${label}<select name="${naam}">${Object.entries(keuzes).map(([k, t]) => `<option value="${k}" ${String(nu) === k ? "selected" : ""}>${t}</option>`).join("")}</select>${hulp ? `<small class="muted">${hulp}</small>` : ""}</label>`;
  let d = null;

  // ───────── Het scherm ─────────

  const wieEn = (r, tekst) => [r.vanNaam && esc(r.vanNaam), tekst].filter(Boolean).join(". ");
  const BEELD = { map: "map", label: "label" };
  const soort = (r) => (r.soort === "map" ? (r.pad ? `Map in ${esc(r.pad)}` : "Map") : r.soort === "label" ? "Label in je mail" : "Map van je mail");
  function regelRij(r) {
    const stand = r.vast ? `<span class="sv-merk goed">Ligt vast</span>` : r.daarna === "vanzelf" ? `<span class="sv-merk matig">Vanzelf</span>` : "";
    return knopRij(`data-regel="${esc(r.id)}"`, esc(heet(r)), `${wieEn(r, soort(r))}<br>${TERMIJN[r.termijn]}. ${(r.soort === "map" ? VANAF : VANAF_MAIL)[r.vanaf]}.`, stand, BEELD[r.soort] ?? "mail");
  }
  const lijstRij = (r) => knopRij(`data-lijst="${esc(r.id)}"`, esc(heet(r)), r.daarna === "vanzelf" ? `${tel(r.soort, r.open)}. Gaat na twee weken op deze lijst vanzelf weg.` : `${tel(r.soort, r.open)} om te bekijken`, "", BEELD[r.soort] ?? "mail");
  const vastRij = (v) => knopRij(`data-los="${v.bestand}"`, esc(v.naam), wieEn(v, `Tot en met ${dag(v.tot)}${v.reden ? `<br>${esc(v.reden)}` : ""}`), "", "slot");
  const voorstelRij = (v, i) => knopRij(`data-neem="${i}"`, esc(v.naam), WAAROM[v.voorbeeld], "", BEELD[v.soort] ?? "mail");
  /** Kiezen gaat bij Regels: daar kan ook je cloud of je groep het voor je regelen. */
  const buitenRij = (b) => knopRij("data-buiten", "Wat anderen bij je invullen", `Antwoorden op vragenlijsten, afspraken, aanvragen en vragen van klanten.<br>${!b.dagen ? "Blijft altijd." : `Gaat ${b.dagen} dagen na afloop voorgoed weg.`}${b.op ? ` ${b.aantal === 1 ? `Op ${dag(b.op)} is 1 ding aan de beurt.` : `Op ${dag(b.op)} zijn ${getal(b.aantal)} dingen aan de beurt.`}` : ""}`, "", "schrijf");
  const verslagRij = (v) => `<li><span class="grow"><b>${esc(heet(v))}</b><small>${v.soort === "buiten" ? getal(v.aantal) : `${tel(v.soort, v.aantal)}, ${bytes(v.bytes)}`}. ${v.oudste === v.nieuwste ? dag(v.oudste) : `Van ${dag(v.oudste)} tot ${dag(v.nieuwste)}`}.</small><small>${v.door === null ? `Vanzelf op ${dag(v.op)}` : v.door ? `Op ${dag(v.op)}, goedgekeurd door ${esc(v.door)}` : `Op ${dag(v.op)}`}</small></span></li>`;
  function teken() {
    const lijsten = d.regels.filter((r) => r.open), voor = d.voorstellen.slice(0, phoneScreen() ? 2 : 5), wacht = lijsten.reduce((n, r) => n + r.open, 0);
    root.innerHTML = `<h2>Bewaartermijnen</h2>
      <p class="muted">Kies hoe lang iets blijft, en wat tot een datum niet weg mag. Je cloud gooit niets weg zonder dat jij dat koos.</p>
      <h3 data-state="${wacht ? getal(wacht) : "Niets"}">Mag nu weg</h3>${lijsten.length ? `<ul class="meer-group">${lijsten.map(lijstRij).join("")}</ul>` : `<p class="muted">Er is nu niets over zijn bewaartermijn heen.</p>`}
      <h3 data-state="${d.regels.length ? getal(d.regels.length) : "Geen"}">Je termijnen</h3>
        ${d.regels.length ? `<ul class="meer-group">${d.regels.map(regelRij).join("")}</ul>` : `<p class="muted">Voor je mappen en mail koos je nog geen termijn. Alles daarin blijft tot iemand het weggooit.</p>`}
        ${d.buiten ? `<ul class="meer-group">${buitenRij(d.buiten)}</ul>` : ""}
        <p class="row"><button type="button" class="ghost" data-nieuw="map">Voor een map</button><button type="button" class="ghost" data-nieuw="mail">Voor mail</button></p>
        ${voor.length ? `<h4>Voorstellen</h4><ul class="meer-group">${voor.map(voorstelRij).join("")}</ul>` : ""}
      <h3 data-state="${d.vast.length ? getal(d.vast.length) : "Niets"}">Vastgezet tot een datum</h3>
        ${d.vast.length ? `<ul class="meer-group">${d.vast.map(vastRij).join("")}</ul>` : ""}
        <p class="muted">Vastzetten doe je in Bestanden, in het menu bij een bestand of map. Het kan dan niet weg en niet anders worden, door niemand.</p>
        ${d.administratie ? `<p class="muted">${d.administratie === 1 ? "Van je administratie ligt 1 factuur of bonnetje vanzelf vast." : `Van je administratie liggen ${getal(d.administratie)} facturen en bonnetjes vanzelf vast.`}</p>` : ""}
      <h3 data-state="${d.verslag.length ? dag(d.verslag[0].op) : "Nog niets"}">Wat er weg ging</h3>
        ${d.verslag.length ? `<ul class="feature-list">${d.verslag.slice(0, phoneScreen() ? 4 : 20).map(verslagRij).join("")}</ul>` : `<p class="muted">Hier zie je later wat er na zijn termijn weg ging, en wie dat goed vond. Zo kun je laten zien dat je opruimt.</p>`}
      <h3>Goed om te weten</h3><ul>
        <li>${d.prullenbak === 30 ? "Alles gaat eerst naar de prullenbak. Daar kun je het nog dertig dagen terugzetten." : `Alles gaat eerst naar de prullenbak. Daar kun je het nog ${d.prullenbak} dagen terugzetten.`}</li>
        <li>In je back-ups staat het daarna nog. Die lees je niet zomaar terug.</li>
        <li>${d.mailWeg ? `Mail die je zelf weggooit en spam gaan na ${d.mailWeg} dagen voorgoed weg.` : "Mail die je zelf weggooit en spam blijven staan tot iemand de prullenbak leegt."} <a href="#instellingen/afspraken">Dat kies je bij Regels</a>.</li>
        <li>Hoe lang iets mag of moet blijven, hangt af van wat het is. Twijfel je, vraag het dan je boekhouder of jurist.</li></ul>`;
    foldSections(root, fold);
  }
  async function laad() {
    if (!d) root.innerHTML = `<h2>Bewaartermijnen</h2><p class="muted">Bezig met laden…</p>`;
    try { d = await api("/api/bewaartermijnen"); teken(); } catch (err) { if (!d) root.innerHTML = `<h2>Bewaartermijnen</h2><p class="error" role="alert">${esc(err.message)}</p>`; else melding(err.message); }
  }
  /** Na een wijziging. Vanuit Bestanden is dit scherm er nog niet. */
  const bij = () => (d ? laad() : undefined);

  root.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return; const s = b.dataset;
    if (s.lijst) return void lijst(s.lijst);
    if ("buiten" in s) return void (location.hash = "instellingen/afspraken");
    if (s.regel) return kiezen(d.regels.find((r) => r.id === s.regel));
    if (s.los) { const v = d.vast.find((x) => String(x.bestand) === s.los); return void vastzetten({ id: v.bestand, naam: v.naam, isMap: v.isMap }).catch(mis); }
    if (s.nieuw === "map") return delen.bijlagen.kiesMap({ titel: "Voor welke map?", knop: "Deze map", klaar: async (map, naam) => { if (!Number(map)) throw new Error("Open eerst een map"); setTimeout(() => voorMap(map, naam)); } });
    if (s.nieuw === "mail") return voorMail();
    const v = d.voorstellen[s.neem]; if (v) kiezen({ ...d.voorbeelden[v.voorbeeld], soort: v.soort, ding: v.ding, van: v.van, naam: v.naam, waarom: WAAROM[v.voorbeeld] });
  });

  // ───────── Een termijn kiezen ─────────

  /** Voor een map: staat er al een termijn op, dan open je die. */
  async function voorMap(id, naam) {
    try { if (!d) d = await api("/api/bewaartermijnen"); } catch (err) { return mis(err); }
    kiezen(d.regels.find((r) => r.soort === "map" && r.ding === String(id)) ?? { soort: "map", ding: String(id), naam, termijn: "12m", vanaf: "wijziging", vast: 0, daarna: "vraag" });
  }
  function voorMail() {
    const wie = d.wie.filter((w) => w.mail), ding = (w) => [...Object.keys(MAILMAP).map((m) => ["mailmap", m, MAILMAP[m]]), ...w.labels.map((l) => ["label", l, esc(l)])].filter(([s, x]) => !d.regels.some((r) => r.van === w.id && r.soort === s && r.ding === x));
    const keuzes = (w) => { const l = ding(w), groep = (s, naam) => { const er = l.filter(([x]) => x === s); return er.length ? `<optgroup label="${naam}">${er.map(([x, y, t]) => `<option value="${esc(JSON.stringify([x, y]))}">${t}</option>`).join("")}</optgroup>` : ""; }; return groep("label", "Labels") + groep("mailmap", "Mappen"); };
    open(`<form>${kop("Voor welke mail?")}${wie.length > 1 ? `<label>Postvak<select name="van">${wie.map((w) => `<option value="${w.id}">${w.naam ? esc(w.naam) : "Je eigen mail"}</option>`).join("")}</select></label>` : ""}
      <label>Label of map<select name="ding" required>${keuzes(wie[0])}</select><small class="muted">Heeft een bericht een label met een termijn, dan telt die. Heeft het er meer, dan telt de langste.</small></label>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Verder</button></div></form>`);
    const form = $("form"), w = () => wie.find((x) => String(x.id) === form.elements.van?.value) ?? wie[0];
    if (form.elements.van) form.elements.van.onchange = () => { form.elements.ding.innerHTML = keuzes(w()); };
    form.onsubmit = (e) => { e.preventDefault(); if (!form.elements.ding.value) return; const [s, x] = JSON.parse(form.elements.ding.value); kiezen({ soort: s, ding: x, van: w().id, naam: x, termijn: "24m", vanaf: "wijziging", vast: 0, daarna: "vraag" }); };
  }
  function kiezen(r) {
    const map = r.soort === "map", vast = map ? VAST : r.ding === "inbox" && r.soort === "mailmap" ? { 0: VAST[0] } : { 0: VAST[0], 1: VAST[1] };
    open(`<form>${kop("Bewaartermijn")}<p><b>${esc(heet(r))}</b></p>${r.waarom ? `<p class="muted">${r.waarom} <button type="button" class="link" data-niet>Niet nodig</button></p>` : ""}
      ${kies("termijn", "Hoe lang blijft het?", TERMIJN, r.termijn)}${kies("vanaf", "Vanaf wanneer telt dat?", map ? VANAF : VANAF_MAIL, r.vanaf)}
      ${kies("vast", "Tot die tijd", vast, r.vast)}
      ${kies("daarna", "En daarna", DAARNA, r.daarna, "Vanzelf betekent: het staat eerst twee weken op de lijst, en gaat dan naar de prullenbak.")}
      ${map ? `<p class="muted">Dit geldt voor alles in deze map. Heeft een map daarbinnen een eigen termijn, dan telt die.</p>` : ""}
      <p class="error" role="alert"></p><div class="row">${r.id ? `<button type="button" class="ghost danger" data-weg>Weghalen</button>` : ""}<span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`);
    const form = $("form"), losser = (b) => r.id && r.vast > b.vast;
    form.onsubmit = async (e) => {
      e.preventDefault(); const f = form.elements, b = { termijn: f.termijn.value, vanaf: f.vanaf.value, vast: Number(f.vast.value), daarna: f.daarna.value };
      if (losser(b) && !confirm("Hierdoor ligt er minder vast dan nu. Dat komt in het logboek van de cloud. Doorgaan?")) return;
      try {
        const uit = r.id ? await api(`/api/bewaartermijnen/${r.id}`, { method: "PATCH", body: b }) : await api("/api/bewaartermijnen", { method: "POST", body: { ...b, soort: r.soort, ding: r.ding, ...(r.van && !map ? { van: r.van } : {}) } });
        dialog.close(); await bij(); melding(uit.open ? (uit.daarna === "vanzelf" ? `Opgeslagen. Nu op de lijst: ${tel(uit.soort, uit.open)}. Dat gaat over twee weken vanzelf weg.` : `Opgeslagen. Nu op de lijst: ${tel(uit.soort, uit.open)}.`) : "Opgeslagen.");
      } catch (err) { mis(err); }
    };
    $("[data-niet]")?.addEventListener("click", async () => { try { await api("/api/bewaartermijnen/voorstel/weg", { method: "PUT", body: { van: r.van, soort: r.soort, ding: r.ding } }); dialog.close(); await bij(); } catch (err) { mis(err); } });
    $("[data-weg]")?.addEventListener("click", async () => {
      if (!confirm(r.vast ? "Deze bewaartermijn weghalen? Wat erdoor vastlag kan daarna weer weg. Dat komt in het logboek van de cloud." : "Deze bewaartermijn weghalen? Alles blijft dan staan tot iemand het weggooit.")) return;
      try { await api(`/api/bewaartermijnen/${r.id}`, { method: "DELETE" }); dialog.close(); await bij(); melding("De bewaartermijn is weg."); } catch (err) { mis(err); }
    });
  }

  // ───────── De lijst ─────────

  async function lijst(id, blad = 0, zeg = "") {
    let l; const per = PER_BLAD();
    try { l = await api(`/api/bewaartermijnen/${id}/lijst?${new URLSearchParams({ vanaf: blad * per, aantal: per })}`); } catch (err) { return mis(err); }
    if (!l.items.length && blad) return lijst(id, blad - 1, zeg);
    if (!l.aantal) { open(`${kop(esc(heet(l)))}<p role="status">${zeg || "Er staat niets meer op deze lijst."}</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`); return bij(); }
    const leeg = l.soort === "map" ? "(zonder naam)" : "(geen onderwerp)", bladen = Math.ceil(l.aantal / per);
    open(`${kop(esc(heet(l)))}<p>${tel(l.soort, l.aantal)}, samen ${bytes(l.bytes)}. Het oudste is van ${dag(l.oudste)}.</p>
      <p class="muted">${zeg || "Wil je iets toch bewaren, kies dan Houden. Dan vraagt je cloud het over een jaar nog eens."}</p>
      <ul class="feature-list bt-lijst">${l.items.map((x) => `<li><span class="grow">${esc(x.naam || leeg)}<small>${[x.sub && esc(x.sub), dag(x.datum)].filter(Boolean).join(", ")}</small></span><button type="button" class="ghost" data-houd="${x.id}" aria-label="${esc(x.naam || leeg)}: houden">Houden</button></li>`).join("")}</ul>
      ${bladen > 1 ? `<div class="row bt-blad"><button type="button" class="ghost icoonknop" data-blad="${blad - 1}" aria-label="Vorige bladzijde" ${blad ? "" : "disabled"}>${icoon("links")}</button><span>${blad + 1} van ${bladen}</span><button type="button" class="ghost icoonknop" data-blad="${blad + 1}" aria-label="Volgende bladzijde" ${blad + 1 < bladen ? "" : "disabled"}>${icoon("rechts")}</button></div>` : ""}
      <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-alles>Alles houden</button><span class="grow"></span><button type="button" class="primary danger" data-weg>${l.aantal === 1 ? "Naar de prullenbak" : `Alle ${getal(l.aantal)} naar de prullenbak`}</button></div>`);
    dialog.onclick = async (e) => {
      const b = e.target.closest("[data-houd], [data-blad], [data-alles], [data-weg]"); if (!b || !$(".bt-lijst")) return; const s = b.dataset, wat = { dag: l.dag, kenmerk: l.kenmerk };
      if (s.blad) return lijst(id, Number(s.blad));
      b.disabled = true;
      try {
        if (s.houd) { await api(`/api/bewaartermijnen/${id}/houd`, { method: "POST", body: { dingen: [Number(s.houd)] } }); await lijst(id, blad, "Dat blijft. Over een jaar vraagt je cloud het nog eens."); return; }
        if ("alles" in s) { if (!confirm(`Wil je ${tel(l.soort, l.aantal)} nog een jaar houden?`)) return void (b.disabled = false); await api(`/api/bewaartermijnen/${id}/houd`, { method: "POST", body: wat }); dialog.close(); await bij(); return melding("Alles blijft. Over een jaar vraagt je cloud het nog eens."); }
        b.textContent = "Bezig…"; const r = await api(`/api/bewaartermijnen/${id}/weg`, { method: "POST", body: wat });
        dialog.close(); await bij(); if (l.soort !== "map") reloadMail();
        melding(r.bezig ? "Je cloud is nog even bezig. Je kunt gewoon verder." : `${tel(l.soort, r.aantal)} in de prullenbak. Terugzetten kan nog ${l.prullenbak} dagen.`);
      } catch (err) { if (err.status === 409) return lijst(id, 0, esc(err.message)); b.disabled = false; mis(err); }
    };
  }
  dialog.addEventListener("close", () => { dialog.onclick = null; });

  // ───────── Vastzetten tot een datum ─────────

  async function vastzetten(f) {
    const r = await api(`/api/bewaartermijnen/vast/${f.id}`), jaar = new Date().getFullYear(), over = (n) => `${jaar + n}-12-31`, tot = r.eigen?.tot ?? over(7);
    const door = r.slot && (!r.eigen || r.slot.map) ? `<p>${r.slot.map ? `Dit ligt al vast tot en met ${dag(r.slot.tot)}, door de map ${esc(r.slot.map)}.` : `Dit ligt al vast tot en met ${dag(r.slot.tot)}, door een bewaartermijn of iets wat erin zit.`}</p>` : "";
    open(`<form>${kop("Vastzetten tot een datum")}<p><b>${esc(f.naam)}</b></p>${door}
      <p class="muted">${f.isMap ? "Alles in deze map kan dan niet weg en niet anders worden, door niemand. Er mag wel iets bij." : "Dit bestand kan dan niet weg en niet anders worden, door niemand. Een andere naam mag wel."}</p>
      <label>Tot en met<input type="date" name="tot" required min="${new Date().toLocaleDateString("sv-SE")}" max="2099-12-31" value="${esc(tot)}"></label>
      <p class="row bt-snel"><button type="button" class="ghost" data-tot="${over(1)}">Eind volgend jaar</button><button type="button" class="ghost" data-tot="${over(7)}">Zeven jaar</button><button type="button" class="ghost" data-tot="${over(10)}">Tien jaar</button></p>
      <label>Waarom<input name="reden" maxlength="200" value="${esc(r.eigen?.reden ?? "")}" placeholder="Bijvoorbeeld de Belastingdienst" autocomplete="off"></label>
      ${f.isMap ? `<p><button type="button" class="link" data-termijn>${r.regel ? "De bewaartermijn van deze map wijzigen" : "Liever een bewaartermijn voor deze map"}</button></p>` : ""}
      <p class="error" role="alert"></p><div class="row">${r.eigen ? `<button type="button" class="ghost danger" data-los>Slot eraf</button>` : ""}<span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">${r.eigen ? "Opslaan" : "Vastzetten"}</button></div></form>`);
    const form = $("form"), url = `/api/bewaartermijnen/vast/${f.id}`;
    $(".bt-snel").onclick = (e) => { const b = e.target.closest("[data-tot]"); if (b) form.elements.tot.value = b.dataset.tot; };
    $("[data-termijn]")?.addEventListener("click", () => voorMap(f.id, f.naam));
    form.onsubmit = async (e) => {
      e.preventDefault(); const nu = form.elements.tot.value;
      if (r.eigen && nu < r.eigen.tot && !confirm(`Nu ligt het vast tot en met ${dag(r.eigen.tot)}. Eerder loslaten komt in het logboek van de cloud. Doorgaan?`)) return;
      try { await api(url, { method: "PUT", body: { tot: nu, reden: form.elements.reden.value } }); dialog.close(); await bij(); melding(`Ligt vast tot en met ${dag(nu)}.`); } catch (err) { mis(err); }
    };
    $("[data-los]")?.addEventListener("click", async () => {
      if (!confirm("Het slot eraf halen? Dan kan het weer weg en anders worden. Dat komt in het logboek van de cloud.")) return;
      try { await api(url, { method: "DELETE" }); dialog.close(); await bij(); melding("Het slot is eraf."); } catch (err) { mis(err); }
    });
  }

  houdBij("bewaartermijnen", (knop) => (knop ? laad() : false));
  return { show: (naam) => { if (naam === "bewaartermijnen") return laad(); }, vastzetten, voorMap };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createBewaartermijnen, instellingen: (d, naam) => d.show(naam) };
