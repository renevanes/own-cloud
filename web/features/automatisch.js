import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { when } from "./regels.js";

/**
 * Automatisch: als dit gebeurt, doe dan dat (src/automatisch). Je kiest een voorbeeld of stelt zelf iets samen; allebei komen ze in
 * hetzelfde formulier. Mail alleen sorteren doe je met de mailregels.
 */
const mail = (...voorwaarden) => ({ soort: "mail", voorwaarden: voorwaarden.map(([field, pattern]) => ({ field, pattern })) });
/** `vraag`: het veld dat je bij dit voorbeeld zelf nog invult. */
const VOORBEELDEN = [
  { naam: "Facturen uit mail bewaren", sub: "De pdf in een map, en een taak om te betalen", icoon: "bon", als: mail(["subject", "factuur"], ["attachment", "1"]), dan: [{ soort: "bijlagen", map: "Facturen/{jaar}", pdf: true }, { soort: "taak", titel: "Betalen: {naam}", dagen: 7 }] },
  { naam: "Taak bij mail van iemand", sub: "Zodat je het antwoord niet vergeet", icoon: "taken", als: mail(["from", ""]), dan: [{ soort: "taak", titel: "Antwoorden: {naam}", dagen: 1 }], vraag: "from" },
  { naam: "Melding bij belangrijke mail", sub: "Ook tijdens je stille uren", icoon: "bel", als: mail(["from", ""]), dan: [{ soort: "melding", titel: "{van}: {naam}", altijd: true }], vraag: "from" },
  { naam: "Mail vanzelf in de goede omgeving", sub: "Van een klant, je werk of een club", icoon: "wissel", als: mail(["from", ""]), dan: [{ soort: "omgeving" }], vraag: "from", omgeving: true },
  { naam: "Ticket van een mail", sub: "Mail van iemand komt bij het loket", icoon: "hulp", als: mail(["from", ""]), dan: [{ soort: "ticket", titel: "{naam}" }], vraag: "from", tickets: true },
  { naam: "Bestanden vanzelf opruimen", sub: "Op naam naar de goede map", icoon: "map", als: { soort: "bestand", map: "", naam: "" }, dan: [{ soort: "verplaats", map: "" }], vraag: "naam" },
  { naam: "Voorbereiden op een afspraak", sub: "Een dag ervoor een taak", icoon: "agenda", als: { soort: "afspraak", wanneer: "voor", minuten: 1440, naam: "" }, dan: [{ soort: "taak", titel: "Voorbereiden: {naam}", dagen: 0 }], vraag: "naam" },
  { naam: "Verslag na een afspraak", sub: "Een notitie staat voor je klaar", icoon: "notitie", als: { soort: "afspraak", wanneer: "na", minuten: 0, naam: "" }, dan: [{ soort: "notitie", titel: "{naam} {datum}", tekst: "Besproken:\n\nAfgesproken:\n" }], vraag: "naam" },
  { naam: "Na een taak de volgende", sub: "Vink je iets af, dan komt de volgende stap", icoon: "vink", als: { soort: "taak", naam: "" }, dan: [{ soort: "taak", titel: "", dagen: 1 }], vraag: "naam" },
  { naam: "Bijhouden wat af is", sub: "Elke taak die je afvinkt in één notitie", icoon: "regels", als: { soort: "taak", naam: "" }, dan: [{ soort: "notitie", titel: "Gedaan in {jaar}", tekst: "{datum} {naam}", erbij: true }] },
  { naam: "Elke week een weekplan", sub: "Maandagochtend een nieuwe notitie", icoon: "klok", als: { soort: "tijd", elke: "week", dag: 1, om: "08:00" }, dan: [{ soort: "notitie", titel: "Weekplan {datum}", tekst: "Dit moet af:\n\nDit mag:\n" }] },
];
const LEEG = { mail: () => mail(["from", ""]), bestand: () => ({ soort: "bestand" }), taak: () => ({ soort: "taak" }), afspraak: () => ({ soort: "afspraak", wanneer: "voor", minuten: 1440 }), tijd: () => ({ soort: "tijd", elke: "dag", om: "08:00" }) };
const ALS = { mail: "Er komt mail binnen", bestand: "Er komt een bestand in Bestanden", taak: "Ik vink een taak af", afspraak: "Er is een afspraak", tijd: "Op een vast moment" };
const DAN = { taak: "Maak een taak", notitie: "Schrijf een notitie", melding: "Geef een melding", agenda: "Zet iets in de agenda", ticket: "Maak een ticket", bijlagen: "Bewaar de bijlagen", verplaats: "Verplaats het bestand", omgeving: "Zet het gesprek in een omgeving" };
const NIEUW = { taak: { titel: "{naam}", dagen: null }, notitie: { titel: "{naam}", tekst: "" }, melding: { titel: "{naam}" }, agenda: { titel: "{naam}", dagen: 0 }, ticket: { titel: "{naam}" }, bijlagen: { map: "", pdf: false }, verplaats: { map: "" }, omgeving: {} };
const UITLEG = { mail: "{naam} wordt het onderwerp van de mail en {van} de afzender.", bestand: "{naam} wordt de naam van het bestand.", taak: "{naam} wordt de naam van de taak.", afspraak: "{naam} wordt de naam van de afspraak.", tijd: "{naam} wordt de naam van deze regel." };
const DAGEN = [["", "Geen datum"], ["0", "Vandaag"], ["1", "Morgen"], ["2", "Over 2 dagen"], ["3", "Over 3 dagen"], ["7", "Over een week"], ["14", "Over 2 weken"], ["30", "Over 30 dagen"]];
const TIJDEN = [["0", "Meteen"], ["15", "15 minuten"], ["60", "1 uur"], ["180", "3 uur"], ["1440", "1 dag"], ["2880", "2 dagen"], ["10080", "1 week"]];
const ELKE = [["dag", "Elke dag"], ["werkdag", "Elke werkdag"], ["week", "Elke week"], ["maand", "Elke maand"]];
const WEEK = [["1", "Maandag"], ["2", "Dinsdag"], ["3", "Woensdag"], ["4", "Donderdag"], ["5", "Vrijdag"], ["6", "Zaterdag"], ["0", "Zondag"]];
const VELD = { from: "Van", subject: "Onderwerp", body: "Tekst", to: "Aan" };
const zoek = (lijst, w) => lijst.find(([k]) => k === String(w ?? ""))?.[1] ?? String(w ?? "");

