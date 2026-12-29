import { icoon } from "/shared/iconen.js";
import { chips, deelScherm, leeg } from "/shared/deelscherm.js";
import { plat } from "/shared/plat.js";
import { nieuw } from "./tekenen/nieuw.js";
import { contractScherm } from "./tekenen/contract.js";
import { dag, moment } from "./tekenen/dagen.js";
import { plekScherm } from "./tekenen/plek.js";
import { doorgeven, instellen, opties, persoon, waard, zelfTekenen } from "./tekenen/vensters.js";

export const onderdeel = { maak: createTekenen, stijl: true };
const ID = /^[0-9a-f-]{36}$/, LOOPT = ["concept", "open", "maken"];
const STAND = { concept: "Nog niet klaargezet", maken: "Iedereen tekende, de pdf wordt gemaakt", klaar: "Ondertekend", nee: "Gaat niet door", ingetrokken: "Ingetrokken" };
const TEGEL = { concept: "schrijf", open: "klok", maken: "klok", klaar: "vink", nee: "sluit", ingetrokken: "sluit" };

/**
 * Ondertekenen (src/tekenen): een pdf of contract klaarzetten, de link doorgeven en volgen wie er tekende.
 * Adressen: #deel/tekenen, /<id>, /<id>/plek, /<id>/tekst, en /contract, /contract/<klant> of /contract/verwerker (vanuit Compliance) voor een nieuw contract.
 */
