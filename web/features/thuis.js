import * as lade from "/shared/lade.js";
import { icoon } from "/shared/iconen.js";
import { bytes, tijd } from "/shared/weergave.js";
import { euro, leesEuro } from "/shared/werkgetallen.js";
import { phoneScreen } from "./fold.js";
import { melding } from "./melding.js";
import { zonderToetsenbord } from "./ruimte.js";
import { dagTekst, dagVan } from "./taken.js";
import { naastElkaar } from "/shared/naastelkaar.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { plat } from "/shared/plat.js";

const DELEN = { week: "Week", boodschappen: "Boodschappen", eten: "Eten", klusjes: "Klusjes", prikbord: "Prikbord" };
/** Delen die onder een ander deel hangen: het adres, en welke knop dan aan staat. */
const ONDER = { recepten: "eten", zakgeld: "klusjes", gegevens: "prikbord", leden: "week" };
const GANGEN = { groente: "Groente en fruit", brood: "Brood", vlees: "Vlees en vis", zuivel: "Zuivel en eieren", beleg: "Beleg en ontbijt", voorraad: "Pasta, rijst en blik", kruiden: "Kruiden en sauzen", snoep: "Koek en snoep", drinken: "Drinken", diepvries: "Diepvries", verzorging: "Verzorging", huishouden: "Huishouden", dier: "Voor je dier", overig: "Overig" };
const SOORTEN = { zorg: ["Zorg", "gezond"], school: ["School", "opdracht"], huis: ["Huis", "sleutel"], verzekering: ["Verzekering", "slot"], club: ["Club", "personen"], anders: ["Anders", "info"] };
const RITME = { dag: "Op vaste dagen", week: "Eén keer per week", eens: "Eén keer" };
const verder = (dag, n) => { const [y, m, d] = dag.split("-").map(Number); return dagVan(new Date(y, m - 1, d + n, 12)); };
const weekdagen = () => Array.from({ length: 7 }, (_, i) => new Date(2026, 0, 5 + i).toLocaleDateString("nl-NL", { weekday: "short" })); // 5 januari 2026 is een maandag
const langeDag = (i) => new Date(2026, 0, 5 + i).toLocaleDateString("nl-NL", { weekday: "long" });
const hoofdletter = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Gezin (src/gezin): de week van iedereen, boodschappen, eten, klusjes met zakgeld, en het prikbord. */
export function createThuis({ api, esc, agenda, me }) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-thuis"), vak = $("#thuisVak"), balk = $("#thuisDelen"), titel = $("#thuisTitel"), terug = $("#thuisTerug"), plusKnop = $("#thuisNieuw"), keuzeKnop = $("#thuisKeuzes");
  const st = { deel: "week", sub: "", g: null, van: dagVan(new Date()), open: null, wie: null, gezin: null, dag: dagVan(new Date()), eten: dagVan(new Date()), zoek: "", blad: 0, lijst: null };
  let beurt = 0; const naastKnop = $("#thuisWeergave"); naastElkaar({ id: "thuis", knop: naastKnop, vak }); // de dagen van de week en van het eten
  const url = (pad) => (st.gezin ? `${pad}${pad.includes("?") ? "&" : "?"}gezin=${st.gezin}` : pad);
  const haal = (pad) => api(url(pad)), stuur = (pad, method, body = {}) => api(url(pad), { method, body });
  const ga = (pad) => { location.hash = `thuis/${pad}`; };
  const zeg = (tekst, undo) => melding(tekst, undo && (async () => { await undo(); await teken(); }));
  const naam = (id) => (id === st.g?.ik ? "Jij" : st.g?.leden.find((l) => l.id === id)?.naam ?? "");
  const kleur = (id) => (st.g?.leden.findIndex((l) => l.id === id) ?? 0) % 6;
  const bol = (id) => `<span class="thuis-bol k${kleur(id)}" title="${esc(naam(id))}">${esc((st.g?.leden.find((l) => l.id === id)?.naam ?? "?").trim().charAt(0).toUpperCase())}</span>`;
  const bollen = (ids) => (ids.length ? `<span class="thuis-bollen">${ids.map(bol).join("")}</span>` : "");
  const leeg = (ic, tekst, knop = "") => `<div class="files-empty thuis-leeg">${icoon(ic)}<span>${tekst}</span>${knop}</div>`;
  const rij = (data, kop, sub = "", rechts = "", teken = "") => `<li><button type="button" class="file-row" ${data}>${teken ? `<span class="tegel">${icoon(teken)}</span>` : ""}<span class="grow"><b>${kop}</b>${sub ? `<small>${sub}</small>` : ""}</span>${rechts}</button></li>`;
  const bladeren = (kop, sub, stap, wat) => `<div class="thuis-blader"><button type="button" class="ghost icoonknop" data-${wat}="${-stap}" aria-label="Vorige">${icoon("links")}</button><span class="grow"><b>${kop}</b>${sub ? `<small>${sub}</small>` : ""}</span><button type="button" class="ghost icoonknop" data-${wat}="${stap}" aria-label="Volgende">${icoon("rechts")}</button></div>`;
  const perBlad = () => (phoneScreen() ? Math.min(10, Math.max(4, Math.floor((schermHoogte() - 380) / 58))) : 40);
  const pager = (bladen) => (bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${st.blad ? "" : "disabled"}>Vorige</button><span class="muted">${st.blad + 1} van ${bladen}</span><button type="button" class="ghost" data-blad="1" ${st.blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : "");

  /** Het deel dat open staat opnieuw ophalen en tekenen. Komt er intussen een ander aan de beurt, dan telt dit niet meer. */
  async function teken() {
    const mij = ++beurt, hier = st.deel;
    try {
      if (!st.g) plusKnop.hidden = keuzeKnop.hidden = naastKnop.hidden = true; // pas te gebruiken als bekend is wie er in het gezin zitten
      if (!st.g || hier === "week") { const g = await haal(`/api/gezin?van=${st.van}`); if (mij !== beurt) return; st.g = g; }
      const er = !!st.g.gezin;
      for (const b of balk.children) { b.setAttribute("aria-pressed", String(b.dataset.deel === (ONDER[hier] ?? hier))); if (b.dataset.deel === "boodschappen" && st.g.boodschappen !== undefined) b.dataset.aantal = st.g.boodschappen || ""; }
      balk.hidden = !er || !!ONDER[hier]; terug.hidden = !ONDER[hier]; keuzeKnop.hidden = !er || !(hier === "boodschappen" || hier === "week");
      naastKnop.hidden = !er || hier !== "week" && hier !== "eten"; tab.classList.toggle("met-dagen", !naastKnop.hidden);
      plusKnop.hidden = !er || hier === "boodschappen" || hier === "eten" || hier === "leden" && !me().owner || hier === "zakgeld" && !st.g.ouder || hier === "klusjes" && !st.g.ouder;
      if (!er) { titel.textContent = "Gezin"; vak.innerHTML = me().owner ? leeg("personen", "Je hebt nog geen gezin. Maak er een en kies wie erbij hoort.", `<button type="button" class="primary" data-doe="maakgezin">${icoon("plus")}Gezin maken</button>`) : leeg("personen", "Je zit nog niet in een gezin. De eigenaar van deze cloud kan een gezin maken en jou erbij zetten."); return; }
      const html = await SCHERM[hier](); if (mij !== beurt) return;
      titel.textContent = hier === "week" ? st.g.gezin.naam : { recepten: "Recepten", zakgeld: "Zakgeld", gegevens: "Belangrijke gegevens", leden: "Wie hoort erbij" }[hier] ?? st.g.gezin.naam;
      zet(html);
    } catch (err) { if (mij === beurt) vak.innerHTML = leeg("fout", esc(err.message)); }
  }
  /** Tekenen zonder dat iemand die net typt zijn plek kwijtraakt. */
  function zet(html) {
    const el = document.activeElement, id = vak.contains(el) && el.id, plek = id ? [el.value, el.selectionStart] : null;
    vak.innerHTML = html; const nu = id && document.getElementById(id);
    if (nu) { nu.value = plek[0]; nu.focus(); try { nu.setSelectionRange(plek[1], plek[1]); } catch { /* geen tekstveld */ } }
  }

  // ───────── De week ─────────
  function dagRegel(d) {
    const items = d.items.filter((i) => !st.wie || !i.wie.length || i.wie.includes(st.wie)), open = d.dag === (st.open ?? st.g.dagen[0].dag) || !phoneScreen(), kop = hoofdletter(dagTekst(d.dag));
    const kort = [items.length === 1 ? esc(items[0].titel) : items.length ? `${items.length} afspraken` : "", esc(d.eten)].filter(Boolean).join(" · ");
    if (!open) return rij(`data-dag="${d.dag}"${kort ? "" : " data-leeg"}`, kop, kort, kort ? bollen([...new Set(items.flatMap((i) => i.wie))].slice(0, 4)) : `<small>Niets gepland</small>`);
    return `<li class="thuis-dag"><h3>${kop}</h3>${items.map((i) => `<button type="button" class="thuis-punt" data-afspraak="${i.id}@${i.begin}"><span class="thuis-tijd">${i.heleDag ? "Hele dag" : tijd(i.begin)}</span><span class="grow">${esc(i.titel)}${i.plek ? `<small>${esc(i.plek)}</small>` : ""}</span>${bollen(i.wie)}</button>`).join("")}
      ${d.eten ? `<button type="button" class="thuis-punt" data-eetdag="${d.dag}"><span class="thuis-tijd">Eten</span><span class="grow">${esc(d.eten)}</span></button>` : ""}${items.length || d.eten ? "" : '<p class="muted">Niets gepland</p>'}</li>`;
  }
  function week() {
    const g = st.g, straks = g.jarig[0], klusjes = g.klusjes.filter((k) => g.ouder ? !!k.wie || k.wie === null : k.wie === g.ik || k.wie === null);
    const nuOp = st.van === g.vandaag;
    return `${g.briefjes.length && nuOp ? `<div class="thuis-briefjes">${g.briefjes.map((b) => `<button type="button" class="thuis-brief" data-ga="prikbord"><span>${esc(b.tekst)}</span><small>${esc(naam(b.door) || b.van)}</small></button>`).join("")}</div>` : ""}
      <div class="chips thuis-wie" role="group" aria-label="Van wie"><button type="button" data-wie="" aria-pressed="${!st.wie}">Iedereen</button>${g.leden.map((l) => `<button type="button" data-wie="${l.id}" aria-pressed="${st.wie === l.id}"><i class="k${kleur(l.id)}"></i>${esc(l.naam.split(" ")[0])}</button>`).join("")}</div>
      ${bladeren(nuOp ? "Deze week" : `${dagTekst(st.van)} tot en met ${dagTekst(verder(st.van, 6))}`, "", 7, "week")}
      <ul class="file-list thuis-week zeven">${g.dagen.map(dagRegel).join("")}</ul>
      ${nuOp ? `<ul class="file-list">${straks ? rij('data-doe="jarigen"', `${esc(straks.naam)} is jarig`, `${hoofdletter(dagTekst(straks.dag))}${straks.wordt ? ` · wordt ${straks.wordt}` : ""}${g.jarig.length > 1 ? ` · en nog ${g.jarig.length - 1}` : ""}`, "", "ster") : ""}
      ${klusjes.length ? rij('data-ga="klusjes"', klusjes.length === 1 ? esc(klusjes[0].naam) : `${klusjes.length} klusjes te doen`, klusjes.length === 1 ? "Klusje voor vandaag" : "", "", "taken") : ""}
      ${g.vragen ? rij('data-ga="leden"', g.vragen === 1 ? "Een vraag van je kind" : `${g.vragen} vragen van je kinderen`, "Er staat iets klaar om goed te keuren", "", "vraag") : ""}
      ${g.wacht ? rij('data-ga="klusjes"', g.wacht === 1 ? "Eén klusje goedkeuren" : `${g.wacht} klusjes goedkeuren`, "", "", "vink") : ""}</ul>` : ""}`;
  }

  // ───────── Boodschappen: werkt ook door als je in de winkel geen bereik hebt ─────────
  const plank = () => "kar" + st.g.gezin.id;
  /** Wat is afgevinkt maar nog niet doorgegeven, bijvoorbeeld zonder verbinding. Het gaat er pas af als de cloud antwoord gaf. */
  const wachtrij = () => lade.lees(`${plank()}s`, {});
  async function geefDoor(id, af) {
    let r; try { r = await stuur(`/api/gezin/boodschappen/${id}`, "PATCH", { af }); } catch (err) { if (err.status !== 404) return false; /* straks opnieuw; alleen bij 404 staat het er niet meer */ }
    const nu = wachtrij(); if (nu[id] === af) { delete nu[id]; lade.zet(`${plank()}s`, nu); }
    return !!r;
  }
  async function boodschappen() {
    const mij = beurt; let l; await Promise.all([lade.haal(plank()), lade.haal(`${plank()}s`)]);
    try { for (const [id, af] of Object.entries(wachtrij())) await geefDoor(id, af); l = await haal("/api/gezin/boodschappen"); }
    catch (err) { l = lade.lees(plank()); if (!l || err.status) throw err; }
    if (mij !== beurt) return ""; // intussen is er getikt: dat is nieuwer
    for (const [id, af] of Object.entries(wachtrij())) { const b = l.items.find((x) => x.id === id); if (b) b.af = af ? b.af ?? 1 : null; }
    st.lijst = l; lade.zet(plank(), l); return lijstHtml();
  }
  function lijstHtml() {
    const l = st.lijst, open = l.items.filter((b) => b.af === null), af = l.items.filter((b) => b.af !== null); st.g.boodschappen = open.length; $('[data-deel="boodschappen"]', balk).dataset.aantal = open.length || "";
    const regel = (b) => `<li class="thuis-boodschap${b.af === null ? "" : " af"}"><button type="button" class="vinkje" data-af="${b.id}" role="checkbox" aria-checked="${b.af !== null}" aria-label="${esc(b.naam)}">${icoon("vink")}</button><button type="button" class="grow" data-boodschap="${b.id}">${esc(b.naam)}</button>${b.aantal ? `<span class="muted">${esc(b.aantal)}</span>` : ""}</li>`;
    let gang = "";
    return `<form class="taak-nieuw" id="boodschapErbij"><input id="boodschapTekst" autocomplete="off" enterkeyhint="done" placeholder="Bijvoorbeeld 2 melk, brood" aria-label="Wat heb je nodig"><button class="primary icoonknop" aria-label="Toevoegen">${icoon("plus")}</button></form>
      ${l.vaak.length ? `<div class="chips thuis-vaak">${l.vaak.slice(0, phoneScreen() ? 6 : 12).map((v) => `<button type="button" data-vaak="${esc(v)}">${esc(v)}</button>`).join("")}</div>` : ""}
      <ul class="thuis-lijst">${open.map((b) => { const kop = b.gang === gang ? "" : `<li class="taak-kop">${GANGEN[b.gang] ?? GANGEN.overig}</li>`; gang = b.gang; return kop + regel(b); }).join("")}</ul>
      ${open.length || af.length ? "" : leeg("koop", "De lijst is leeg.")}
      ${af.length ? `<details class="thuis-af"${open.length ? "" : " open"}><summary>In de kar (${af.length})</summary><ul class="thuis-lijst">${af.map(regel).join("")}</ul></details><div class="row-actions"><button type="button" class="primary" data-doe="klaar">Boodschappen gedaan</button></div>` : ""}`;
  }
  /** Eerst op dit toestel vastleggen (dat duurt een oogwenk), dan op het scherm, daarna pas doorgeven: wat je afgevinkt ziet blijft afgevinkt, ook als je de app meteen sluit. */
  async function vink(id) {
    const b = st.lijst.items.find((x) => x.id === id), af = b.af === null, mij = ++beurt; b.af = af ? Date.now() : null;
    const vast = lade.zet(`${plank()}s`, { ...wachtrij(), [id]: af }); lade.zet(plank(), st.lijst);
    await Promise.race([vast, new Promise((r) => setTimeout(r, 1000))]); if (mij === beurt) zet(lijstHtml());
    await geefDoor(id, af);
  }
  async function erbij(tekst) { if (!tekst.trim()) return; const l = await stuur("/api/gezin/boodschappen", "POST", { tekst }); beurt++; st.lijst = l; lade.zet(plank(), l); zet(lijstHtml()); }
  function boodschapVenster(b) {
    venster(`<h3>Boodschap wijzigen</h3><label>Wat<input name="naam" required maxlength="120" autocomplete="off" value="${esc(b.naam)}"></label><label>Hoeveel<input name="aantal" maxlength="60" autocomplete="off" value="${esc(b.aantal)}"></label>
      <label>Waar in de winkel<select name="gang">${st.lijst.gangen.map((g) => `<option value="${g}" ${g === b.gang ? "selected" : ""}>${GANGEN[g]}</option>`).join("")}</select><small>Dit onthouden we voor de volgende keer.</small></label>`, {
      weg: () => stuur(`/api/gezin/boodschappen/${b.id}`, "DELETE"),
      bewaar: (f) => stuur(`/api/gezin/boodschappen/${b.id}`, "PATCH", { naam: f.naam.value, aantal: f.aantal.value, ...(f.gang.value === b.gang ? {} : { gang: f.gang.value }) }),
    });
    zonderToetsenbord(dlg);
  }
  function gangenVenster() {
    let volg = [...st.lijst.gangen];
    const form = venster(`<h3>De volgorde van jullie winkel</h3><p class="muted">Zo loop je de lijst in één keer af.</p><ul class="thuis-gangen"></ul>`, { vol: true, bewaar: () => stuur("/api/gezin/gangen", "PUT", { gangen: volg }) }), ul = $("ul", form);
    const vul = () => { ul.innerHTML = volg.map((g, i) => `<li><span class="grow">${GANGEN[g]}</span><button type="button" class="ghost icoonknop" data-op="${i}" aria-label="${GANGEN[g]} omhoog" ${i ? "" : "disabled"}><span class="thuis-op">${icoon("rechts")}</span></button></li>`).join(""); };
    ul.onclick = (e) => { const b = e.target.closest("[data-op]"); if (!b) return; const i = Number(b.dataset.op); [volg[i - 1], volg[i]] = [volg[i], volg[i - 1]]; vul(); ul.querySelector(`[data-op="${i - 1}"]`)?.focus(); }; vul();
  }

  // ───────── Eten ─────────
  async function eten() {
    const w = await haal(`/api/gezin/weekmenu?van=${st.eten}`); st.menu = w;
    return `${bladeren(st.eten === dagVan(new Date()) ? "Deze week" : `${dagTekst(st.eten)} tot en met ${dagTekst(verder(st.eten, 6))}`, "", 7, "eten")}
      <ul class="file-list thuis-week zeven">${w.dagen.map((d) => `<li><button type="button" class="file-row thuis-maal" data-eetdag="${d.dag}"><span class="thuis-dagnaam">${hoofdletter(dagTekst(d.dag))}</span><span class="grow">${d.naam ? `<b>${esc(d.naam)}</b>` : '<span class="muted">Nog niets gekozen</span>'}</span>${d.recept ? `<span class="thuis-merk" title="Met recept">${icoon("lijst")}</span>` : ""}</button></li>`).join("")}</ul>
      <div class="row-actions">${w.dagen.some((d) => d.recept) ? '<button type="button" class="primary" data-doe="menulijst">Naar de boodschappen</button>' : ""}<button type="button" class="ghost" data-ga="recepten">Recepten</button></div>`;
  }
  async function eetVenster(dag) {
    const [alle, w] = await Promise.all([haal("/api/gezin/recepten"), haal(`/api/gezin/weekmenu?van=${dag}`)]), nu = w.dagen[0];
    const form = venster(`<h3>${hoofdletter(dagTekst(dag))}</h3><label>Wat eten jullie<input name="tekst" maxlength="200" autocomplete="off" value="${esc(nu.naam)}" placeholder="Typ iets, of kies een recept"></label><ul class="file-list thuis-kies"></ul>${nu.recept ? '<div class="row-actions"><button type="button" class="ghost" data-recept-open>Recept bekijken</button></div>' : ""}`, {
      weg: nu.naam ? () => stuur(`/api/gezin/weekmenu/${dag}`, "PUT", {}) : null, wegTekst: "Leegmaken",
      bewaar: (f) => { const t = f.tekst.value.trim(), r = alle.find((x) => x.naam.toLowerCase() === t.toLowerCase()); return stuur(`/api/gezin/weekmenu/${dag}`, "PUT", r ? { recept: r.id } : { tekst: t }); },
    }), veld = form.elements.tekst, ul = $("ul", form);
    // Wat je het langst niet at staat vooraan.
    const vul = () => { const q = plat(veld.value).trim(), z = q === plat(nu.naam) ? "" : q; ul.innerHTML = alle.filter((r) => !z || plat(r.naam).includes(z)).sort((a, b) => (a.laatst ?? "").localeCompare(b.laatst ?? "")).slice(0, 5).map((r) => rij(`data-neem="${r.id}"`, esc(r.naam), r.laatst ? `Laatst gegeten: ${dagTekst(r.laatst)}` : "Nog niet gegeten")).join(""); };
    veld.oninput = vul; vul();
    ul.onclick = async (e) => { const b = e.target.closest("[data-neem]"); if (!b) return; try { await stuur(`/api/gezin/weekmenu/${dag}`, "PUT", { recept: b.dataset.neem }); dlg.close(); teken(); } catch (err) { $(".error", form).textContent = err.message; } };
    if (nu.recept) $("[data-recept-open]", form).onclick = () => { dlg.close(); ga(`recepten/${nu.recept}`); };
    zonderToetsenbord(dlg);
  }
  async function menulijst(recept) {
    const n = st.menu?.personen ?? (await haal("/api/gezin/weekmenu")).personen;
    venster(`<h3>Naar de boodschappen</h3><p class="muted">${recept ? "Alles wat je voor dit recept nodig hebt komt op de lijst." : "Alles wat je voor de recepten van deze week nodig hebt komt op de lijst."}</p><p class="muted">Wat je al in huis hebt, haal je er daarna af.</p><label>Voor hoeveel mensen<input name="personen" type="number" min="1" max="50" required value="${n}"></label>`, {
      knop: "Op de lijst", bewaar: async (f) => { const r = await stuur("/api/gezin/weekmenu/boodschappen", "POST", { personen: Number(f.personen.value), ...(recept ? { recept } : { van: st.eten, tot: verder(st.eten, 6) }) }); return () => { zeg(r.aantal === 1 ? "Eén boodschap op de lijst gezet." : `${r.aantal} boodschappen op de lijst gezet.`); ga("boodschappen"); }; },
    });
  }
  async function recepten() {
    if (st.sub) return recept(st.sub);
    const q = plat(st.zoek).trim(), alle = (st.recepten = await haal("/api/gezin/recepten")).filter((r) => !q || plat(r.naam).includes(q)), n = perBlad(), bladen = Math.max(1, Math.ceil(alle.length / n)); st.blad = Math.min(st.blad, bladen - 1);
    if (!st.recepten.length) return leeg("lijst", "Nog geen recepten. Haal er een op van een website, of schrijf er zelf een.", '<button type="button" class="primary" data-doe="ophalen">Van een website</button><button type="button" class="ghost" data-doe="receptnieuw">Zelf schrijven</button>');
    return `<div class="thuis-zoek"><input id="receptZoek" type="search" placeholder="Zoek een recept" aria-label="Zoek een recept" value="${esc(st.zoek)}"></div><ul class="file-list">${alle.slice(st.blad * n, (st.blad + 1) * n).map((r) => rij(`data-ga="recepten/${r.id}"`, esc(r.naam), r.laatst ? `Laatst gegeten: ${dagTekst(r.laatst)}` : "")).join("") || '<li class="files-empty">Geen recept gevonden.</li>'}</ul>${pager(bladen)}`;
  }
  async function recept(id) {
    const r = await haal(`/api/gezin/recepten/${id}`); st.recept = r;
    const regels = (t) => t.split("\n").map((x) => x.trim()).filter(Boolean);
    return `<h3 class="thuis-recept">${esc(r.naam)}</h3><p class="muted">${r.personen === 1 ? "Voor één persoon" : `Voor ${r.personen} personen`}${r.bron ? ` · <a href="${esc(r.bron)}" target="_blank" rel="noopener noreferrer">${esc(new URL(r.bron).hostname.replace(/^www\./, ""))}</a>` : ""}</p>
      <div class="row-actions"><button type="button" class="primary" data-doe="receptlijst">Naar de boodschappen</button><button type="button" class="ghost" data-doe="receptdag">Op het menu</button><button type="button" class="ghost icoonknop" data-doe="receptwijzig" aria-label="Wijzigen">${icoon("schrijf")}</button></div>
      <details class="thuis-stuk" open><summary>Nodig</summary><ul>${regels(r.nodig).map((x) => `<li>${esc(x)}</li>`).join("") || '<li class="muted">Niets ingevuld</li>'}</ul></details>
      <details class="thuis-stuk" ${phoneScreen() ? "" : "open"}><summary>Zo maak je het</summary><ol>${regels(r.maken).map((x) => `<li>${esc(x.replace(/^\d+[.)]\s*/, ""))}</li>`).join("") || '<li class="muted">Niets ingevuld</li>'}</ol></details>`;
  }
  function receptVenster(r = {}) {
    const form = venster(`<h3>${r.id ? "Recept wijzigen" : "Nieuw recept"}</h3><div class="row taak-rij"><label class="thuis-breed">Naam<input name="naam" required maxlength="200" autocomplete="off" value="${esc(r.naam ?? "")}"></label><label>Personen<input name="personen" type="number" min="1" max="50" required value="${r.personen ?? 4}"></label></div>
      <label>Nodig<textarea name="nodig" rows="6" maxlength="10000" placeholder="Bijvoorbeeld:&#10;200 g bloem&#10;2 eieren">${esc(r.nodig ?? "")}</textarea><small>Eén per regel.</small></label><label>Zo maak je het<textarea name="maken" rows="6" maxlength="30000">${esc(r.maken ?? "")}</textarea></label>`, {
      vol: true, weg: r.id ? async () => { if (!confirm(`${r.naam} verwijderen?`)) return false; await stuur(`/api/gezin/recepten/${r.id}`, "DELETE"); return () => ga("recepten"); } : null,
      bewaar: async (f) => { const x = await stuur(r.id ? `/api/gezin/recepten/${r.id}` : "/api/gezin/recepten", r.id ? "PATCH" : "POST", { naam: f.naam.value, personen: Number(f.personen.value), nodig: f.nodig.value, maken: f.maken.value, bron: r.bron ?? "" }); if (!r.id) return () => ga(`recepten/${x.id}`); },
    });
    if (!r.naam) form.elements.naam.focus(); else zonderToetsenbord(dlg);
  }
  function ophalen() {
    const form = venster(`<h3>Recept van een website</h3><p class="muted">Plak het adres van de pagina. Je kijkt het daarna zelf na.</p><label>Adres<input name="adres" type="url" required maxlength="2000" autocomplete="off" placeholder="https://"></label>`, { knop: "Ophalen", bewaar: async (f) => { const r = await stuur("/api/gezin/recepten/ophalen", "POST", { adres: f.adres.value }); return () => receptVenster(r); }, daarna: () => {} });
    form.elements.adres.focus();
  }

  // ───────── Klusjes en zakgeld ─────────
  const loon = (k) => [k.centen ? euro(k.centen) : "", k.sterren ? (k.sterren === 1 ? "1 ster" : `${k.sterren} sterren`) : ""].filter(Boolean).join(" en ");
  /** Een ouder tikt op een klusje om het te wijzigen. */
  const klusTekst = (b, html) => (st.g.ouder ? `<button type="button" class="grow" data-kluswijzig="${b.id}">${html}</button>` : `<span class="grow">${html}</span>`);
  async function klusjes() {
    const k = await haal(`/api/gezin/klusjes?dag=${st.dag}`); st.klus = k;
    const mijn = (b) => k.ouder || b.wie === st.g.ik || b.wie === null, mag = st.dag <= dagVan(new Date());
    return `${k.wacht.length ? `<section class="thuis-wacht"><h3>Goedkeuren</h3><ul class="file-list">${k.wacht.slice(0, 5).map((w, i) => `<li><span class="file-row"><span class="grow"><b>${esc(w.naam)}</b><small>${[esc(naam(w.wie)), dagTekst(w.dag), loon(w)].filter(Boolean).join(" · ")}</small></span></span><button type="button" class="ghost icoonknop" data-keur="${i}" data-goed="" aria-label="Niet goed">${icoon("sluit")}</button><button type="button" class="primary icoonknop" data-keur="${i}" data-goed="1" aria-label="Goedkeuren">${icoon("vink")}</button></li>`).join("")}</ul></section>` : ""}
      ${bladeren(hoofdletter(dagTekst(st.dag)), "", 1, "klusdag")}
      <ul class="thuis-lijst">${k.klusjes.map((b, i) => `<li class="thuis-boodschap${b.klaar ? " af" : ""}"><button type="button" class="vinkje" data-klus="${i}" role="checkbox" aria-checked="${b.klaar}" aria-label="${esc(b.naam)}" ${mijn(b) && mag ? "" : "disabled"}>${icoon("vink")}</button>${klusTekst(b, `${esc(b.naam)}<small>${[b.wacht ? "Wacht op goedkeuring" : b.wie || b.door ? esc(naam(b.door ?? b.wie)) : "Voor wie er zin in heeft", b.ritme === "week" ? "deze week" : "", loon(b)].filter(Boolean).join(" · ")}</small>`)}${b.door ?? b.wie ? bollen([b.door ?? b.wie]) : ""}</li>`).join("")}</ul>
      ${k.klusjes.length ? "" : leeg("taken", k.ouder ? "Geen klusjes op deze dag. Met de plus maak je er een." : "Geen klusjes op deze dag.")}
      <div class="row-actions">${k.ouder ? '<button type="button" class="ghost" data-doe="alleklusjes">Alle klusjes</button>' : ""}<button type="button" class="ghost" data-ga="zakgeld">Zakgeld</button></div>`;
  }
  function klusVenster(k = {}) {
    const dagen = k.dagen ?? [0, 1, 2, 3, 4, 5, 6], wie = k.wie ?? [], kort = weekdagen();
    const form = venster(`<h3>${k.id ? "Klusje wijzigen" : "Nieuw klusje"}</h3><label>Wat moet er gebeuren<input name="naam" required maxlength="120" autocomplete="off" value="${esc(k.naam ?? "")}" placeholder="Bijvoorbeeld de vaatwasser uitruimen"></label>
      <label>Hoe vaak<select name="ritme">${Object.entries(RITME).map(([id, l]) => `<option value="${id}" ${id === (k.ritme ?? "dag") ? "selected" : ""}>${l}</option>`).join("")}</select></label><div class="thuis-dagen" role="group" aria-label="Dagen">${kort.map((d, i) => `<label><input type="checkbox" name="dag" value="${i}" ${dagen.includes(i) ? "checked" : ""}><span>${d}</span></label>`).join("")}</div>
      <fieldset class="thuis-mensen"><legend>Wie</legend>${st.g.leden.map((l) => `<label><input type="checkbox" name="wie" value="${l.id}" ${wie.includes(l.id) ? "checked" : ""}><span>${esc(l.naam.split(" ")[0])}</span></label>`).join("")}<small>Kies je er meer, dan is elke week een ander aan de beurt.</small></fieldset>
      <div class="row taak-rij"><label>Geld erbij<input name="geld" inputmode="decimal" placeholder="Bijv. 0,50" value="${k.centen ? euro(k.centen, false) : ""}"></label><label>Sterren erbij<input name="sterren" type="number" min="0" max="100" value="${k.sterren || ""}"></label></div>`, {
      weg: k.id ? async () => { if (!confirm(`${k.naam} verwijderen? Zakgeld dat al is verdiend blijft staan.`)) return false; await stuur(`/api/gezin/klusjes/${k.id}`, "DELETE"); } : null,
      bewaar: async () => {
        const f = form.elements, aan = (n) => [...form.querySelectorAll(`[name=${n}]:checked`)].map((x) => Number(x.value));
        await stuur(k.id ? `/api/gezin/klusjes/${k.id}` : "/api/gezin/klusjes", k.id ? "PATCH" : "POST", { naam: f.naam.value, ritme: f.ritme.value, dagen: aan("dag"), wie: aan("wie"), centen: f.geld.value.trim() ? leesEuro(f.geld.value) : 0, sterren: Number(f.sterren.value) || 0 });
      },
    });
    const bij = () => { $(".thuis-dagen", form).hidden = form.elements.ritme.value !== "dag"; }; form.elements.ritme.onchange = bij; bij();
    if (k.id) zonderToetsenbord(dlg); else form.elements.naam.focus();
  }
  async function alleklusjes() {
    const alle = await haal("/api/gezin/klusjes/alle"), kort = weekdagen(); st.alle = alle;
    const wanneer = (k) => (k.ritme === "dag" ? (k.dagen.length === 7 ? "Elke dag" : [...k.dagen].sort().map((d) => kort[d]).join(", ")) : RITME[k.ritme]);
    venster(`<h3>Alle klusjes</h3><ul class="file-list">${alle.map((k, i) => rij(`data-alle="${i}"`, esc(k.naam), `${wanneer(k)}${k.wie.length ? ` · ${k.wie.map((w) => esc(naam(w))).filter(Boolean).join(", ")}` : ""}`)).join("") || '<li class="files-empty">Nog geen klusjes.</li>'}</ul>`, { vol: true });
    $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-alle]"); if (b) klusVenster(alle[b.dataset.alle]); };
  }
  async function zakgeld() {
    const z = await haal("/api/gezin/zakgeld"); st.geld = z;
    if (!z.ouder) return zakboek(z.mensen[0], true);
    return `<ul class="file-list">${z.mensen.map((m, i) => rij(`data-boek="${i}"`, esc(m.naam), m.vast ? `Elke ${langeDag(m.vast.weekdag)} ${euro(m.vast.centen)} erbij` : "Geen vast zakgeld", `<span class="thuis-geld"><b>${euro(m.centen)}</b>${m.sterren ? `<small>${m.sterren === 1 ? "1 ster" : `${m.sterren} sterren`}</small>` : ""}</span>`)).join("")}</ul>
      ${z.mensen.length ? '<p class="muted">Dit is een boekje. Er gaat geen echt geld heen en weer.</p>' : leeg("euro", "Er zijn nog geen kinderen in jullie gezin. Iedereen die geen ouder is krijgt hier een eigen boekje.")}`;
  }
  async function zakboek(m, kaal) {
    const b = await haal(`/api/gezin/zakgeld/${m.id}`);
    return `<p class="thuis-saldo"><b>${euro(b.centen)}</b>${b.sterren ? `<span>${icoon("ster")}${b.sterren}</span>` : ""}</p>${kaal && m.vast ? `<p class="muted">Elke ${langeDag(m.vast.weekdag)} komt er ${euro(m.vast.centen)} bij.</p>` : ""}
      <ul class="file-list">${b.regels.slice(0, phoneScreen() ? 6 : 20).map((r) => `<li class="thuis-regel"><span class="grow"><b>${esc(r.wat)}</b><small>${dagTekst(dagVan(new Date(r.at)))}</small></span><span>${[r.centen ? `${r.centen > 0 ? "+" : ""}${euro(r.centen)}` : "", r.sterren ? `${r.sterren > 0 ? "+" : ""}${r.sterren}${icoon("ster")}` : ""].filter(Boolean).join(" ")}</span></li>`).join("") || '<li class="files-empty">Er is nog niets bijgekomen.</li>'}</ul>`;
  }
  async function boekVenster(m) {
    venster(`<h3>${esc(m.naam)}</h3>${await zakboek(m)}<div class="row-actions"><button type="button" class="ghost" data-boekdoe="bij">Erbij</button><button type="button" class="ghost" data-boekdoe="af">Eraf</button><button type="button" class="ghost" data-boekdoe="vast">Elke week</button></div>`);
    $(".row-actions", dlg).onclick = (e) => { const d = e.target.closest("[data-boekdoe]")?.dataset.boekdoe; if (d === "vast") vastVenster(m); else if (d) bijVenster(m, d === "bij" ? 1 : -1); };
  }
  function bijVenster(m, teken) {
    const form = venster(`<h3>${teken > 0 ? "Erbij" : "Eraf"} voor ${esc(m.naam)}</h3><div class="row taak-rij"><label>Bedrag<input name="geld" inputmode="decimal" placeholder="Bijv. 2,50"></label><label>Sterren<input name="sterren" type="number" min="0" max="10000"></label></div><label>Waarvoor<input name="wat" maxlength="120" autocomplete="off" placeholder="${teken > 0 ? "Bijvoorbeeld van oma" : "Bijvoorbeeld uitgegeven in de winkel"}"></label>`, {
      bewaar: (f) => stuur(`/api/gezin/zakgeld/${m.id}`, "POST", { centen: f.geld.value.trim() ? teken * leesEuro(f.geld.value) : 0, sterren: teken * (Number(f.sterren.value) || 0), wat: f.wat.value }) });
    form.elements.geld.focus();
  }
  function vastVenster(m) {
    venster(`<h3>Zakgeld voor ${esc(m.naam)}</h3><div class="row taak-rij"><label>Elke week<input name="geld" inputmode="decimal" placeholder="Bijv. 2,50" value="${m.vast ? euro(m.vast.centen, false) : ""}"></label><label>Op<select name="weekdag">${Array.from({ length: 7 }, (_, i) => `<option value="${i}" ${i === (m.vast?.weekdag ?? 5) ? "selected" : ""}>${langeDag(i)}</option>`).join("")}</select></label></div><p class="muted">Laat het bedrag leeg om te stoppen.</p>`, {
      bewaar: (f) => stuur(`/api/gezin/zakgeld/${m.id}/vast`, "PUT", { centen: f.geld.value.trim() ? leesEuro(f.geld.value) : 0, weekdag: Number(f.weekdag.value) }) });
  }

  // ───────── Prikbord en gegevens ─────────
  async function prikbord() {
    const p = await haal("/api/gezin/prikbord"); st.prik = p;
    return `<div class="thuis-briefjes groot">${p.briefjes.slice(0, phoneScreen() ? 8 : 60).map((b, i) => `<button type="button" class="thuis-brief" data-brief="${i}"><span>${esc(b.tekst)}</span><small>${esc(naam(b.door) || b.van)}${b.tot ? ` · tot en met ${dagTekst(b.tot)}` : ""}</small></button>`).join("")}</div>${p.briefjes.length ? "" : leeg("vast", "Er hangt nog niets op het prikbord.")}
      <ul class="file-list">${rij('data-ga="gegevens"', "Belangrijke gegevens", "Huisarts, school, wifi en verzekering", "", "info")}</ul>`;
  }
  function briefVenster(b = {}) {
    const mag = !b.id || b.door === st.g.ik || st.g.ouder;
    if (!mag) return venster(`<h3>${esc(b.van)}</h3><p class="thuis-tekst">${esc(b.tekst)}</p>`);
    const form = venster(`<h3>${b.id ? "Briefje" : "Nieuw briefje"}</h3><label>Tekst<textarea name="tekst" rows="4" required maxlength="1000">${esc(b.tekst ?? "")}</textarea></label><label>Hangt tot en met<input type="date" name="tot" value="${b.tot ?? ""}"><small>Leeg laten mag. Dan blijft het hangen.</small></label>`, {
      wegTekst: "Weghalen", weg: b.id ? async () => { await stuur(`/api/gezin/prikbord/${b.id}`, "DELETE"); } : null, knop: b.id ? "Opslaan" : "Ophangen",
      bewaar: (f) => stuur(b.id ? `/api/gezin/prikbord/${b.id}` : "/api/gezin/prikbord", b.id ? "PATCH" : "POST", { tekst: f.tekst.value, tot: f.tot.value || null }) });
    if (b.id) zonderToetsenbord(dlg); else form.elements.tekst.focus();
  }
  async function gegevens() {
    const g = await haal("/api/gezin/gegevens"); st.geg = g.items; const n = perBlad(), bladen = Math.max(1, Math.ceil(g.items.length / n)); st.blad = Math.min(st.blad, bladen - 1);
    return `<ul class="file-list">${g.items.slice(st.blad * n, (st.blad + 1) * n).map((x, i) => rij(`data-gegeven="${st.blad * n + i}"`, esc(x.naam), [esc(x.waarde), x.ouders ? "Alleen ouders" : ""].filter(Boolean).join(" · "), "", SOORTEN[x.soort]?.[1] ?? "info")).join("")}</ul>${pager(bladen)}${g.items.length ? "" : leeg("info", "Zet hier wat iedereen thuis moet kunnen vinden, zoals het nummer van de huisarts.")}
      <p class="muted">Bewaar wachtwoorden en pincodes liever in je Kluis.</p>`;
  }
  function gegevenVenster(x = {}) {
    const bel = /^[+\d][\d\s()-]{5,}$/.test(x.waarde ?? "");
    const form = venster(`<h3>${x.id ? esc(x.naam) : "Nieuw gegeven"}</h3>${x.id && x.waarde ? `<div class="row-actions">${bel ? `<a class="btn ghost" href="tel:${esc(x.waarde.replace(/[^\d+]/g, ""))}">${icoon("telefoon")}Bellen</a>` : ""}<button type="button" class="ghost" data-kopieer>Kopiëren</button></div>` : ""}
      <label>Wat<input name="naam" required maxlength="120" autocomplete="off" value="${esc(x.naam ?? "")}" placeholder="Bijvoorbeeld Huisarts"></label><label>Nummer of gegeven<input name="waarde" maxlength="500" autocomplete="off" value="${esc(x.waarde ?? "")}"></label>
      <label>Soort<select name="soort">${Object.entries(SOORTEN).map(([id, [l]]) => `<option value="${id}" ${id === (x.soort ?? "zorg") ? "selected" : ""}>${l}</option>`).join("")}</select></label><label>Notitie<textarea name="notitie" rows="2" maxlength="2000">${esc(x.notitie ?? "")}</textarea></label>
      ${st.g.ouder ? `<label class="check"><input type="checkbox" name="ouders" ${x.ouders ? "checked" : ""}>Alleen ouders zien dit</label>` : ""}`, {
      weg: x.id ? async () => { const { id, ...r } = x; await stuur(`/api/gezin/gegevens/${id}`, "DELETE"); return () => zeg("Verwijderd.", () => stuur("/api/gezin/gegevens", "POST", r)); } : null,
      bewaar: (f) => stuur(x.id ? `/api/gezin/gegevens/${x.id}` : "/api/gezin/gegevens", x.id ? "PATCH" : "POST", { naam: f.naam.value, waarde: f.waarde.value, soort: f.soort.value, notitie: f.notitie.value, ...(f.ouders ? { ouders: f.ouders.checked } : {}) }) });
    const k = $("[data-kopieer]", form); if (k) k.onclick = async () => { await navigator.clipboard.writeText(x.waarde); zeg("Gekopieerd."); };
    if (x.id) zonderToetsenbord(dlg); else form.elements.naam.focus();
  }

  // ───────── Wie hoort erbij, en de afspraken met een kind ─────────
  const NIVEAU = { jong: ["Jong", "Tot een jaar of twaalf. Mailen kan met het gezin en met wie jij goedkeurt."], opgroeiend: ["Opgroeiend", "Vanaf een jaar of twaalf. Mailen kan met iedereen."], vrij: ["Vrij", "Je kind beslist alles zelf."] };
  const DEEL = { bestand: "Een link naar een bestand of map", ontvangen: "Bestanden ontvangen van buiten", album: "Een link naar een album", boeken: "Een pagina waar anderen een afspraak maken", cloud: "Delen met iemand in een andere cloud" };
  const vraagTekst = (v) => (v.soort === "adres" ? [esc(v.naam || v.wat), [v.naam ? esc(v.wat) : "Wil hiermee mailen", v.wacht ? (v.wacht === 1 ? "1 bericht wacht" : `${v.wacht} berichten wachten`) : ""].filter(Boolean).join(" · ")] : v.soort === "onderdeel" ? [esc(v.naam), "Wil dit onderdeel gebruiken"] : [esc(v.naam) || DEEL[v.wat], v.naam ? DEEL[v.wat] : "Buiten de cloud"]);
  const afsprakenKort = (a) => (a ? [NIVEAU[a.niveau][0], a.stil ? `stil van ${a.stil.van} tot ${a.stil.tot}` : ""].filter(Boolean).join(" · ") : "Geen afspraken");
  async function leden() {
    const l = await haal("/api/gezin/leden"); st.mensen = l.leden;
    const ik = l.leden.find((x) => x.id === l.ik), vragen = l.ouder ? l.leden.flatMap((x) => (x.id === l.ik ? [] : (x.vragen ?? []).map((v) => ({ ...v, van: x.naam })))) : []; st.vragen = vragen;
    return `${vragen.length ? `<section class="thuis-wacht"><h3>Mag dit?</h3><ul class="file-list">${vragen.slice(0, 5).map((v, i) => { const [kop, sub] = vraagTekst(v); return `<li><span class="file-row"><span class="grow"><b>${esc(v.van)}: ${kop}</b><small>${sub}</small></span></span><button type="button" class="ghost icoonknop" data-vraag="${i}" data-goed="" aria-label="Nee">${icoon("sluit")}</button><button type="button" class="primary icoonknop" data-vraag="${i}" data-goed="1" aria-label="Ja">${icoon("vink")}</button></li>`; }).join("")}</ul>${vragen.length > 5 ? `<p class="muted">En nog ${vragen.length - 5} hierna.</p>` : ""}</section>` : ""}
      <ul class="file-list">${l.leden.map((x, i) => (l.ouder && !x.ouder && !x.eigenaar ? rij(`data-lid="${i}"`, esc(x.naam), afsprakenKort(x.afspraken), icoon("rechts", "chev")) : `<li class="thuis-regel">${bol(x.id)}<span class="grow"><b>${esc(x.naam)}</b><small>${x.ouder ? "Ouder" : x.id === l.ik ? "Jij" : ""}</small></span></li>`)).join("")}</ul>
      ${l.ouder ? `<ul class="file-list">${rij('data-doe="schermen"', "Keukenscherm", "Een tablet aan de muur met de dag van jullie gezin", icoon("rechts", "chev"), "computer")}${rij('data-doe="ruimte"', "Ruimte en kosten", "Hoeveel ieder bewaart", icoon("rechts", "chev"), "opslag")}</ul>` : ""}${ik.afspraken ? mijnAfspraken(ik) : ""}`;
  }
  /** Wat een kind zelf ziet: dezelfde afspraken als de ouder, in gewone woorden. */
  function mijnAfspraken({ afspraken: a, vragen, delen = [] }) {
    const uit = delen.filter((d) => !d.mag), ander = vragen.filter((v) => v.soort !== "onderdeel"), gevraagd = (d) => vragen.some((v) => v.soort === "onderdeel" && v.wat === d.id);
    const punt = (ic, t) => `<li class="thuis-regel">${icoon(ic)}<span class="grow">${t}</span></li>`;
    return `<h3 class="thuis-kop">Jouw afspraken</h3><ul class="file-list thuis-afspraken">${punt("mail", a.mail === "goed" ? "Je mailt met je gezin en met wie een ouder goedkeurt." : "Je mailt met wie je wilt.")}${punt("delen", a.buiten === "vragen" ? "Voor delen buiten de cloud vraag je het eerst." : "Je mag delen buiten de cloud.")}${a.stil ? punt("maan", `Je krijgt geen meldingen van ${a.stil.van} tot ${a.stil.tot}.`) : ""}${punt("slot", "Je ouders zien met wie je wilt mailen, maar niet wat je schrijft.")}</ul>
      ${uit.length ? `<h3 class="thuis-kop">Staat nog uit</h3><ul class="file-list">${uit.map((d) => `<li class="thuis-regel"><span class="grow"><b>${esc(d.naam)}</b></span>${gevraagd(d) ? '<small>Gevraagd</small>' : `<button type="button" class="ghost" data-vraagom="${esc(d.id)}">Vragen</button>`}</li>`).join("")}</ul>` : ""}
      ${ander.length ? `<h3 class="thuis-kop">Gevraagd</h3><ul class="file-list">${ander.slice(0, 5).map((v) => { const [kop, sub] = vraagTekst(v); return `<li class="thuis-regel"><span class="grow"><b>${kop}</b><small>${sub}</small></span></li>`; }).join("")}</ul>` : ""}`;
  }
  async function schermen(lijst) {
    const l = lijst ?? await haal("/api/gezin/schermen");
    venster(`<h3>Keukenscherm</h3><p class="muted">Een tablet laat de agenda van het gezin, klusjes, boodschappen en briefjes zien. Hij kan verder nergens bij.</p>${l.length ? `<ul class="file-list">${l.map((s) => `<li class="thuis-regel"><span class="grow"><b>${esc(s.naam)}</b><small>${s.laatst ? `Laatst gebruikt: ${dagTekst(dagVan(new Date(s.laatst)))}` : ""}</small></span><button type="button" class="ghost danger" data-los="${s.id}">Ontkoppelen</button></li>`).join("")}</ul>` : ""}<label>Naam<input name="naam" maxlength="60" autocomplete="off" value="Keuken"></label>`, {
      knop: "Scherm koppelen", bewaar: async (f) => { const c = await stuur("/api/gezin/schermen", "POST", { naam: f.naam.value }); venster(`<h3>Open dit op de tablet</h3><p>Scan de code met de tablet, of ga naar <b>${esc(c.adres.replace(/^https?:\/\//, ""))}</b> en vul dit in:</p><p class="thuis-code">${c.code.slice(0, 4)} ${c.code.slice(4)}</p><img class="thuis-qr" src="${esc(c.qr)}" alt="Code om te scannen" width="180" height="180"><p class="muted">De code werkt één keer en een kwartier lang.</p>`); return false; },
    });
    const ul = $("ul", dlg); if (ul) ul.onclick = (e) => { const b = e.target.closest("[data-los]"); if (b) probeer(async () => schermen(await stuur(`/api/gezin/schermen/${b.dataset.los}`, "DELETE"))); };
    zonderToetsenbord(dlg);
  }
  /** Alleen de eigenaar van de cloud: account, plek in het gezin en afspraken in één keer. */
  function kindErbij() {
    const na = me().address.split("@")[1], maakAdres = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "");
    const woord = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("").replace(/(.{4})(?=.)/g, "$1-");
    const form = venster(`<h3>Kind toevoegen</h3><label>Naam<input name="naam" required maxlength="60" autocomplete="off"></label><label>Mailadres<span class="row"><input name="adres" required maxlength="64" autocomplete="off" autocapitalize="none" spellcheck="false" class="grow"><span class="muted">@${esc(na)}</span></span></label><label>Wachtwoord<input name="woord" required minlength="10" maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" value="${woord}"></label>
      <div class="seg">${Object.entries(NIVEAU).map(([id, [l]]) => `<label><input type="radio" name="niveau" value="${id}" ${id === "jong" ? "checked" : ""}>${l}</label>`).join("")}</div><p class="muted" data-uitleg></p>`, {
      knop: "Toevoegen", bewaar: async (f) => {
        const wat = { naam: f.naam.value.trim(), adres: f.adres.value.trim(), woord: f.woord.value, niveau: f.niveau.value };
        const { user } = await api("/api/users", { method: "POST", body: { name: wat.naam, localpart: wat.adres, password: wat.woord, groepen: [st.g.gezin.id] } });
        let mis = ""; if (wat.niveau !== "vrij") try { await stuur(`/api/gezin/leden/${user.id}/afspraken`, "PUT", { niveau: wat.niveau }); } catch (err) { mis = err.message; }
        return () => venster(`<h3>${esc(user.name)} hoort erbij</h3><p>Hiermee logt ${esc(user.name)} in:</p><p><b>${esc(user.address)}</b><br><b>${esc(wat.woord)}</b></p><p class="muted">Schrijf het wachtwoord over. Later is het niet meer te zien.</p>${mis ? `<p class="error" role="alert">De afspraken zijn nog niet gemaakt: ${esc(mis)} Tik op de naam om het nog eens te doen.</p>` : ""}`);
      },
    }), f = form.elements; let zelf = false;
    f.adres.oninput = () => { zelf = true; }; f.naam.oninput = () => { if (!zelf) f.adres.value = maakAdres(f.naam.value); };
    const bij = () => { $("[data-uitleg]", form).textContent = NIVEAU[f.niveau.value][1]; }; for (const r of form.querySelectorAll("[name=niveau]")) r.onchange = bij; bij();
  }
  async function ruimte() {
    const { mensen, compleet } = await haal("/api/gezin/ruimte"), top = Math.max(1, ...mensen.map((x) => x.bytes));
    venster(`<h3>Ruimte en kosten</h3><ul class="file-list">${mensen.map((x) => `<li class="thuis-regel">${bol(x.id)}<span class="grow"><b>${esc(x.naam)}</b><progress max="${top}" value="${x.bytes}" aria-hidden="true"></progress><small>Foto's ${bytes(x.fotos)} · Mail ${bytes(x.mail)} · Bestanden ${bytes(x.bestanden)}</small></span><span class="thuis-geld"><b>${bytes(x.bytes)}</b>${!x.bedrag ? "" : `<small>${euro(Math.round(x.bedrag * 100))} per maand</small>`}</span></li>`).join("")}</ul>${compleet ? "" : '<p class="muted">Van een deel van de cloud is de prijs onbekend. Dat telt niet mee.</p>'}`);
  }
  function kindVenster(k) {
    const a = k.afspraken, nu = a?.niveau ?? "vrij", uit = { jong: { mail: "goed", van: "19:30" }, opgroeiend: { mail: "iedereen", van: "21:30" } };
    const form = venster(`<h3>Afspraken met ${esc(k.naam)}</h3><div class="seg">${Object.entries(NIVEAU).map(([id, [l]]) => `<label><input type="radio" name="niveau" value="${id}" ${id === nu ? "checked" : ""}>${l}</label>`).join("")}</div><p class="muted" data-uitleg></p>
      <div data-regels><label class="check"><input type="checkbox" name="goed" ${a?.mail === "goed" ? "checked" : ""}>Alleen mailen met wie ik goedkeur</label><label class="check"><input type="checkbox" name="vragen" ${!a || a.buiten === "vragen" ? "checked" : ""}>Eerst vragen voor delen buiten de cloud</label><label class="check"><input type="checkbox" name="stil" ${!a || a.stil ? "checked" : ""}>Geen meldingen in de avond en nacht</label>
      <div class="row taak-rij" data-tijden><label>Van<input type="time" name="van" value="${a?.stil?.van ?? "19:30"}"></label><label>Tot<input type="time" name="tot" value="${a?.stil?.tot ?? "07:00"}"></label></div>
      <label>Geboren in<input type="month" name="geboren" value="${a?.geboren ?? ""}"><small>Mag leeg. Met 12 en 16 jaar krijg je een seintje om de afspraken na te lopen.</small></label>${k.delen?.length ? `<details class="thuis-delenlijst"><summary>Onderdelen</summary>${k.delen.map((d) => `<label class="check"><input type="checkbox" data-deelmag="${esc(d.id)}" ${d.mag ? "checked" : ""}>${esc(d.naam)}</label>`).join("")}</details>` : ""}</div>
      <p class="muted">${esc(k.naam)} ziet deze afspraken ook. Jij ziet met wie je kind wil mailen, maar niet wat erin staat.</p>${a?.mail === "goed" ? '<div class="row-actions"><button type="button" class="ghost" data-adressen>Goedgekeurde adressen</button></div>' : ""}`, {
      vol: true, bewaar: async (f) => {
        const n = f.niveau.value, pad = `/api/gezin/leden/${k.id}/afspraken`;
        if (n === "vrij") { if (!a) return; if (!confirm(`${k.naam} loslaten? Alle afspraken vervallen en wachtende mail wordt bezorgd.`)) return false; await stuur(pad, "DELETE"); return; }
        await stuur(pad, "PUT", { niveau: n, mail: f.goed.checked ? "goed" : "iedereen", buiten: f.vragen.checked ? "vragen" : "mag", stil: f.stil.checked ? { van: f.van.value, tot: f.tot.value } : null, geboren: f.geboren.value || null, delen: Object.fromEntries([...form.querySelectorAll("[data-deelmag]")].map((el) => [el.dataset.deelmag, el.checked])) });
      },
    }), f = form.elements;
    const bij = () => { const n = f.niveau.value; $("[data-uitleg]", form).textContent = NIVEAU[n][1]; $("[data-regels]", form).hidden = n === "vrij"; $("[data-tijden]", form).hidden = !f.stil.checked; };
    // Een ander niveau vult de afspraken vooraf in; daarna kun je ze nog wijzigen.
    for (const r of form.querySelectorAll("[name=niveau]")) r.onchange = () => { const u = uit[f.niveau.value]; if (u) { f.goed.checked = u.mail === "goed"; f.vragen.checked = true; f.stil.checked = true; f.van.value = u.van; f.tot.value = "07:00"; } bij(); };
    f.stil.onchange = bij; bij(); const b = $("[data-adressen]", form); if (b) b.onclick = () => probeer(() => adresVenster(k)); zonderToetsenbord(dlg);
  }
  async function adresVenster(k, lijst) {
    const l = lijst ?? await haal(`/api/gezin/leden/${k.id}/adressen`), rijen = [...l.goed.map((v) => ({ ...v, mag: true })), ...l.nee].filter((v) => v.soort === "adres");
    venster(`<h3>Mailen met</h3><label>Adres toevoegen<input name="adres" type="email" required maxlength="320" autocomplete="off" placeholder="Bijvoorbeeld opa@voorbeeld.nl"></label><ul class="file-list">${rijen.slice(0, 50).map((v, i) => `<li class="thuis-regel"><span class="grow"><b>${esc(v.wat)}</b><small>${v.mag ? "Mag" : "Mag niet"}</small></span><button type="button" class="ghost" data-draai="${i}">${v.mag ? "Niet meer" : "Toch goed"}</button></li>`).join("") || '<li class="files-empty">Nog geen adressen. Het gezin mag altijd.</li>'}</ul>`, {
      vol: true, knop: "Toevoegen", bewaar: async (f) => { const n = await stuur(`/api/gezin/leden/${k.id}/adressen`, "POST", { adres: f.adres.value }); await adresVenster(k, n); return false; },
    });
    $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-draai]"); if (b) probeer(async () => { const v = rijen[b.dataset.draai]; await stuur(`/api/gezin/vragen/${v.id}`, "POST", { goed: !v.mag }); await adresVenster(k); }); };
  }

  // ───────── Vensters en tikken ─────────
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "thuisDlg"; document.body.append(dlg);
  dlg.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) dlg.close(); });
  /** Een venster met een formulier. Gaat bewaren mis, dan blijft het open met wat er mis is. */
  function venster(html, { knop = "Opslaan", bewaar: opslaan, weg, wegTekst = "Verwijderen", vol = false, daarna = teken } = {}) {
    dlg.className = `dlg${vol ? " vol" : ""}`;
    dlg.innerHTML = `<form>${html}<p class="error" role="alert"></p><div class="row">${weg ? `<button type="button" class="ghost danger" data-weg>${wegTekst}</button>` : ""}<span class="grow"></span>${opslaan ? `<button type="button" class="ghost" data-close>Annuleren</button><button class="primary">${knop}</button>` : '<button type="button" class="primary" data-close>Sluiten</button>'}</div></form>`;
    const form = $("form", dlg), doe = async (wat) => { const k = $("button.primary", form); k.disabled = true; try { const na = await wat(form.elements); if (na === false) return; dlg.close(); await daarna(); if (typeof na === "function") na(); } catch (err) { $(".error", form).textContent = err.message; } finally { k.disabled = false; } };
    form.onsubmit = (e) => { e.preventDefault(); if (opslaan) doe(opslaan); };
    if (weg) $("[data-weg]", form).onclick = () => doe(weg);
    if (!dlg.open) dlg.showModal();
    return form;
  }
  const lijstVenster = (kop, rijen) => { venster(`<h3>${kop}</h3><ul class="file-list">${rijen.map(([d, l, ic]) => rij(d, l, "", "", ic)).join("")}</ul>`); $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-doe], [data-gezin]"); if (!b) return; dlg.close(); if (b.dataset.gezin) { st.gezin = Number(b.dataset.gezin); st.g = null; st.wie = null; return teken(); } probeer(DOE[b.dataset.doe]); }; };
  const probeer = async (wat) => { try { await wat(); } catch (err) { zeg(err.message); } };
  const nieuweAfspraak = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); return agenda.nieuw({ title: "", start: d.getTime(), end: d.getTime() + 36e5 }, () => teken()); };
  const SCHERM = { week, boodschappen, eten, recepten, klusjes, zakgeld, prikbord, gegevens, leden };
  const DOE = {
    klaar: async () => { for (const [id, af] of Object.entries(wachtrij())) await geefDoor(id, af); const l = await stuur("/api/gezin/boodschappen/klaar", "POST"); beurt++; st.lijst = l; lade.zet(plank(), l); zet(lijstHtml()); }, menulijst: () => menulijst(), ophalen, receptnieuw: () => receptVenster(), alleklusjes, afspraak: nieuweAfspraak, briefje: () => briefVenster(), leden: () => ga("leden"), schermen: () => schermen(), kind: kindErbij, ruimte, maakgezin: () => { location.hash = "instellingen/groepen"; },
    receptlijst: () => menulijst(st.recept.id), receptwijzig: () => receptVenster(st.recept),
    receptdag: async () => { const w = await haal("/api/gezin/weekmenu"), r = st.recept; venster(`<h3>${esc(r.naam)}</h3><ul class="file-list">${w.dagen.map((d) => rij(`data-zet="${d.dag}"`, hoofdletter(dagTekst(d.dag)), d.naam ? `Nu: ${esc(d.naam)}` : "Nog niets gekozen")).join("")}</ul>`); $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-zet]"); if (b) probeer(async () => { await stuur(`/api/gezin/weekmenu/${b.dataset.zet}`, "PUT", { recept: r.id }); dlg.close(); zeg("Het staat op het menu."); }); }; },
    jarigen: () => venster(`<h3>Jarig binnenkort</h3><ul class="file-list">${st.g.jarig.slice(0, 12).map((j) => `<li class="thuis-regel"><span class="grow"><b>${esc(j.naam)}</b><small>${hoofdletter(dagTekst(j.dag))}</small></span>${j.wordt ? `<span>wordt ${j.wordt}</span>` : ""}</li>`).join("")}</ul>`),
  };
  balk.innerHTML = Object.entries(DELEN).map(([id, l]) => `<button type="button" data-deel="${id}">${l}</button>`).join("");
  balk.onclick = (e) => { const b = e.target.closest("[data-deel]"); if (b) ga(b.dataset.deel); };
  terug.onclick = () => ga(st.sub ? st.deel : ONDER[st.deel]);
  plusKnop.onclick = () => ({
    week: () => lijstVenster("Toevoegen", [['data-doe="afspraak"', "Afspraak", "agenda"], ['data-doe="briefje"', "Briefje op het prikbord", "vast"]]), recepten: () => lijstVenster("Recept toevoegen", [['data-doe="ophalen"', "Van een website", "wereld"], ['data-doe="receptnieuw"', "Zelf schrijven", "schrijf"]]),
    leden: kindErbij, klusjes: () => klusVenster(), prikbord: () => briefVenster(), gegevens: () => gegevenVenster(), zakgeld: () => (st.geld?.mensen.length === 1 ? bijVenster(st.geld.mensen[0], 1) : zeg("Tik op een naam om er iets bij te zetten.")),
  })[st.deel]?.();
  keuzeKnop.onclick = () => (st.deel === "boodschappen" ? st.lijst && gangenVenster() : st.g.gezinnen.length > 1 ? lijstVenster("Gezin", [['data-doe="leden"', "Wie hoort erbij", "personen"], ...st.g.gezinnen.map((g) => [`data-gezin="${g.id}"`, esc(g.naam), "huis"])]) : ga("leden"));
  vak.onsubmit = (e) => { if (e.target.id !== "boodschapErbij") return; e.preventDefault(); const veld = $("#boodschapTekst"), t = veld.value; probeer(async () => { veld.value = ""; try { await erbij(t); } catch (err) { $("#boodschapTekst").value = t; throw err; } }); };
  vak.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
    if (d.doe) return probeer(DOE[d.doe]);
    if (d.ga) return ga(d.ga);
    if (d.dag) { st.open = d.dag; return zet(week()); }
    if (d.wie !== undefined) { st.wie = Number(d.wie) || null; return zet(week()); }
    if (d.week) { st.van = verder(st.van, Number(d.week)); st.open = null; return teken(); }
    if (d.eten) { st.eten = verder(st.eten, Number(d.eten)); return teken(); }
    if (d.klusdag) { st.dag = verder(st.dag, Number(d.klusdag)); return teken(); }
    if (d.blad) { st.blad += Number(d.blad); return teken(); }
    if (d.afspraak) { const [id, op] = d.afspraak.split("@").map(Number); return probeer(() => agenda.open({ id, recurring: true, occurrence_start: op })); }
    if (d.eetdag) return probeer(() => eetVenster(d.eetdag));
    if (d.af) return vink(d.af);
    if (d.boodschap) return boodschapVenster(st.lijst.items.find((x) => x.id === d.boodschap));
    if (d.vaak) return probeer(() => erbij(d.vaak));
    if (d.klus) { const k = st.klus.klusjes[d.klus]; return probeer(async () => { const r = await stuur(`/api/gezin/klusjes/${k.id}/klaar`, "POST", { dag: st.dag, klaar: !k.klaar }); const na = r.klusjes.find((x) => x.id === k.id); if (na?.wacht) zeg("Goed gedaan! Een ouder kijkt het nog even na."); await teken(); }); }
    if (d.kluswijzig) return probeer(async () => { klusVenster((await haal("/api/gezin/klusjes/alle")).find((k) => k.id === d.kluswijzig)); });
    if (d.keur) { const w = st.klus.wacht[d.keur]; return probeer(async () => { await stuur(`/api/gezin/klusjes/${w.id}/keur`, "POST", { dag: w.dag, goed: !!d.goed }); await teken(); }); }
    if (d.lid) return kindVenster(st.mensen[d.lid]);
    if (d.vraag) return probeer(async () => { await stuur(`/api/gezin/vragen/${st.vragen[d.vraag].id}`, "POST", { goed: !!d.goed }); await teken(); });
    if (d.vraagom) return probeer(async () => { await stuur("/api/gezin/vragen", "POST", { deel: d.vraagom }); zeg("We hebben het je ouders gevraagd."); await teken(); });
    if (d.boek) return probeer(() => boekVenster(st.geld.mensen[d.boek]));
    if (d.brief) return briefVenster(st.prik.briefjes[d.brief]);
    if (d.gegeven) return gegevenVenster(st.geg[d.gegeven]);
  };
  vak.addEventListener("input", (e) => { if (e.target.id === "receptZoek") { st.zoek = e.target.value; st.blad = 0; teken(); } });

  return {
    ververs: teken,
    /** #thuis, #thuis/boodschappen, of #thuis/recepten/<id>; uit de zoekbalk met @<gezin> erachter als het niet je eerste gezin is. */
    async show(pad = "") {
      const [a, ding = ""] = pad.split("/"), [sub, gezin] = ding.split("@"); if (dlg.open) dlg.close();
      if (Number(gezin) && Number(gezin) !== st.gezin) { st.gezin = Number(gezin); st.g = null; st.wie = null; }
      if (a !== st.deel) { st.blad = 0; st.zoek = ""; vak.innerHTML = ""; }
      st.deel = DELEN[a] || ONDER[a] ? a : "week"; st.sub = sub;
      if (st.deel === "week") { st.van = dagVan(new Date()); st.open = null; } if (st.deel === "klusjes") st.dag = dagVan(new Date()); if (st.deel === "eten") st.eten = dagVan(new Date());
      await teken(); const g = a === "gegevens" && sub && st.geg?.find((x) => x.id === sub); if (g) gegevenVenster(g);
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createThuis };
