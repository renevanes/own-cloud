import { icoon } from "/shared/iconen.js";
import { keus, leeg, vink } from "/shared/deelscherm.js";
import { leesTekst } from "/shared/leestekst.js";
import { euro } from "/shared/werkgetallen.js";
import { dag, GEBEURD, leden, MIST, moment } from "./woorden.js";

/** Wat er in de lijst staat: het adres, wat de server ervan maakt, en de naam op het knopje. */
export const ZEEF = [["", "nu", "Alle leden"], ["nieuw-dit-jaar", "nieuw", "Nieuw"], ["gaat-weg", "weg", "Gaat weg"], ["nakijken", "nakijken", "Nakijken"], ["jubileum", "jubileum", "Jubileum"], ["oud", "oud", "Oud-leden"]];
const LEEG = { nu: "Er zijn geen leden.", nieuw: "Dit jaar kwam er nog niemand bij.", weg: "Niemand heeft opgezegd.", nakijken: "Alles is ingevuld en klopt.", jubileum: "Dit jaar is er geen jubileum.", oud: "Er zijn geen oud-leden." };

/** De ledenlijst, één lid, wijzigen, opzeggen en een lijst inlezen. */
export function maakLeden(ctx) {
  const { st, esc, lees, zet, ds, mag, knop, teken, ga, melding, vervang, delen, vak, weg, probeer } = ctx; let l = null, q = "", zeef = ""; let klok;
  const soort = (id) => st.v.soorten.find((s) => s.id === id)?.naam ?? "";

  // ───────── De lijst ─────────
  const welke = () => ZEEF.find(([adres]) => adres === (st.sub.split("/")[1] ?? "")) ?? ZEEF[0];
  function haal(n) { const [w, x] = zeef.split(":", 2); return lees("/leden", { toon: welke()[1], aantal: n, vanaf: ds.blad * n, ...(q ? { q } : {}), ...(w === "s" ? { soort: x } : w === "t" ? { team: zeef.slice(2) } : {}) }); }
  function rij(m) {
    const toon = welke()[1], sub = toon === "nakijken" ? m.mist.map((x) => MIST[x]).join(", ") : toon === "jubileum" ? `${m.jubileum} jaar lid` : m.tot ? `Tot en met ${dag(m.tot)}` : [m.soort, ...m.teams, m.teams.length ? "" : m.plaats].filter(Boolean).join(" · ");
    return `<li><a class="file-row" href="#deel/vereniging/leden/${m.id}"><span class="grow"><b>${esc(m.naam)}</b><small>${esc(sub)}</small></span>${m.mist.length && toon !== "nakijken" ? `<span class="vg-mist" role="img" aria-label="Er mist iets">${icoon("let-op")}</span>` : ""}</a></li>`;
  }
  const lijst = (r, n) => { const max = Math.max(1, Math.ceil(r.totaal / n)); return r.items.length ? `<ul class="file-list vg-leden">${r.items.map(rij).join("")}</ul>${max < 2 ? "" : `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${ds.blad ? "" : "disabled"}>Vorige</button><span class="muted">${ds.blad + 1} van ${max}</span><button type="button" class="ghost" data-blad="1" ${ds.blad < max - 1 ? "" : "disabled"}>Volgende</button></div>`}` : leeg(q ? "zoek" : "goed", q ? "Niemand gevonden." : LEEG[welke()[1]]); };
  const past = () => ds.past(66, 400);
  async function metBlad() { const n = past(); let r = await haal(n); if (!r.items.length && ds.blad) { ds.blad = Math.max(0, Math.ceil(r.totaal / n) - 1); r = await haal(n); } return lijst(r, n); }
  async function alles() {
    const v = st.v, keuzes = [["", "Iedereen"], ...v.soorten.map((s) => [`s:${s.id}`, esc(s.naam)]), ...v.teams.map((t) => [`t:${esc(t.naam)}`, esc(t.naam)])], tel = { nieuw: v.tel.nieuw, weg: v.tel.weg, nakijken: v.tel.nakijken, jubileum: v.tel.jubileum };
    if (!keuzes.some(([k]) => k === esc(zeef))) zeef = "";
    return `<div class="vg-zeef"><input type="search" name="q" value="${esc(q)}" placeholder="Zoek op naam, plaats of nummer" aria-label="Zoeken in leden" autocomplete="off">${keuzes.length > 2 ? `<select name="zeef" aria-label="Soort of team">${keuzes.map(([w, naam]) => `<option value="${w}" ${w === esc(zeef) ? "selected" : ""}>${naam}</option>`).join("")}</select>` : ""}</div>
      <nav class="ds-chips vg-chips" data-geen-icoon aria-label="Welke leden">${ZEEF.filter(([, t]) => t !== "nakijken" || mag("leden")).map(([adres, t, naam]) => `<a href="#deel/vereniging/leden${adres ? `/${adres}` : ""}" ${t === welke()[1] ? 'aria-current="page"' : ""}>${naam}${tel[t] ? ` (${tel[t]})` : ""}</a>`).join("")}</nav>
      <div class="vg-rest">${await metBlad()}</div>${mag("leden") ? `<p class="vg-links">${welke()[1] === "nakijken" ? `<button type="button" class="link" data-doe="leeftijden">Soort aanpassen aan de leeftijd</button>` : ""}<button type="button" class="link" data-doe="inlezen">Lijst inlezen</button><button type="button" class="link" data-doe="ophalen">Lijst ophalen</button></p>` : ""}`;
  }

  // ───────── Eén lid ─────────
  const STAND = (m) => ({ lid: `Lid sinds ${dag(m.sinds)}`, straks: `Wordt lid op ${dag(m.sinds)}`, weg: `Heeft opgezegd, lid tot en met ${dag(m.tot)}`, oud: `Was lid tot en met ${dag(m.tot ?? m.sinds)}`, gewist: "De gegevens van dit oud-lid zijn gewist" }[m.stand]);
  const links = (s) => (s ? `<a href="tel:${esc(s.replace(/[^\d+]/g, ""))}">${esc(s)}</a>` : ""), aan = (s) => (s ? `<button type="button" class="link" data-doe="schrijf" data-aan="${esc(s)}">${esc(s)}</button>` : "");
  function toon(m) {
    const feit = (naam, w) => (w ? `<dt>${naam}</dt><dd>${w}</dd>` : ""), velden = st.v.gegevens.velden.filter((v) => m.velden[v.id]);
    if (m.stand === "gewist") return leeg("slot", `Lidnummer ${m.nummer}. ${STAND(m)}.`);
    return `<article class="vg-lid"><div class="vg-hoofd"><h2>${esc(m.naam)}</h2><p class="vg-stand" data-stand="${m.stand}">${icoon({ lid: "goed", straks: "klok", weg: "deur", oud: "archief" }[m.stand])}<span>${STAND(m)}${m.jubileum ? `<small>${m.jubileum} jaar lid dit jaar</small>` : ""}${m.reden ? `<small>${esc(m.reden)}</small>` : ""}</span></p>
      ${m.mist.length ? `<p class="vg-let">${icoon("let-op")}<span>${m.mist.map((x) => MIST[x]).join("<br>")}</span></p>` : ""}</div>
      <dl class="vg-feiten">${feit("Soort", esc(soort(m.soort)))}${feit("Teams", esc(m.teams.join(", ")))}${feit("Lidnummer", m.nummer)}${feit("Mail", aan(m.mail))}${feit("Telefoon", links(m.telefoon))}${feit("Adres", [m.straat, [m.postcode, m.plaats].filter(Boolean).join(" "), m.land].filter(Boolean).map(esc).join("<br>"))}${feit("Geboren", m.geboren && `${dag(m.geboren)} (${m.leeftijd} jaar)`)}
      ${feit("Ouder of verzorger", [esc(m.ouder), aan(m.oudermail), links(m.oudertelefoon)].filter(Boolean).join("<br>"))}${m.iban === undefined ? "" : feit("Betaalt", m.wijze === "incasso" ? `Met een incasso${m.iban ? ` van ${esc(m.iban.replace(/(.{4})(?=.)/g, "$1 "))}` : ""}` : "Zelf overmaken")}${velden.map((v) => feit(esc(v.naam), esc(m.velden[v.id]))).join("")}${feit("Notitie", esc(m.notitie).replace(/\n/g, "<br>"))}</dl>
      ${mag("leden") ? `<div class="vg-knoppen">${m.stand === "oud" || m.stand === "weg" ? knop("blijft", "terugdraai", m.stand === "oud" ? "Weer lid maken" : "Blijft toch lid") : knop("opzeggen", "deur", "Opzeggen")}${knop("wijzig", "schrijf", "Wijzigen", "primary")}</div>` : ""}
      ${m.posten?.length ? `<details class="fold" data-nofold ${m.posten.some((p) => p.laat) ? "open" : ""}><summary data-teken="munt">Contributie</summary><ul class="file-list vg-posten">${m.posten.map((p) => `<li><button type="button" class="file-row" data-doe="post" data-id="${p.id}"><span class="grow"><b>${esc(p.ronde)}</b><small>${p.open <= 0 ? "Betaald" : p.laat ? `Te laat sinds ${dag(p.verval)}` : `Voor ${dag(p.verval)}`}</small></span><span class="vg-geldnr" ${p.laat ? "data-laat" : ""}>${euro(p.open > 0 ? p.open : p.betaald)}</span></button></li>`).join("")}</ul></details>` : ""}
      ${m.logboek.length ? `<details class="fold" data-nofold><summary data-teken="verloop">Wat er gebeurde</summary><ul class="vg-lijst">${m.logboek.map((r) => `<li><b>${esc(GEBEURD[r.wat]?.(r.gegevens) ?? r.wat)}</b><small>${moment(r.tijd)}${r.wie ? `, door ${esc(r.wie)}` : ""}</small></li>`).join("")}</ul></details>` : ""}</article>`;
  }

  // ───────── Invullen ─────────
  const NIEUW = { id: null, nummer: "", voor: "", tussen: "", achter: "", geboren: null, mail: "", telefoon: "", ouder: "", oudermail: "", oudertelefoon: "", straat: "", postcode: "", plaats: "", land: "", soort: null, teams: [], iban: "", tenaam: "", wijze: "zelf", mandaat: "", mandaat_op: null, nieuws: true, notitie: "", velden: {} };
  function formulier(m) {
    const w = (naam, label, waarde, extra = "") => `<label>${label}<input name="${naam}" value="${esc(waarde ?? "")}" autocomplete="off" ${extra}></label>`, blok = (titel, teken_, in_, open = false) => `<details class="fold" data-nofold ${open ? "open" : ""}><summary data-teken="${teken_}">${titel}</summary><div class="vg-blok">${in_}</div></details>`, kind = m.leeftijd !== undefined && m.leeftijd !== null && m.leeftijd < 18;
    return `<form class="vg-form" id="vgLid" data-houd>
      <div class="vg-naamrij">${w("voor", "Voornaam", m.voor, 'maxlength="100"')}${w("tussen", "Tussen", m.tussen, 'maxlength="30" placeholder="Bijv. van"')}${w("achter", "Achternaam", m.achter, 'maxlength="100"')}</div>
      <div class="vg-twee">${w("geboren", "Geboortedatum", m.geboren, 'type="date"')}${keus("soort_id", "Soort lid", [...(m.id && !m.soort ? [["", "Kies een soort"]] : m.id ? [] : [["", "Volgt uit de leeftijd"]]), ...st.v.soorten.map((s) => [s.id, esc(s.naam)])], m.soort ?? "")}</div>
      <div class="vg-twee">${w("mail", "Mailadres", m.mail, 'type="email" maxlength="200"')}${w("telefoon", "Telefoon", m.telefoon, 'type="tel" maxlength="40"')}</div>
      ${blok("Adres", "huis", `${w("straat", "Straat en huisnummer", m.straat, 'maxlength="200"')}<div class="vg-twee">${w("postcode", "Postcode", m.postcode, 'maxlength="12"')}${w("plaats", "Plaats", m.plaats, 'maxlength="100"')}</div>${w("land", "Land", m.land, 'maxlength="60" placeholder="Alleen buiten Nederland"')}`, !m.id)}
      ${blok("Ouder of verzorger", "personen", `${w("ouder", "Naam", m.ouder, 'maxlength="100"')}<div class="vg-twee">${w("oudermail", "Mailadres", m.oudermail, 'type="email" maxlength="200"')}${w("oudertelefoon", "Telefoon", m.oudertelefoon, 'type="tel" maxlength="40"')}</div><p class="muted">Is een lid jonger dan 16, dan gaat een bericht naar de ouder.</p>`, kind && !m.ouder && !!m.id)}
      ${blok("Betalen", "munt", `${keus("wijze", "Hoe betaalt dit lid?", [["zelf", "Zelf overmaken"], ["incasso", "Met een incasso"]], m.wijze)}<div class="vg-twee">${w("iban", "IBAN", m.iban, 'maxlength="50"')}${w("tenaam", "Op naam van", m.tenaam, 'maxlength="70" placeholder="Alleen als dat anders is"')}</div><div class="vg-twee" data-incasso ${m.wijze === "incasso" ? "" : "hidden"}>${w("mandaat_op", "Getekend op", m.mandaat_op, 'type="date"')}${w("mandaat", "Kenmerk van de machtiging", m.mandaat, 'maxlength="35" placeholder="Maakt je cloud"')}</div>`)}
      ${blok("Lidmaatschap en notitie", "kaartje", `<div class="vg-twee">${w("sinds", "Lid sinds", m.sinds ?? st.v.vandaag, 'type="date" required')}${w("nummer", "Lidnummer", m.nummer, `inputmode="numeric" maxlength="9" placeholder="${m.id ? "" : "Kiest je cloud"}"`)}</div>
        ${w("teams", "Teams, met een komma ertussen", m.teams.join(", "), 'maxlength="400" list="vgTeams" placeholder="Bijvoorbeeld Heren 1, Jeugdcommissie"')}<datalist id="vgTeams">${st.v.teams.map((t) => `<option value="${esc(t.naam)}">`).join("")}</datalist>${st.v.gegevens.velden.map((v) => w("veld-" + v.id, esc(v.naam), m.velden[v.id], 'maxlength="300"')).join("")}
        ${vink("nieuws", "Krijgt nieuws van de vereniging", m.nieuws)}<label>Notitie voor de ledenadministratie<textarea name="notitie" rows="2" maxlength="4000">${esc(m.notitie)}</textarea></label>`)}
      <p class="error" role="alert"></p><div class="vg-knoppen vg-vast">${m.id ? knop("lidWeg", "prullenbak", "<span>Weggooien</span>", "ghost danger", 'aria-label="Weggooien"') : ""}<span class="grow"></span>${knop("terug", "sluit", "Annuleren")}<button class="primary">${icoon("vink")}${m.id ? "Opslaan" : "Toevoegen"}</button></div></form>`;
  }
  async function bewaar(form) {
    const f = form.elements, b = form.querySelector("button.primary"), tekst = Object.fromEntries(["voor", "tussen", "achter", "mail", "telefoon", "ouder", "oudermail", "oudertelefoon", "straat", "postcode", "plaats", "land", "iban", "tenaam", "wijze", "mandaat", "sinds", "notitie"].map((k) => [k, f[k].value]));
    const w = { ...tekst, geboren: f.geboren.value || null, mandaat_op: f.mandaat_op.value || null, nieuws: f.nieuws.checked, teams: f.teams.value.split(",").map((t) => t.trim()).filter(Boolean), velden: Object.fromEntries(st.v.gegevens.velden.map((v) => [v.id, f["veld-" + v.id].value])), ...(f.soort_id.value ? { soort_id: Number(f.soort_id.value) } : {}), ...(/^\d+$/.test(f.nummer.value) && Number(f.nummer.value) ? { nummer: Number(f.nummer.value) } : {}) };
    if (!l.id) { delete w.mandaat_op; if (f.mandaat_op.value) w.mandaat_op = f.mandaat_op.value; } b.disabled = true;
    try { const r = await zet(l.id ? `/leden/${l.id}` : "/leden", l.id ? "PATCH" : "POST", { ...w, ...(l.id ? {} : { v: st.v.id }) }); melding(l.id ? "Opgeslagen." : `${r.naam} is toegevoegd met lidnummer ${r.nummer}.`); form.removeAttribute("data-houd"); await vervang(`leden/${r.id}`); }
    catch (e) { b.disabled = false; form.querySelector(".error").textContent = e.message; }
  }

  // ───────── Een lijst inlezen ─────────
  function inlezen() {
    ds.venster(`<h3>Ledenlijst inlezen</h3><p>Bewaar de lijst in je oude programma of in Excel als csv, met een kop boven elke kolom. We herkennen namen, adressen, soorten, teams en rekeningen vanzelf.</p><label>Bestand<input type="file" name="lijst" required accept=".csv,.txt,text/csv"></label><p class="muted">Je ziet eerst wat we gevonden hebben. Er verandert nog niets.</p>`,
      async (f) => { const b = f.lijst.files[0]; if (/\.xlsx?$/i.test(b.name)) throw new Error("Dit is een Excel-bestand. Bewaar het in Excel eerst als csv."); if (b.size > 6e6) throw new Error("Dit bestand is te groot."); const tekst = await leesTekst(b); bekijk(tekst, await zet("/inlezen", "POST", { v: st.v.id, tekst })); return false; }, { knop: "Bekijken" });
  }
  function bekijk(tekst, r) {
    const zin = [r.bekend ? (r.bekend === 1 ? "Eén lid staat er al in. Dat werken we bij." : `${r.bekend} leden staan er al in. Die werken we bij.`) : "", r.nietErin ? (r.nietErin === 1 ? "Eén lid uit je cloud staat niet in deze lijst en blijft zoals het is." : `${r.nietErin} leden uit je cloud staan niet in deze lijst en blijven zoals ze zijn.`) : "", r.leeg ? (r.leeg === 1 ? "Eén regel heeft geen naam en slaan we over." : `${r.leeg} regels hebben geen naam en slaan we over.`) : "", r.mis ? (r.mis === 1 ? "Eén datum konden we niet lezen." : `${r.mis} datums konden we niet lezen.`) : ""].filter(Boolean).join(" ");
    ds.venster(`<h3>${r.nieuw ? `${leden(r.nieuw)} erbij` : "Geen nieuwe leden"}</h3><ul class="file-list">${r.voorbeeld.map((m) => `<li class="file-row"><span class="grow"><b>${esc(m.naam)}</b><small>${esc(m.sub)}</small></span></li>`).join("")}</ul>${zin ? `<p>${zin}</p>` : ""}${r.soorten.length ? `<p>${`Deze soorten komen erbij: ${esc(r.soorten.join(", "))}. Kies daarna bij de instellingen wat ze kosten.`}</p>` : ""}${r.over.length ? `<p class="muted">${`Deze kolommen nemen we niet mee: ${esc(r.over.slice(0, 8).join(", "))}`}</p>` : ""}`,
      async () => { const u = await zet("/inlezen", "POST", { v: st.v.id, tekst, bewaar: true }); melding(`${u.nieuw} toegevoegd, ${u.bekend} bijgewerkt.`); }, { knop: r.nieuw ? "Toevoegen" : "Bijwerken", daarna: () => { ga("leden"); return teken(); } });
  }

  const doe = {
    inlezen, terug: () => { vak.querySelector("#vgLid")?.removeAttribute("data-houd"); return l?.id ? vervang(`leden/${l.id}`) : vervang("leden"); }, wijzig: () => vervang(["leden", l.id, "wijzig"].join("/")), schrijf: ({ aan: a }) => delen.mail.open({ to: [a] }),
    ophalen: () => { const v = st.v.id; ds.venster(`<h3>Ledenlijst ophalen</h3><p>Je krijgt een bestand voor Excel met alle gegevens van de leden. Bewaar het op een veilige plek en gooi het weg als je klaar bent. In het logboek van het bestuur staat dat jij het ophaalde.</p>${vink("oud", "Ook de oud-leden", false)}`, (f) => { const a = document.createElement("a"); a.href = `/api/vereniging/leden.csv?v=${v}${f.oud.checked ? "&oud=1" : ""}`; a.download = ""; a.click(); }, { knop: "Ophalen" }); },
    leeftijden: async () => { const { aantal } = await zet("/leeftijden", "POST", { v: st.v.id }); melding(aantal ? (aantal === 1 ? "Eén lid heeft nu een andere soort." : `${aantal} leden hebben nu een andere soort.`) : "Er is niemand met een soort die niet bij de leeftijd past."); await teken(); },
    opzeggen: () => {
      const form = ds.venster(`<h3>${`${esc(l.naam)} zegt op`}</h3><div class="vg-twee"><label>Opgezegd op<input type="date" name="op" required value="${st.v.vandaag}" max="${st.v.vandaag}"></label><label>Lid tot en met<input type="date" name="tot" required value="${l.eindeBij}"></label></div><p class="muted">De laatste dag volgt uit de opzegtermijn van je vereniging. Je kunt hem aanpassen.</p><label>Reden<input name="reden" maxlength="300" autocomplete="off" placeholder="Bijvoorbeeld verhuisd"></label>`,
        async (f) => { l = await zet(`/leden/${l.id}/opzeggen`, "POST", { op: f.op.value, tot: f.tot.value, reden: f.reden.value }); melding("Opzegging opgeslagen."); }, { daarna: teken });
      form.elements.op.onchange = () => probeer(async () => { const { tot } = await lees(`/leden/${l.id}/einde`, { op: form.elements.op.value }); form.elements.tot.value = tot; });
    },
    blijft: async () => { l = await zet(`/leden/${l.id}/blijft`, "POST", {}); melding(`${l.naam} is lid.`); await teken(); },
    lidWeg: () => { ds.venster(`<h3>${`${esc(l.naam)} weggooien?`}</h3><p>Dit is voor iemand die er per ongeluk in staat. Heeft dit lid opgezegd, kies dan Opzeggen: dan blijft bekend dat het lid was.</p>`, async () => { await zet(`/leden/${l.id}`, "DELETE"); vak.querySelector("#vgLid")?.removeAttribute("data-houd"); melding("Weggegooid."); }, { knop: "Weggooien", daarna: () => vervang("leden") }); },
  };
  return {
    html: async (ding) => { if (!ding || ZEEF.some(([a]) => a === ding)) return alles(); if (ding === "nieuw") { l = NIEUW; return formulier(NIEUW); } l = await lees(`/leden/${ding}`); if (l.v !== st.v.id) { st.v = { id: l.v }; st.alles = await ctx.api(`/api/vereniging?v=${l.v}`); st.v = st.alles.deze; } if (st.sub.endsWith("/wijzig")) return formulier(l); if (mag("geld-zien")) l.posten = (await lees("/contributie/posten", { toon: "alle", lid: l.id, aantal: 6 }).catch(() => ({ items: [] }))).items; return toon(l); },
    titel: (ding) => (ding === "nieuw" ? "Lid erbij" : /^\d+$/.test(ding ?? "") ? (st.sub.endsWith("/wijzig") ? "Lid wijzigen" : "Lid") : st.v.naam), doe,
    input(e) { if (e.target.name === "q" && e.target.closest(".vg-zeef")) { clearTimeout(klok); klok = setTimeout(async () => { q = e.target.value.trim(); ds.blad = 0; const html = await probeer(metBlad), rest = vak.querySelector(".vg-rest"); if (html && rest) rest.innerHTML = html; }, 200); } },
    change(e) { if (e.target.name === "zeef") { zeef = e.target.value; ds.blad = 0; teken(); } if (e.target.name === "wijze") { const r = vak.querySelector("[data-incasso]"); if (r) r.hidden = e.target.value !== "incasso"; } },
    submit(e) { if (e.target.id === "vgLid") { e.preventDefault(); bewaar(e.target); } },
  };
}