export function createTekenen(kit) {
  const { root, api, esc, melding, delen, me } = kit, ds = deelScherm(kit, { id: "tekenen", titel: "Ondertekenen", delen: [], tandwiel: () => probeer(() => instellen(ctx)) }), { $, vak, ga } = ds;
  const zet = (url, method = "GET", body) => api(`/api/tekenen${url}`, { method, body }), st = { sub: "", soort: "loopt", q: "", r: null, zichtbaar: false, diep: null }; let beurt = 0;
  const probeer = async (f) => { try { return await f(); } catch (e) { melding(e.message); } };
  $(".ds-tandwiel").insertAdjacentHTML("beforebegin", `<button type="button" class="ghost icoonknop te-erbij" aria-label="Iets laten ondertekenen">${icoon("plus")}</button>`);
  /** Naar een ander scherm hiervan zonder dat Terug er weer langskomt. */
  const vervang = (sub) => { history.replaceState(history.state, "", `#deel/tekenen/${sub}`); void show(sub); };
  const ctx = { ds, api, zet, esc, melding, delen, me, vak, ga, vervang, probeer, st, teken: () => teken(), klaar: (r) => { st.r = r; tekenStuk(); } };
  $(".te-erbij").onclick = () => probeer(() => nieuw(ctx));
  const knop = (doe, ic, tekst, klas = "ghost") => `<button type="button" class="${klas}" data-doe="${doe}">${icoon(ic)}${tekst}</button>`;

  // ───────── De lijst ─────────
  const stand = (s) => (s.status === "open" ? (s.ikNog && s.getekend === s.aantal - 1 ? "Wacht op jou" : `${s.getekend} van ${s.aantal} tekende`) : STAND[s.status]);
  const regel = (s) => `<li><a class="file-row" href="#deel/tekenen/${s.id}"><span class="tegel">${icoon(TEGEL[s.status])}</span><span class="grow"><b>${esc(s.titel)}</b><small>${[esc(s.namen), `<span class="${s.ikNog ? "te-nu" : ""}">${stand(s)}</span>`].filter(Boolean).join(" · ")}</small></span></a></li>`;
  async function lijst() {
    const r = await zet(""), loopt = r.items.filter((s) => LOOPT.includes(s.status)), rest = r.items.filter((s) => !LOOPT.includes(s.status)); if (!loopt.length && rest.length && st.soort === "loopt" && !st.gekozen) st.soort = "klaar";
    if (!r.items.length) return `${leeg("schrijf", "Laat een pdf of een contract ondertekenen. De ander krijgt van jou een link en heeft geen account nodig.", `${knop("nieuw", "plus", "Iets laten ondertekenen", "primary")}<button type="button" class="link" data-geen-icoon data-doe="waard">Wat is zo'n handtekening waard?</button>`)}`;
    const q = plat(st.q.trim()), alle = (q ? r.items : st.soort === "klaar" ? rest : loopt).filter((s) => !q || plat(`${s.titel} ${s.namen} ${s.klant?.naam ?? ""}`).includes(q)), n = ds.past(66, 300, 30), b = ds.bladen(alle, n);
    return `${r.items.length > 8 || q ? `<input type="search" name="q" placeholder="Zoek op naam of titel" aria-label="Zoek op naam of titel" autocomplete="off" maxlength="200" value="${esc(st.q)}">` : ""}
      ${q ? "" : chips("soort", [["loopt", `Loopt (${loopt.length})`], ["klaar", `Klaar (${rest.length})`]], st.soort)}
      ${b.deze.length ? `<ul class="file-list">${b.deze.map(regel).join("")}</ul>${b.knoppen}` : leeg(q ? "zoek" : "schrijf", q ? "Niets gevonden." : st.soort === "klaar" ? "Er is nog niets ondertekend." : "Er loopt nu niets.")}`;
  }

  // ───────── Eén stuk ─────────
  const plekTekst = (m) => (m.veld ? `Tekent op bladzijde ${m.veld.blad + 1}` : "Alleen op de bewijspagina");
  function menssub(s, m) {
    if (s.status === "concept") return [m.ik ? "Jijzelf" : "", plekTekst(m)].filter(Boolean).join(" · ");
    if (m.status === "getekend") return `Tekende op ${moment(m.op)}`; if (m.status === "nee") return m.reden ? `Wil niet: ${esc(m.reden)}` : "Wil niet ondertekenen";
    if (m.ik) return s.status === "open" ? "Jij moet nog tekenen" : "Tekende niet"; if (s.status !== "open") return "Tekende niet";
    return !m.werkt ? "De link werkt niet meer" : m.geopend ? `Bekeken op ${dag(m.laatst)}, nog niet getekend` : "Nog niet geopend";
  }
  const mens = (s, m, i) => { const actie = s.status === "concept" || (!m.ik && (s.status === "open" || (s.status === "klaar" && m.werkt))), binnen = `<span class="tegel">${icoon(m.status === "getekend" ? "vink" : m.status === "nee" ? "sluit" : "persoon")}</span><span class="grow"><b>${esc(m.naam) || "Vul een naam in"}</b><small>${menssub(s, m)}</small></span>${actie ? icoon(s.status === "concept" ? "rechts" : "link") : ""}`; return `<li>${actie ? `<button type="button" class="file-row" data-mens="${i}">${binnen}</button>` : `<div class="file-row">${binnen}</div>`}</li>`; };
  const let_ = (tekst, meer = "") => `<p class="te-let">${icoon("let-op")}<span>${tekst}${meer}</span></p>`;
  const WAT = { klaargezet: "Klaargezet", geopend: "Geopend door", getekend: "Ondertekend door", nee: "Niet ondertekend door", verlengd: "Meer tijd gegeven", link: "Nieuwe link voor", klaar: "Getekende pdf gemaakt", ingetrokken: "Ingetrokken" };
  function stukHtml(s) {
    const mensen = `<ul class="file-list te-mensen">${s.mensen.map((m, i) => mens(s, m, i)).join("")}</ul>`, log = s.log.length ? `<details class="fold" data-nofold><summary>Wat er gebeurde</summary><dl class="te-log">${s.log.map((r) => `<dt>${moment(r.op)}</dt><dd>${WAT[r.wat]} ${esc(r.wie)}</dd>`).join("")}</dl></details>` : "";
    const kop = `<h2>${esc(s.titel)}</h2>${s.klant ? `<p class="muted"><a href="#werk/klant/${s.klant.id}/contracten">${esc(s.klant.naam)}</a></p>` : ""}`;
    const kijk = s.bestand ? knop("bekijk", "oog", s.status === "klaar" ? "Zonder handtekeningen" : "Pdf bekijken") : "";
    if (s.status === "concept") {
      const n = s.mensen.filter((m) => m.naam).length;
      return `<article class="te-stuk">${kop}${!s.bestand ? let_("De pdf is er niet meer. Begin opnieuw met een andere.") : s.veranderd ? let_("De pdf is gewijzigd sinds je hem koos.", ` <button type="button" class="link" data-doe="ververs">Verder met de nieuwe</button>`) : ""}${s.had ? let_("In deze pdf zit al een digitale handtekening. Die klopt niet meer zodra er een handtekening bij komt.") : ""}
        <h3>Wie ondertekent?</h3>${mensen}<div class="te-knoppen">${s.mensen.length < 8 ? knop("mens", "plus", "Iemand erbij") : ""}${s.bestand && !s.tekst ? knop("plek", "plek", "Plek aanwijzen") : ""}</div>
        <button type="button" class="ghost te-opties" data-doe="opties">${icoon("instellingen")}<span class="grow">${[s.dagenKeus ? (s.dagenKeus === 1 ? "Link werkt 1 dag" : `Link werkt ${s.dagenKeus} dagen`) : `Link werkt ${s.dagen} dagen`, s.code ? "met een code" : "zonder code", s.bericht ? "met een bericht" : ""].filter(Boolean).join(", ")}</span></button>
        <div class="te-knoppen">${kijk}${s.tekst ? knop("tekst", "schrijf", "Contract wijzigen") : ""}</div>
        ${s.linksAan ? `<div class="te-knoppen">${s.bestand && !s.veranderd ? `<button type="button" class="primary" data-doe="klaar" ${n ? "" : "disabled"}>${icoon("vink")}Zet klaar</button>` : ""}<button type="button" class="link" data-geen-icoon data-doe="waard">Wat is dit waard?</button></div><p class="muted te-klein">Daarna ligt de pdf vast en geef je zelf de link door. Wij mailen niets.</p>`
        : let_(s.linksRegel ? "Een regel van je cloud of je groep staat links naar buiten niet toe." : me().owner ? "Links naar buiten staan in je cloud nog uit. Zonder link kan een ander niet ondertekenen." : "Links naar buiten staan in deze cloud uit. De eigenaar van de cloud kan het aanzetten.", !s.linksRegel && me().owner ? ` <button type="button" class="link" data-doe="aanzetten">Links aanzetten</button>` : "")}
        <div class="te-knoppen">${knop("weg", "prullenbak", "Weghalen")}</div></article>`;
    }
    if (s.status === "open") return `<article class="te-stuk">${kop}<p class="te-stand">${icoon("klok")}<span>${s.getekend} van ${s.aantal} tekende${s.tot ? `<small>De links werken tot en met ${dag(s.tot)}</small>` : ""}</span></p>
      ${s.linksAan ? "" : let_("Links naar buiten staan nu uit. De ander kan dit niet openen.")}${s.ikNog ? `<div class="te-knoppen">${knop("zelf", "schrijf", "Zelf ondertekenen", "primary")}</div>` : ""}<h3>Tik op iemand voor de link</h3>${mensen}<div class="te-knoppen">${kijk}${knop("langer", "klok", "Meer tijd geven")}${knop("intrekken", "sluit", "Stuk intrekken")}</div>${log}</article>`;
    if (s.status === "maken") return `<article class="te-stuk">${kop}<p class="te-stand">${icoon("klok")}<span>Iedereen heeft ondertekend<small>${s.fout ? esc(s.fout) : "De getekende pdf wordt nu gemaakt. Hij staat hier zo."}</small></span></p>${mensen}${log}</article>`;
    if (s.status === "klaar") return `<article class="te-stuk">${kop}<p class="te-stand goed">${icoon("vink")}<span>Iedereen heeft ondertekend<small>${dag(s.klaarOp)}</small></span></p><div class="te-knoppen">${s.getekendBestand ? knop("getekend", "oog", "Getekende pdf openen", "primary") : ""}${s.papieren && s.getekendBestand ? (s.inPapieren ? `<a class="btn ghost" href="#deel/papieren/${s.inPapieren}">${icoon("archief")}Bij Papieren</a>` : knop("papieren", "archief", "Naar Papieren")) : ""}</div>
      ${s.getekendBestand ? "" : let_("De getekende pdf staat niet meer in Bestanden.")}${mensen}${log}<details class="fold" data-nofold><summary>Meer</summary><div class="te-knoppen">${kijk}${knop("kopie", "kopieer", "Opnieuw gebruiken")}${knop("weg", "prullenbak", "Weghalen")}</div><button type="button" class="link" data-geen-icoon data-doe="waard">Wat is dit waard?</button></details></article>`;
    return `<article class="te-stuk">${kop}<p class="te-stand">${icoon("sluit")}<span>${s.status === "nee" ? "Dit gaat niet door<small>Iemand wilde niet ondertekenen. De links werken niet meer om te tekenen.</small>" : "Je hebt dit ingetrokken<small>De links werken niet meer.</small>"}</span></p>${mensen}<div class="te-knoppen">${s.bestand || s.tekst ? knop("kopie", "herhaal", "Aanpassen en opnieuw", "primary") : ""}${kijk}${knop("weg", "prullenbak", "Weghalen")}</div>${log}</article>`;
  }
  function tekenStuk() { if (!ID.test(st.sub)) return; ds.kop("", "Ondertekenen", true); vak.innerHTML = stukHtml(st.r); }

  // ───────── Tekenen van het scherm ─────────
  async function teken() {
    const mij = ++beurt, [id, wat] = st.sub.split("/"); st.diep?.dicht?.(); st.diep = null; let html = "";
    try {
      if (id === "contract") { const d = await contractScherm(ctx, wat === "verwerker" ? { begin: wat } : { klant: wat }); if (mij !== beurt) return d.dicht?.(); st.diep = d; ds.kop("", "Nieuw contract", true); kopknoppen(true); vak.replaceChildren(d.el); return; }
      if (ID.test(id)) {
        const r = await zet(`/${id}`); if (mij !== beurt) return; st.r = r;
        if (wat && r.status === "concept" && r.bestand) { const d = await (wat === "plek" ? plekScherm : contractScherm)(ctx, { stuk: r }); if (mij !== beurt) return d.dicht?.(); st.diep = d; ds.kop("", wat === "plek" ? "Plek aanwijzen" : "Contract wijzigen", true); kopknoppen(true); vak.replaceChildren(d.el); d.klaar?.(); return; }
        kopknoppen(true); return tekenStuk();
      }
      html = await lijst();
    } catch (e) { html = leeg("fout", esc(e.message)); }
    if (mij !== beurt) return; ds.kop("", "Ondertekenen", !!id); kopknoppen(!!id);
    const veld = document.activeElement?.name === "q" && root.contains(document.activeElement) ? document.activeElement.selectionStart : null; vak.innerHTML = html; if (veld !== null && $("[name=q]")) { $("[name=q]").focus(); $("[name=q]").setSelectionRange(veld, veld); }
  }
  const kopknoppen = (diep) => { $(".te-erbij").hidden = diep; };

  const naar = (sub) => async () => { const r = await zet(`/${st.r.id}/${sub}`, "POST", {}); st.r = r; tekenStuk(); return r; };
  const doe = {
    nieuw: () => nieuw(ctx), waard: () => waard(ctx), opties: () => opties(ctx, st.r), mens: () => persoon(ctx, st.r), plek: () => ga(`${st.r.id}/plek`), tekst: () => ga(`${st.r.id}/tekst`), ververs: naar("ververs"), zelf: () => zelfTekenen(ctx, st.r),
    bekijk: () => delen.bestanden.view(st.r.bestand), getekend: () => delen.bestanden.view(st.r.getekendBestand),
    aanzetten: () => ds.venster(`<h3>Links aanzetten</h3><p>Dit staat nog uit, zodat er nooit per ongeluk iets openbaar wordt. Zet het één keer aan met je wachtwoord.</p><label>Je wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label>`, (f) => api("/api/security/file-links", { method: "POST", body: { open: true, password: f.password.value, code: f.code.value } }), { knop: "Aanzetten", daarna: teken }),
    klaar: async () => { const leegte = st.r.mensen.findIndex((m) => !m.naam); if (leegte >= 0) return persoon(ctx, st.r, leegte); const r = await naar("klaar")(), l = r.mensen.filter((m) => !m.ik); melding("Klaar om te ondertekenen. Geef de link nu zelf door."); if (l.length === 1) doorgeven(ctx, r, l[0]); },
    langer: () => ds.venster(`<h3>Meer tijd geven</h3><label>De links werken vanaf vandaag nog<select name="dagen">${[7, 14, 30, 60, 90].filter((n) => n <= st.r.hooguit).concat([7, 14, 30, 60, 90].includes(st.r.hooguit) ? [] : [st.r.hooguit]).map((n) => `<option value="${n}" ${n === 30 ? "selected" : ""}>${n === 1 ? "1 dag" : `${n} dagen`}</option>`).join("")}</select></label><p class="muted">Het blijven dezelfde links. Korter maken we ze nooit.</p>`, async (f) => { ctx.klaar(await zet(`/${st.r.id}/langer`, "POST", { dagen: Number(f.dagen.value) })); }),
    intrekken: async () => { if (!confirm("Niemand kan dit dan nog ondertekenen en de links werken niet meer. Doorgaan?")) return; await naar("intrekken")(); melding("Ingetrokken. De pdf ligt niet meer vast."); },
    kopie: async () => { const r = await zet(`/${st.r.id}/kopie`, "POST", {}); ga(r.id); }, papieren: async () => { await (await delen.uitbreidingen.laad("papieren")).zetErin({ bestand: st.r.getekendBestand.id }); },
    weg: async () => { if (!confirm(st.r.status === "klaar" ? "Dit verdwijnt uit Ondertekenen. De pdf's blijven in Bestanden staan, maar liggen niet meer vast. Doorgaan?" : "Dit verdwijnt uit Ondertekenen. De pdf blijft in Bestanden staan. Doorgaan?")) return; await zet(`/${st.r.id}`, "DELETE"); melding("Weggehaald."); vervang(""); },
  };
  vak.addEventListener("click", (e) => {
    const b = e.target.closest("[data-doe],[data-soort],[data-blad],[data-mens]"); if (!b || st.diep) return;
    if (b.dataset.soort) { st.soort = b.dataset.soort; st.gekozen = true; ds.blad = 0; return void teken(); } if (b.dataset.blad) { ds.blad += Number(b.dataset.blad); return void teken(); }
    if (b.dataset.mens) return st.r.status === "concept" ? persoon(ctx, st.r, Number(b.dataset.mens)) : doorgeven(ctx, st.r, st.r.mensen[b.dataset.mens]);
    b.disabled = true; void probeer(() => doe[b.dataset.doe]()).finally(() => { b.disabled = false; });
  });
  let wacht; vak.addEventListener("input", (e) => { if (e.target.name === "q" && !st.diep) { clearTimeout(wacht); wacht = setTimeout(() => { st.q = e.target.value; ds.blad = 0; teken(); }, 200); } });
  async function show(sub = "") { const anders = sub !== st.sub; st.sub = sub; st.zichtbaar = true; if (ds.dlg.open) ds.dlg.close(); await teken(); if (anders) document.querySelector("#tab-deel").scrollTop = 0; }
  return {
    show, leave: () => { st.zichtbaar = false; st.sub = ""; beurt++; st.diep?.dicht?.(); st.diep = null; }, ververs: () => (st.diep ? undefined : teken()), // wie iets invult of aanwijst, houdt zijn scherm
    /** Vanuit Bestanden: deze pdf laten ondertekenen. */
    met: async (bestand, klant) => { const r = await zet("", "POST", { bestand, ...(klant ? { klant } : {}) }); location.hash = `deel/tekenen/${r.id}`; },
    /** In het dossier van een klant (web/features/werk.js): wat er voor deze klant loopt en klaar is. */
    vanKlant: async (klant) => { const r = await zet(`?klant=${klant}`); return { items: r.items, html: r.items.length ? `<ul class="file-list">${r.items.slice(0, 8).map(regel).join("")}</ul>${r.items.length > 8 ? '<p class="muted"><a href="#deel/tekenen">Alles bij Ondertekenen</a></p>' : ""}` : "" }; },
    nieuw: (klant) => nieuw(ctx, klant),
  };
}
