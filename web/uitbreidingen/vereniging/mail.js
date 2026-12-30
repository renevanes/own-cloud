import { icoon } from "/shared/iconen.js";
import { keus, leeg } from "/shared/deelscherm.js";
import { kopieer } from "/shared/persoonlijk.js";
import { leden, moment } from "./woorden.js";

const WAAROM = { dicht: "Mail naar buiten ging uit. Er gaat niets meer weg tot je op Verder drukt.", functie: "Wie dit verstuurde, zit niet meer in het bestuur of heeft een andere functie.", zelf: "Iemand heeft het versturen gestopt." };
/** Wat je cloud per lid invult, zoals het in de tekst staat. De server kent allebei de talen. */
const INVUL = { voornaam: ["voornaam", "firstname"], lidnummer: ["lidnummer", "number"], betalen: ["betalen", "payment"] };
const adressen = (n) => (n === 1 ? "één adres" : `${n} adressen`);

/** Mail aan leden: schrijven, nakijken hoe het aankomt, en versturen of klaar laten staan. */
export function maakMailscherm(ctx) {
  const { st, esc, lees, zet, api, ds, mag, knop, teken, ga, melding, vervang, dlg, weg, vak, probeer } = ctx, P = "/post"; let d = null, b = null, klok, beurt = 0, plek = null;
  const pad = (...x) => [P, ...x].join("/"), haal = (href) => { const a = document.createElement("a"); a.href = `/api/vereniging${href}`; a.download = ""; a.click(); };

  // ───────── De lijst ─────────
  const stand = (x) => ({ concept: () => `Staat klaar, gewijzigd op ${moment(x.gewijzigd)}`, bezig: () => `Wordt verstuurd, ${x.tel.weg} van ${x.tel.adressen}`, gestopt: () => `Gestopt, ${x.tel.weg} van ${x.tel.adressen} verstuurd`, weg: () => `Verstuurd op ${moment(x.verstuurd)}, naar ${adressen(x.tel.adressen)}`, zelf: () => `Zelf verstuurd op ${moment(x.verstuurd)}` })[x.stand]();
  const DICHT = () => `<p class="vg-stand">${icoon("slot")}<span>Mail naar buiten staat uit in deze cloud. Je kunt alles al klaarzetten; er gaat niets weg.</span></p>`;
  async function lijst() {
    const n = ds.past(66, 330); d = await lees(P, { aantal: n, vanaf: ds.blad * n }); if (!d.items.length && ds.blad) { ds.blad = 0; d = await lees(P, { aantal: n }); }
    if (!d.items.length) return `${leeg("mail", "Schrijf al je leden, een team of wie te laat is met betalen. Ieder krijgt een eigen bericht, dus niemand ziet de adressen van een ander.", knop("mailNieuw", "schrijf", "Bericht schrijven", "primary"))}${d.open ? "" : DICHT()}`;
    return `${d.open ? "" : DICHT()}<ul class="file-list vg-berichten">${d.items.map((x) => `<li><a class="file-row" href="#deel/vereniging/mail/${x.id}"><span class="grow"><b>${esc(x.onderwerp || "Zonder onderwerp")}</b><small>${stand(x)}</small></span>${x.stand === "gestopt" || x.tel?.mislukt ? `<span class="vg-mist" role="img" aria-label="Hier is iets mee">${icoon("let-op")}</span>` : ""}</a></li>`).join("")}</ul>${ds.blad || d.meer ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${ds.blad ? "" : "disabled"}>Vorige</button><span class="muted">${ds.blad + 1}</span><button type="button" class="ghost" data-blad="1" ${d.meer ? "" : "disabled"}>Volgende</button></div>` : ""}`;
  }
  const maak = async (x) => { const { id } = await zet(P, "POST", { v: st.v.id, onderwerp: x.onderwerp, tekst: x.tekst, soort: x.soort, aan: { wie: x.wie, soorten: [], team: "" } }); return id; };
  const ICOON = { nieuws: "mail", vergadering: "agenda", betalen: "munt", welkom: "persoon-erbij", leeg: "schrijf" };
  async function nieuw() {
    d ??= await lees(P, { aantal: 1 }); const form = ds.venster(`<h3>Bericht schrijven</h3><p class="muted">Begin met een tekst die er al is. Alles is nog aan te passen.</p><ul class="files-acts">${d.begin.map((x) => `<li><button type="button" class="meer-row" data-begin="${x.id}"><span class="tegel">${icoon(ICOON[x.id] ?? "mail")}</span><span class="grow">${esc(x.naam)}</span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>`);
    form.onclick = async (e) => { const k = e.target.closest("[data-begin]"); if (!k) return; k.disabled = true; try { const id = await maak(d.begin.find((x) => x.id === k.dataset.begin)); dlg.close(); ga(`mail/${id}`); } catch (err) { k.disabled = false; form.querySelector(".error").textContent = err.message; } };
  }

  // ───────── Schrijven ─────────
  /** Eén keuzelijst voor iedereen, een soort lid of een team. */
  const naarKeuze = (a) => (a.team ? `t:${a.team}` : a.soorten.length ? `s:${a.soorten[0]}` : a.wie), uitKeuze = (w) => ({ wie: /^[st]:/.test(w) ? "leden" : w, soorten: w.startsWith("s:") ? [Number(w.slice(2))] : [], team: w.startsWith("t:") ? w.slice(2) : "" });
  function formulier() {
    const v = st.v, wie = [["leden", "Alle leden"], ["nieuw", "Nieuwe leden van dit jaar"], ...(mag("geld-zien") ? [["laat", "Wie te laat is met betalen"]] : []), ...v.soorten.map((s) => [`s:${s.id}`, esc(s.naam)]), ...v.teams.map((t) => [`t:${esc(t.naam)}`, esc(t.naam)])];
    return `<form class="vg-form" id="vgMail" data-houd>${b.open ? "" : DICHT()}
      <div class="vg-twee">${keus("wie", "Aan", wie, esc(naarKeuze(b.aan)))}${keus("soort", "Soort bericht", [["nieuws", "Nieuws"], ["nodig", "Hoort bij het lidmaatschap"]], b.soort)}</div>
      <label>Onderwerp<input name="onderwerp" maxlength="200" autocomplete="off" value="${esc(b.onderwerp)}"></label>
      <label>Bericht<textarea name="tekst" rows="${Math.min(12, Math.max(7, Math.floor(ds.past(24, 470, 12))))}" maxlength="20000">${esc(b.tekst)}</textarea></label>
      <div class="vg-invul" role="group" aria-label="Per lid invullen"><span class="muted">Per lid invullen:</span><button type="button" class="link" data-doe="vul" data-veld="voornaam">Voornaam</button><button type="button" class="link" data-doe="vul" data-veld="lidnummer">Lidnummer</button>${mag("geld-zien") ? `<button type="button" class="link" data-doe="vul" data-veld="betalen">Wat er open staat</button>` : ""}</div>
      <div data-uitkomst aria-live="polite"></div><p class="error" role="alert"></p>
      <div class="vg-knoppen">${knop("bekijk", "oog", "Bekijken")}${b.open ? knop("versturen", "verzonden", "Versturen", "primary") : knop("anders", "verzonden", "Zelf versturen", "primary")}</div>
      <p class="vg-links">${b.open ? `<button type="button" class="link" data-doe="anders">Zelf versturen of printen</button>` : ""}<button type="button" class="link" data-doe="mailWeg">Weggooien</button></p></form>`;
  }
  const form = () => vak.querySelector("#vgMail"), velden = () => { const f = form()?.elements; return f && { onderwerp: f.onderwerp.value, tekst: f.tekst.value, soort: f.soort.value, aan: uitKeuze(f.wie.value) }; };
  /** Wat je typt staat na een tel in je cloud; elke knop bewaart eerst. */
  async function bewaar() { clearTimeout(klok); const w = velden(); if (!w || !b || JSON.stringify(w) === b.laatst) return; const id = b.id; await zet(pad(id), "PATCH", w); if (b?.id === id) b.laatst = JSON.stringify(w); }
  const probeerBewaren = async () => { const f = form(); try { await bewaar(); if (f) f.querySelector(".error").textContent = ""; } catch (e) { if (f) f.querySelector(".error").textContent = e.message; } };
  async function tel() {
    const mij = ++beurt, uit = vak.querySelector("[data-uitkomst]"); if (!uit) return;
    try {
      const r = await api(`/api/vereniging${pad(b.id, "voorbeeld")}`); if (mij !== beurt || !uit.isConnected) return; b.tel_ = r;
      const zin = [r.zonder.aantal ? (r.zonder.aantal === 1 ? `${esc(r.zonder.eerste[0].naam)} heeft geen mailadres.` : `${r.zonder.aantal} leden hebben geen mailadres.`) : "", r.geenNieuws ? (r.geenNieuws === 1 ? "Eén lid wil geen nieuws." : `${r.geenNieuws} leden willen geen nieuws.`) : ""].filter(Boolean).join(" ");
      uit.innerHTML = `<p class="vg-stand">${icoon("personen")}<span><b>${r.adressen ? (r.leden === r.adressen ? leden(r.leden) : `${leden(r.leden)} op ${adressen(r.adressen)}`) : "Er is niemand die dit krijgt"}</b>${zin ? `<small>${zin}</small>` : ""}</span></p>`;
    } catch (e) { if (mij === beurt && uit.isConnected) uit.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  }

  // ───────── Bekijken en versturen ─────────
  async function bekijk() {
    await bewaar(); let nr = 0; const f = ds.venster(`<h3>Zo komt het aan</h3><div data-toon></div><div class="files-pager" data-pager hidden><button type="button" class="ghost" data-stap="-1">Vorige</button><span class="muted"></span><button type="button" class="ghost" data-stap="1">Volgende</button></div>`), uit = f.querySelector("[data-toon]"), pager = f.querySelector("[data-pager]");
    const toon = async () => {
      const r = await api(`/api/vereniging${pad(b.id, "voorbeeld")}?nr=${nr}`), e = r.eerste; if (!e) { uit.innerHTML = `<p class="muted">Er is nog niemand die dit bericht krijgt.</p>`; return; }
      uit.innerHTML = `<p class="muted">Aan ${esc(e.naar.join(", "))}, ${esc(e.adres)}</p><div class="vg-brief"><b>${esc(e.onderwerp || "Zonder onderwerp")}</b><p>${esc(e.tekst).replace(/\n/g, "<br>")}</p></div>`; pager.hidden = r.adressen < 2; pager.querySelector("span").textContent = `${nr + 1} van ${r.adressen}`; pager.querySelector("[data-stap='-1']").disabled = !nr; pager.querySelector("[data-stap='1']").disabled = nr >= r.adressen - 1;
    };
    pager.onclick = (e) => { const s = Number(e.target.closest("[data-stap]")?.dataset.stap); if (s) { nr = Math.max(0, nr + s); probeer(toon); } }; await toon();
    const k = document.createElement("button"); k.type = "button"; k.className = "ghost"; k.innerHTML = `${icoon("mail")}Proef naar mezelf`; k.onclick = async () => { k.disabled = true; try { const { naar } = await zet(pad(b.id, "proef"), "POST"); melding(`Een proef is onderweg naar ${naar}.`); } catch (e) { f.querySelector(".error").textContent = e.message; } k.disabled = false; }; f.querySelector(".row").prepend(k);
  }
  async function versturen() {
    await bewaar(); const r = await api(`/api/vereniging${pad(b.id, "voorbeeld")}`), { uur, dag } = b.grens; if (!r.adressen) throw new Error("Er is nog niemand die dit bericht krijgt"); const lang = r.adressen > dag ? `Je cloud verstuurt hooguit ${dag} berichten per dag, dus dit duurt ongeveer ${Math.ceil(r.adressen / dag)} dagen.` : r.adressen > uur ? `Je cloud verstuurt hooguit ${uur} berichten per uur, dus dit duurt ongeveer ${Math.ceil(r.adressen / uur)} uur.` : "";
    ds.venster(`<h3>${`Versturen naar ${adressen(r.adressen)}?`}</h3><p><b>${esc(velden().onderwerp)}</b></p><p>${`Het gaat weg vanaf ${esc(b.van)}. Antwoorden komen daar ook binnen.`}</p>${lang ? `<p class="muted">${lang}</p>` : ""}`, async () => { await zet(pad(b.id, "versturen"), "POST"); melding("Je bericht wordt verstuurd."); }, { knop: "Versturen", daarna: teken });
  }
  async function anders() {
    await bewaar(); const r = b.tel_ ?? await api(`/api/vereniging${pad(b.id, "voorbeeld")}`), doe = (d_, ic, naam, klein) => `<li><button type="button" class="meer-row" data-zelf="${d_}"><span class="tegel">${icoon(ic)}</span><span class="grow">${naam}<small>${klein}</small></span></button></li>`;
    const f = ds.venster(`<h3>Zelf versturen</h3><ul class="files-acts">${r.adressen ? doe("adressen", "kopieer", "Adressen kopiëren", "Plak ze bij Bcc in je eigen mailprogramma, dan ziet niemand de adressen van een ander") : ""}${doe("tekst", "schrijf", "Bericht kopiëren", "Zonder de naam en het nummer van elk lid")}${r.zonder.aantal ? doe("zonder", "print", "Brieven voor wie geen mailadres heeft", leden(r.zonder.aantal)) : ""}${r.adressen ? doe("alle", "print", "Brieven voor iedereen", "Eén pdf, met het adres voor een envelop met een venster") : ""}${doe("klaar", "vink", "Ik heb het verstuurd", "Dan staat het bij de verstuurde berichten")}</ul>`);
    f.onclick = async (e) => {
      const k = e.target.closest("[data-zelf]")?.dataset.zelf; if (!k) return;
      try {
        if (k === "adressen") { const { adressen: l } = await api(`/api/vereniging${pad(b.id, "adressen")}`); melding(await kopieer(l.join(", ")) ? (l.length === 1 ? "Eén adres gekopieerd." : `${l.length} adressen gekopieerd.`) : "Kopiëren lukte niet op dit apparaat."); }
        else if (k === "tekst") melding(await kopieer(algemeen(velden().tekst)) ? "Het bericht is gekopieerd." : "Kopiëren lukte niet op dit apparaat.");
        else if (k === "klaar") { await zet(pad(b.id, "zelf"), "POST"); dlg.close(); await teken(); } else haal(`${pad(b.id, "brieven.pdf")}?wie=${k}`);
      } catch (err) { f.querySelector(".error").textContent = err.message; }
    };
  }
  /** Eén tekst voor iedereen: wat per lid anders is, valt eruit. */
  const algemeen = (t) => t.replace(/ ?\{[a-z ]+\}/gi, "").replace(/\n{3,}/g, "\n\n").trim();

  // ───────── Verstuurd ─────────
  function verstuurd() {
    const t = b.tel, IC = { bezig: "klok", gestopt: "let-op", weg: "goed", zelf: "goed" };
    return `<article class="vg-lid"><div class="vg-hoofd"><h2>${esc(b.onderwerp)}</h2><p class="${b.stand === "gestopt" ? "vg-let" : "vg-stand"}">${icoon(IC[b.stand])}<span>${stand(b)}<small>${b.stand === "gestopt" ? WAAROM[b.reden] ?? "" : `Door ${esc(b.door)}`}</small></span></p>${b.stand === "bezig" ? `<progress max="${t.adressen || 1}" value="${t.weg}" aria-label="Hoe ver het versturen is"></progress>` : ""}</div>
      ${b.stand === "bezig" ? `<div class="vg-knoppen">${knop("mailStop", "stop", "Stoppen")}</div>` : b.stand === "gestopt" ? `<div class="vg-knoppen">${b.open ? knop("mailVerder", "speel", "Verder", "primary") : ""}</div>` : ""}
      ${b.mislukt.length ? `<details class="fold" data-nofold open><summary data-teken="let-op">Niet aangekomen</summary><ul class="vg-lijst">${b.mislukt.map((m) => `<li>${m.leden.length ? `<a href="#deel/vereniging/leden/${m.leden[0].id}">${m.leden.map((l) => esc(l.naam)).join(", ")}</a>` : ""}<small>${esc(m.adres)}</small></li>`).join("")}</ul></details>` : ""}
      <details class="fold" data-nofold ${b.mislukt.length ? "" : "open"}><summary data-teken="mail">Het bericht</summary><div class="vg-brief"><p>${esc(b.tekst).replace(/\n/g, "<br>")}</p></div></details>
      <p class="vg-links"><button type="button" class="link" data-doe="opnieuw">Gebruik als nieuw bericht</button>${b.stand === "bezig" ? "" : `<button type="button" class="link" data-doe="mailWeg">Weggooien</button>`}</p></article>`;
  }

  const doen = (wat) => async () => { await zet(pad(b.id, wat), "POST"); await teken(); };
  return {
    titel: (ding) => (ding ? "Mail aan leden" : st.v.naam),
    async html(ding) { clearTimeout(klok); if (!ding) { b = null; return lijst(); } b = await api(`/api/vereniging${pad(ding)}`); if (b.stand !== "concept") return verstuurd(); return formulier(); },
    klaar() { if (form()) { b.laatst = JSON.stringify(velden()); plek = null; form().elements.tekst.onblur = (e) => { plek = [e.target.selectionStart, e.target.selectionEnd]; }; void tel(); } },
    /** Wat nog niet bewaard is, gaat mee als je weggaat. */
    weg: () => { if (form()) void probeerBewaren(); },
    doe: {
      mailNieuw: nieuw, bekijk, versturen, anders, mailStop: doen("stop"), mailVerder: doen("verder"),
      mailLaat: async () => { d ??= await lees(P, { aantal: 1 }); ga(`mail/${await maak(d.begin.find((x) => x.wie === "laat"))}`); },
      opnieuw: async () => { const { id } = await zet(P, "POST", { v: st.v.id, onderwerp: b.onderwerp, tekst: b.tekst, soort: b.soort, aan: b.aan }); ga(`mail/${id}`); },
      vul: ({ veld }) => { const t = form().elements.tekst, [van, tot] = plek ?? [t.value.length, t.value.length]; t.focus(); t.setRangeText(`{${INVUL[veld][document.documentElement.lang === "en" ? 1 : 0]}}`, van, tot, "end"); t.dispatchEvent(new Event("input", { bubbles: true })); },
      mailWeg: () => { ds.venster(`<h3>Bericht weggooien</h3><p>${b.stand === "concept" ? "Dit bericht is dan weg." : "Dit bericht en de lijst van wie het kreeg zijn dan weg. Wat al verstuurd is, blijft bij je leden staan."}</p>`); weg("Weggooien", "Weet je het zeker?", async () => { const id = b.id; clearTimeout(klok); b.laatst = JSON.stringify(velden()); await zet(pad(id), "DELETE"); b = null; vak.innerHTML = ""; await vervang("mail"); }); },
    },
    input(e) { if (e.target.closest("#vgMail")) { clearTimeout(klok); klok = setTimeout(probeerBewaren, 1000); } },
    async change(e) { if (e.target.closest("#vgMail") && ["wie", "soort"].includes(e.target.name)) { await probeerBewaren(); await tel(); } },
    submit(e) { if (e.target.id === "vgMail") e.preventDefault(); },
  };
}