/** De regel in gewone woorden, voor in de lijst. */
function alsZin(a) {
  if (a.soort === "mail") return `Mail: ${a.eenVan ? a.voorwaarden.map((c) => when({ conditions: [c] })).join(" of ") : when({ conditions: a.voorwaarden })}`;
  if (a.soort === "bestand") return a.map && a.naam ? `Bestand met “${a.naam}” in ${a.map}` : a.map ? `Nieuw bestand in ${a.map}` : `Nieuw bestand met “${a.naam}”`;
  if (a.soort === "taak") return a.naam ? `Taak met “${a.naam}” is af` : "Een taak is af";
  if (a.soort === "tijd") return `${zoek(ELKE, a.elke)}, ${a.om}`;
  const wie = a.naam ? `: ${a.naam}` : "", tijd = afspraakTijd(a);
  return tijd + wie;
}
function afspraakTijd(a) {
  if (!a.minuten) return a.wanneer === "voor" ? "Bij het begin van een afspraak" : "Na een afspraak";
  return a.wanneer === "voor" ? `${zoek(TIJDEN, a.minuten)} voor een afspraak` : `${zoek(TIJDEN, a.minuten)} na een afspraak`;
}

export function createAutomatisch({ api, esc, section, melding, omgevingen, me }) {
  const root = section("automatisch", "Automatisch"), dialog = document.createElement("dialog");
  dialog.className = "dlg"; dialog.id = "automatischDlg"; document.body.append(dialog);
  let data = null, mappen = [], lijsten = [], loketten = []; const metTickets = () => !!me()?.onderdelen?.includes("tickets");
  const $ = (s) => dialog.querySelector(s);
  const kop = (titel, terug) => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-terug aria-label="Terug">${icoon("links")}</button>` : ""}<h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-sluit aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const open = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); dialog.scrollTop = 0; };
  dialog.addEventListener("click", (e) => { if (e.target.closest("[data-sluit]")) dialog.close(); });
  dialog.addEventListener("close", () => { if (!dialog.open) dialog.innerHTML = ""; }); // het seintje komt iets later: dan kan hij alweer open zijn
  async function doe(knop, werk) { knop.disabled = true; const p = $(".error"); if (p) p.textContent = ""; try { await werk(); } catch (err) { const q = $(".error"); if (q) q.textContent = err.message; } finally { knop.disabled = false; } }
  const ververs = async () => { data = await api("/api/automatisch"); teken(); };

  const rij = (attr, ic, naam, sub, mis = false) => `<li><button type="button" class="meer-row" ${attr}>${icoon(ic)}<span class="grow">${esc(naam)}<small${mis ? ' class="error"' : ""}>${esc(sub)}</small></span>${icoon("rechts", "chev")}</button></li>`;
  function teken() {
    root.innerHTML = `<h2>Automatisch</h2><p class="muted">Als dit gebeurt, doe dan dat. Een regel werkt alleen binnen je eigen cloud en stuurt nooit iets naar buiten.</p>
      ${data.reden ? `<p class="note">${esc(data.reden)}</p>` : ""}
      ${data.regels.length ? `<ul class="meer-group">${data.regels.map((r) => rij(`data-open="${esc(r.id)}"`, r.fout ? "let-op" : r.aan ? "herhaal" : "aanuit", r.naam, r.fout ?? (r.wacht?.length ? "Wacht op je akkoord" : r.aan ? alsZin(r.als) : "Staat uit"), !!r.fout)).join("")}</ul>` : '<p class="muted">Je hebt nog geen regels.</p>'}
      <div class="row-actions"><button type="button" class="primary" data-nieuw ${data.reden ? "disabled" : ""}>Nieuwe regel</button></div>`;
  }
  root.onclick = (e) => { const b = e.target.closest("button"); if (!b || !data) return; if ("nieuw" in b.dataset) kies(); else if (b.dataset.open) toon(data.regels.find((r) => r.id === b.dataset.open)); };

  function kies() {
    open(`${kop("Nieuwe regel")}<ul class="meer-group auto-kies">${VOORBEELDEN.map((v, i) => ((v.omgeving && !omgevingen().meer()) || (v.tickets && !metTickets()) ? "" : rij(`data-v="${i}"`, v.icoon, v.naam, v.sub))).join("")}</ul><p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-import>Sjabloon lezen</button><button type="button" class="ghost" data-zelf>Zelf samenstellen</button></div>`);
    $("ul").onclick = (e) => { const b = e.target.closest("[data-v]"); if (b) doe(b, () => formulier(structuredClone(VOORBEELDEN[b.dataset.v]), kies)); };
    $("[data-import]").onclick = () => {
      const file = document.createElement("input"); file.type = "file"; file.accept = ".json";
      file.onchange = () => doe($("[data-import]"), async () => {
        const f = file.files[0]; if (!f) return;
        if (f.size > 32000) throw new Error("Dit sjabloon is te groot.");
        const { naam, als, dan } = JSON.parse(await f.text());
        // Valideer ook verwijzingen in de doelcloud. Er komt pas een regel na controle en Opslaan.
        await api("/api/automatisch/nakijken", { method: "POST", body: { naam, als, dan } });
        await formulier({ naam, als, dan }, kies);
      });
      file.click();
    };
    $("[data-zelf]").onclick = (e) => doe(e.currentTarget, () => formulier({ naam: "", als: LEEG.mail(), dan: [{ soort: "taak", ...NIEUW.taak }] }, kies));
  }

  // ───────── Bekijken ─────────

  async function toon(r) {
    open(`${kop(r.naam)}<p>${esc(alsZin(r.als))}</p><ul>${r.dan.map((d) => `<li>${esc(DAN[d.soort])}: ${esc(d.titel ?? d.map ?? omgevingen().vind(d.omgeving)?.naam ?? "")}</li>`).join("")}</ul>
      <label class="switch"><span>Deze regel staat aan</span><input type="checkbox" role="switch" data-aan ${r.aan ? "checked" : ""}></label>
      ${r.wacht?.length ? `<h4 data-teken="klok">Wacht op je akkoord</h4><p>Na zeven dagen vervalt de aanvraag. Wijzigen of uitzetten wist openstaande aanvragen.</p>
        ${r.wacht.map((b, i) => `<p>${esc(b.naam ?? "Mail niet meer beschikbaar")} · ${esc(b.van ?? "")}</p><div class="row-actions"><button type="button" class="ghost" data-weiger="${i}">Overslaan</button>${b.naam !== null ? `<button type="button" class="primary" data-akkoord="${i}">Toestaan</button>` : ""}</div>`).join("")}` : ""}
      <p class="error" role="alert">${esc(r.fout ?? "")}</p><div data-gedaan></div>
      <div class="row"><button type="button" class="ghost danger" data-weg>Verwijderen</button><span class="grow"></span><button type="button" class="ghost" data-export>Sjabloon bewaren</button><button type="button" class="primary" data-wijzig>Wijzigen</button></div>`);
    $("[data-aan]").onchange = (e) => { const i = e.target; doe(i, async () => { try { await api(`/api/automatisch/${r.id}`, { method: "PATCH", body: { aan: i.checked } }); } catch (err) { i.checked = !i.checked; throw err; } await ververs(); }); };
    $("[data-weg]").onclick = (e) => { if (confirm("Deze regel verwijderen? Wat hij al maakte, blijft staan.")) doe(e.currentTarget, async () => { await api(`/api/automatisch/${r.id}`, { method: "DELETE" }); dialog.close(); await ververs(); }); };
    for (const knop of dialog.querySelectorAll("[data-akkoord],[data-weiger]")) knop.onclick = () => doe(knop, async () => {
      const aanvraag = r.wacht[knop.dataset.akkoord ?? knop.dataset.weiger].id;
      const nieuw = await api(`/api/automatisch/${r.id}/akkoord`, { method: "POST", body: { aanvraag, ja: "akkoord" in knop.dataset } });
      await ververs(); if (knop.isConnected) await toon(nieuw);
    });
    $("[data-export]").onclick = () => {
      const a = document.createElement("a");
      a.download = "regel.json";
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ naam: r.naam, als: r.als, dan: r.dan }, null, 2)], { type: "application/json" }));
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
    $("[data-wijzig]").onclick = (e) => doe(e.currentTarget, () => formulier(structuredClone(r), () => toon(r)));
    const plek = $("[data-gedaan]"), l = await api(`/api/automatisch/${r.id}/gedaan`).catch(() => []);
    if (!plek.isConnected) return;
    plek.innerHTML = l.length ? `<h4>Laatst gedaan</h4><ul class="meer-group">${l.slice(0, 5).map((g) => { const eerste = g.gemaakt[0]; return `<li><a class="meer-row" ${eerste ? `href="#${esc(eerste.link)}"` : ""} data-sluit><span class="grow">${esc(g.naam)}<small${g.fout ? ' class="error"' : ""}>${esc(g.fout ?? datumTijd(g.op))}</small></span></a></li>`; }).join("")}</ul>` : '<p class="muted">Deze regel deed nog niets.</p>';
  }

  // ───────── Invullen ─────────

  const kiezer = (naam, lijst, nu, label) => { const w = String(nu ?? ""), alles = lijst.some(([k]) => k === w) ? lijst : [...lijst, [w, w]]; return `<label class="regel-veld"><span>${label}</span><select name="${naam}">${alles.map(([k, t]) => `<option value="${esc(k)}" ${k === w ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`; };
  const invoer = (naam, label, waarde, extra = "") => `<label class="regel-veld"><span>${label}</span><input name="${naam}" value="${esc(waarde ?? "")}" ${extra}></label>`;
  const vink = (naam, aan, tekst) => `<label class="check"><input type="checkbox" name="${naam}" ${aan ? "checked" : ""}> ${tekst}</label>`;
  const lijstKeuze = (iedere) => [...(iedere ? [["", "Elke lijst"], ["geen", "Mijn taken"]] : [["", "Mijn taken"]]), ...lijsten.map((l) => [String(l.id), l.naam])];

  function alsVelden(a) {
    if (a.soort === "mail") { const van = (f) => a.voorwaarden.find((v) => v.field === f)?.pattern ?? ""; return `${kiezer("logica", [["en", "Alle voorwaarden (EN)"], ["of", "Minstens één voorwaarde (OF)"]], a.eenVan ? "of" : "en", "Wanneer doorgaan")}${["from", "subject"].map((f) => invoer(f, VELD[f], van(f), 'maxlength="200" placeholder="bevat…"')).join("")}
      <details class="fold" ${van("to") || van("body") ? "open" : ""}><summary>Meer</summary>${["to", "body"].map((f) => invoer(f, VELD[f], van(f), 'maxlength="200" placeholder="bevat…"')).join("")}</details>${vink("attachment", van("attachment"), "Heeft een bijlage")}
      ${invoer("wacht", "Wachttijd in minuten", a.wacht ?? 0, 'type="number" min="0" max="10080"')}${vink("akkoord", a.akkoord, "Eerst mijn akkoord vragen")}`; }
    if (a.soort === "bestand") return invoer("naam", "Naam", a.naam, 'maxlength="200" placeholder="bevat…"') + invoer("map", "In map", a.map, 'maxlength="500" list="autoMappen" placeholder="Elke map"');
    if (a.soort === "taak") return invoer("naam", "Naam", a.naam, 'maxlength="200" placeholder="Elke taak"') + (lijsten.length ? kiezer("lijst", lijstKeuze(true), a.lijst === null ? "geen" : a.lijst, "Lijst") : "");
    if (a.soort === "afspraak") return invoer("naam", "Naam", a.naam, 'maxlength="200" placeholder="Elke afspraak"') + kiezer("minuten", TIJDEN, a.minuten, "Tijd") + kiezer("wanneer", [["voor", "Voor het begin"], ["na", "Na het einde"]], a.wanneer, "Moment");
    return kiezer("elke", ELKE, a.elke, "Wanneer") + (a.elke === "week" ? kiezer("dag", WEEK, a.dag ?? 1, "Dag") : a.elke === "maand" ? invoer("dag", "Dag", a.dag || 1, 'type="number" min="1" max="31" required') : "") + invoer("om", "Tijd", a.om, 'type="time" required');
  }
  function leesAls(soort, f) {
    const w = (n) => f[n]?.value.trim() ?? "";
    if (soort === "mail") return { soort, ...(f.akkoord.checked ? { akkoord: true } : {}), ...(Number(w("wacht")) ? { wacht: Number(w("wacht")) } : {}), ...(w("logica") === "of" ? { eenVan: true } : {}), voorwaarden: [...Object.keys(VELD).filter(w).map((field) => ({ field, pattern: w(field) })), ...(f.attachment.checked ? [{ field: "attachment", pattern: "1" }] : [])] };
    if (soort === "bestand") return { soort, naam: w("naam"), map: w("map") };
    if (soort === "taak") return { soort, naam: w("naam"), ...(w("lijst") ? { lijst: w("lijst") === "geen" ? null : Number(w("lijst")) } : {}) };
    if (soort === "afspraak") return { soort, naam: w("naam"), wanneer: w("wanneer"), minuten: Number(w("minuten")) };
    return { soort, elke: w("elke"), om: w("om"), ...(f.dag ? { dag: Number(w("dag")) } : {}) };
  }
  function danVelden(d) {
    if (d.soort === "omgeving") return kiezer("omgeving", omgevingen().lijst().map((o) => [String(o.id), o.naam]), d.omgeving ?? omgevingen().lijst()[1]?.id, "Omgeving");
    if (d.soort === "bijlagen" || d.soort === "verplaats") return invoer("map", "Naar map", d.map, 'maxlength="500" list="autoMappen" placeholder="Bijvoorbeeld Facturen" required') + (d.soort === "bijlagen" ? vink("pdf", d.pdf, "Alleen pdf") : "");
    const titel = invoer("titel", d.soort === "melding" ? "Tekst" : "Naam", d.titel, `maxlength="${d.soort === "melding" ? 200 : 300}" required`);
    if (d.soort === "taak") return titel + kiezer("dagen", DAGEN, d.dagen, "Datum") + (lijsten.length ? kiezer("lijst", lijstKeuze(false), d.lijst, "Lijst") : "");
    if (d.soort === "ticket") return titel + (loketten.length > 1 ? kiezer("loket", loketten.map((l) => [String(l.id), l.naam]), d.loket ?? loketten[0].id, "Loket") : "") + `<p class="muted">Bij mail komt de tekst van de mail in het ticket. Wie achter het loket zit kan die dan lezen.</p>`;
    if (d.soort === "agenda") return titel + kiezer("dagen", DAGEN.slice(1), d.dagen, "Datum");
    if (d.soort === "melding") return titel + vink("altijd", d.altijd, "Ook tijdens stille uren");
    return `${titel}<label>Tekst<textarea name="tekst" rows="3" maxlength="5000">${esc(d.tekst ?? "")}</textarea></label>${vink("erbij", d.erbij, "Onder dezelfde notitie erbij schrijven")}`;
  }
  function leesDan(vak) {
    const soort = vak.querySelector("[name=wat]").value, el = (n) => vak.querySelector(`[name=${n}]`), w = (n) => el(n)?.value.trim() ?? "";
    if (soort === "bijlagen") return { soort, map: w("map"), pdf: el("pdf").checked };
    if (soort === "verplaats") return { soort, map: w("map") };
    if (soort === "omgeving") return { soort, omgeving: Number(w("omgeving")) };
    if (soort === "taak") return { soort, titel: w("titel"), dagen: w("dagen") === "" ? null : Number(w("dagen")), lijst: Number(w("lijst")) || null };
    if (soort === "ticket") return { soort, titel: w("titel"), loket: Number(w("loket")) || null };
    if (soort === "agenda") return { soort, titel: w("titel"), dagen: Number(w("dagen")) };
    if (soort === "melding") return { soort, titel: w("titel"), altijd: el("altijd").checked };
    return { soort, titel: w("titel"), tekst: el("tekst").value, erbij: el("erbij").checked };
  }

  async function formulier(r, terug) {
    [mappen, lijsten, loketten] = await Promise.all([api("/api/bestanden?mappen=1&aantal=200&omgeving=0").then((x) => x.items.filter((f) => f.isMap).map((f) => f.naam)).catch(() => []), api("/api/taken/lijsten").then((l) => l.filter((x) => x.id && !x.eigenaar)).catch(() => []), metTickets() ? api("/api/tickets/stand").then((s) => s.loketten).catch(() => []) : []]);
    const past = (soort) => Object.entries(DAN).filter(([k]) => (k !== "bijlagen" || soort === "mail") && (k !== "verplaats" || soort === "bestand") && (k !== "omgeving" || (soort === "mail" && omgevingen().meer())) && (k !== "ticket" || metTickets()));
    const actie = (d, soort) => `<div class="auto-dan" data-dan><div class="row"><select name="wat" class="grow" aria-label="Wat er dan gebeurt">${past(soort).map(([k, t]) => `<option value="${k}" ${k === d.soort ? "selected" : ""}>${t}</option>`).join("")}</select><button type="button" class="ghost icoonknop" data-min aria-label="Weghalen">${icoon("prullenbak")}</button></div><div class="auto-velden">${danVelden(d)}</div></div>`;
    open(`${kop(r.id ? "Regel wijzigen" : r.naam || "Zelf samenstellen", true)}<form class="form auto-form"><datalist id="autoMappen">${mappen.map((m) => `<option value="${esc(m)}">`).join("")}</datalist>
      <h4>Als dit gebeurt</h4><select name="soort" aria-label="Wat er gebeurt">${Object.entries(ALS).map(([k, t]) => `<option value="${k}" ${k === r.als.soort ? "selected" : ""}>${t}</option>`).join("")}</select><div class="auto-velden" data-als></div>
      <div><button type="button" class="link" data-proef>Wat zou dit pakken?</button><div class="muted" role="status" data-uitkomst></div></div>
      <h4>Doe dan dat</h4><div data-acties></div><small data-uitleg></small><div><button type="button" class="ghost" data-plus>${icoon("plus")}Nog iets doen</button></div>
      <label>Naam van de regel<input name="titelRegel" maxlength="100" value="${esc(r.naam)}" placeholder="Bedenken we voor je"></label>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    const f = $("form"), alsVak = $("[data-als]"), acties = $("[data-acties]"), soort = () => f.elements.soort.value;
    const velden = () => Object.fromEntries([...alsVak.querySelectorAll("[name]")].map((x) => [x.name, x]));
    const nuAls = () => leesAls(soort(), velden());
    const tel = () => { const n = acties.children.length; for (const b of acties.querySelectorAll("[data-min]")) b.hidden = n === 1; $("[data-plus]").hidden = n >= 5; };
    const zetAls = (a) => { alsVak.innerHTML = alsVelden(a); $("[data-uitleg]").textContent = UITLEG[a.soort]; $("[data-uitkomst]").textContent = ""; };
    zetAls(r.als); acties.innerHTML = r.dan.map((d) => actie(d, r.als.soort)).join(""); tel();
    if (r.vraag) alsVak.querySelector(`[name=${r.vraag}]`)?.focus();

    $("[data-terug]").onclick = terug;
    f.elements.soort.onchange = () => {
      const bij = past(soort()).map(([k]) => k), nu = [...acties.children].map(leesDan).filter((d) => bij.includes(d.soort));
      zetAls(LEEG[soort()]()); acties.innerHTML = (nu.length ? nu : [{ soort: "taak", ...NIEUW.taak }]).map((d) => actie(d, soort())).join(""); tel();
    };
    alsVak.onchange = (e) => { if (e.target.name === "elke") zetAls(nuAls()); };
    acties.onchange = (e) => { if (e.target.name === "wat") e.target.closest("[data-dan]").querySelector(".auto-velden").innerHTML = danVelden({ soort: e.target.value, ...NIEUW[e.target.value] }); };
    acties.onclick = (e) => { const b = e.target.closest("[data-min]"); if (b) { b.closest("[data-dan]").remove(); tel(); } };
    $("[data-plus]").onclick = () => { acties.insertAdjacentHTML("beforeend", actie({ soort: "melding", ...NIEUW.melding }, soort())); tel(); acties.lastElementChild.querySelector("select").focus(); };
    $("[data-proef]").onclick = (e) => doe(e.currentTarget, async () => {
      const uit = $("[data-uitkomst]"); uit.textContent = "";
      const p = await api("/api/automatisch/proef", { method: "POST", body: { als: nuAls() } });
      const regel = (x) => `<div>${esc(x.naam ? `${datumTijd(x.op)}: ${x.naam}` : datumTijd(x.op))}</div>`;
      uit.innerHTML = p.items.length ? `<div>${p.straks ? "Dit komt eraan:" : "Dit had hij laatst gepakt:"}</div>${p.items.map(regel).join("")}` : p.straks ? "De komende tijd niets." : "Tot nu toe niets.";
    });
    f.onsubmit = (e) => {
      e.preventDefault();
      doe($("button.primary"), async () => {
        const als = nuAls(), dan = [...acties.children].map(leesDan);
        const naam = f.elements.titelRegel.value.trim() || dan[0].titel?.replace(/\{\w+\}/g, "").replace(/^[\s:]+|[\s:]+$/g, "").slice(0, 100) || DAN[dan[0].soort];
        await api(r.id ? `/api/automatisch/${r.id}` : "/api/automatisch", { method: r.id ? "PUT" : "POST", body: { naam, als, dan } });
        dialog.close(); await ververs(); melding(r.id ? "De regel is gewijzigd." : "De regel staat aan. Hij geldt vanaf nu.");
      });
    };
  }

  return { async show(naam) {
    if (naam !== "automatisch") return;
    if (!data) root.innerHTML = '<h2>Automatisch</h2><p class="muted">Laden…</p>';
    try { await ververs(); } catch (err) { root.innerHTML = `<h2>Automatisch</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createAutomatisch({ ...c, omgevingen: () => delen.omgevingen }), instellingen: (k, naam) => k.show(naam) };
