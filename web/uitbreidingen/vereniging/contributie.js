import { icoon } from "/shared/iconen.js";
import { keus, leeg, vink } from "/shared/deelscherm.js";
import { kopieer } from "/shared/persoonlijk.js";
import { euro, leesEuro } from "/shared/werkgetallen.js";
import { dag, HOE, leden, NIETMEE } from "./woorden.js";

const TOON = [["open", "Open"], ["laat", "Te laat"], ["betaald", "Betaald"], ["alle", "Alles"]], P = "/contributie";

/** Contributie: innen, wie heeft er betaald, een afschrift ernaast leggen en incasso. Adressen: contributie, /<ronde>, /laat, /bank en /incasso. */
export function maakContributie(ctx) {
  const { st, esc, lees, zet, ds, dlg, mag, knop, regel, teken, ga, melding, delen, vak, weg, probeer } = ctx; let q = "", toon = "open", klok, bank = null, inc = null, incDag = "";
  const pad = (...x) => [P, ...x].join("/");
  const kaal = (n) => euro(n).replace(/,00$/, ""), url = (waar, vraag = {}) => `/api/vereniging${P}${waar}?${new URLSearchParams({ v: st.v.id, ...vraag })}`, haal = (href) => { const a = document.createElement("a"); a.href = href; a.download = ""; a.click(); };
  const balk = (r) => { const vol = r.bedrag - r.kwijt, in_ = Math.min(r.betaald, vol); return `<progress max="${vol || 1}" value="${in_}" aria-label="${`${kaal(r.betaald)} van ${kaal(vol)} is binnen`}"></progress>`; };

  // ───────── Overzicht ─────────
  async function alles() {
    const c = await lees(P), i = c.incasso, doen = []; if (!c.rondes.length) return mag("geld") ? leeg("munt", "Laat je cloud uitrekenen wat ieder lid moet betalen. Daarna zie je hier wie er heeft betaald.", knop("innen", "plus", "Contributie innen", "primary")) : leeg("munt", "Er is nog geen contributie geïnd.");
    if (mag("geld")) {
      if (c.bank) doen.push(regel("#deel/vereniging/contributie/bank", "vraagteken", c.bank === 1 ? "Eén betaling om uit te zoeken" : `${c.bank} betalingen om uit te zoeken`, "Van het bankafschrift, met een voorstel erbij"));
      for (const x of i.loopt) doen.push(regel("#deel/vereniging/contributie/incasso", "betaal", x.dag <= st.v.vandaag ? `Is de incasso van ${dag(x.dag)} afgeschreven?` : `Incasso van ${dag(x.dag)} staat klaar`, `${leden(x.aantal)}, ${euro(x.bedrag)}`));
      if (i.n && !i.loopt.length) doen.push(regel("#deel/vereniging/contributie/incasso", "betaal", "Incasso klaarzetten", `${leden(i.n)}, ${euro(i.bedrag)}`));
    }
    if (c.tel.laatN) doen.push(regel("#deel/vereniging/contributie/laat", "klok", "Wie te laat is met betalen", `${c.tel.laatN === 1 ? "Eén bedrag" : `${c.tel.laatN} bedragen`}, samen ${euro(c.tel.laat)}`));
    const n = ds.past(74, 560 + doen.length * 62, 12), b = ds.bladen(c.rondes, Math.max(2, n));
    return `<div class="vg-tegels vg-geld"><div class="vg-tegel"><b>${kaal(c.tel.open)}</b><small>moet nog binnenkomen</small></div><div class="vg-tegel"><b>${kaal(c.tel.betaald)}</b><small>is betaald</small></div></div>
      ${doen.length ? `<ul class="files-acts vg-smal">${doen.join("")}</ul>` : ""}<h3>Wat je hebt geïnd</h3><ul class="files-acts vg-smal vg-rondes">${b.deze.map((r) => `<li><a class="meer-row" href="#deel/vereniging/contributie/${r.id}"><span class="grow">${esc(r.naam)}<small>${r.openN ? `Nog ${euro(r.open)} van ${leden(r.openN)}` : "Alles is betaald"}</small>${balk(r)}</span>${icoon("rechts", "chev")}</a></li>`).join("")}</ul>${b.knoppen}
      <p class="vg-links">${mag("geld") ? `<button type="button" class="link" data-doe="afschrift">Bankafschrift inlezen</button><a class="link" href="#deel/vereniging/contributie/incasso">Incasso</a>` : ""}<button type="button" class="link" data-doe="csv">Lijst ophalen</button></p>`;
  }

  // ───────── Een ronde, of iedereen die te laat is ─────────
  const ronde = () => { const x = st.sub.split("/")[1]; return /^\d+$/.test(x ?? "") ? x : ""; };
  const vraag = () => ({ ...(ronde() ? { ronde: ronde(), toon } : { toon: "laat" }), ...(q ? { q } : {}) });
  const rij = (p, metRonde) => `<li><button type="button" class="file-row" data-doe="post" data-id="${p.id}"><span class="grow"><b>${esc(p.naam)}</b><small>${[metRonde ? esc(p.ronde) : "", p.termijnen > 1 ? `Termijn ${p.termijn} van ${p.termijnen}` : "", p.open <= 0 ? "Betaald" : p.incasso ? "Staat in een incasso" : p.laat ? `Te laat sinds ${dag(p.verval)}` : `Voor ${dag(p.verval)}`, p.herinnerd && p.open > 0 ? "Herinnerd" : ""].filter(Boolean).join(" · ")}</small></span><span class="vg-geldnr" ${p.laat ? "data-laat" : ""}>${euro(p.open > 0 ? p.open : p.betaald)}</span></button></li>`;
  async function blad() {
    const n = ds.past(66, 420); let r = await lees(`${P}/posten`, { ...vraag(), aantal: n, vanaf: ds.blad * n }); if (!r.items.length && ds.blad) { ds.blad = Math.max(0, Math.ceil(r.totaal / n) - 1); r = await lees(`${P}/posten`, { ...vraag(), aantal: n, vanaf: ds.blad * n }); }
    const max = Math.max(1, Math.ceil(r.totaal / n)); return r.items.length ? `<ul class="file-list vg-posten">${r.items.map((p) => rij(p, !ronde())).join("")}</ul>${max < 2 ? "" : `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${ds.blad ? "" : "disabled"}>Vorige</button><span class="muted">${ds.blad + 1} van ${max}</span><button type="button" class="ghost" data-blad="1" ${ds.blad < max - 1 ? "" : "disabled"}>Volgende</button></div>`}` : leeg(q ? "zoek" : "goed", q ? "Niemand gevonden." : { open: "Iedereen heeft betaald.", laat: "Niemand is te laat.", betaald: "Er heeft nog niemand betaald.", alle: "Hier staat niemand in." }[vraag().toon]);
  }
  let r_ = null;
  async function lijst() {
    r_ = ronde() ? await lees(`${P}/rondes/${ronde()}`) : null; const s = r_?.stand, erbij = r_?.erbij?.aantal ?? 0;
    return `${s ? `<div class="vg-ronde"><p><b>${kaal(s.betaald)}</b> ${`van ${kaal(s.bedrag - s.kwijt)} is binnen`}</p>${balk(s)}</div>` : ""}<div class="vg-zeef"><input type="search" name="qp" value="${esc(q)}" placeholder="Zoek op naam of kenmerk" aria-label="Zoeken in contributie" autocomplete="off">${r_ ? `<select name="toonp" aria-label="Welke bedragen">${TOON.map(([w, naam]) => `<option value="${w}" ${w === toon ? "selected" : ""}>${naam}</option>`).join("")}</select>` : ""}</div>
      <div class="vg-rest">${await blad()}</div>${mag("geld") ? `<p class="vg-links">${erbij ? `<button type="button" class="link" data-doe="erbij">${erbij === 1 ? "Eén lid erbij zetten" : `${erbij} leden erbij zetten`}</button>` : ""}${!r_ && mag("mail") ? `<button type="button" class="link" data-doe="mailLaat">Herinnering schrijven</button>` : ""}<button type="button" class="link" data-doe="papier">Betaalverzoeken op papier</button>${r_ ? `<button type="button" class="link" data-doe="rondeMeer">Naam of weghalen</button>` : ""}</p>` : ""}`;
  }

  // ───────── Eén bedrag ─────────
  async function open(id) {
    const p = await lees(`${P}/posten/${id}`), kan = mag("geld"), over = p.open > 0, feit = (naam, w) => (w ? `<dt>${naam}</dt><dd>${w}</dd>` : "");
    const form = ds.venster(`<h3>${esc(p.naam)}</h3><p class="muted vg-onder">${esc(p.ronde)}${p.termijnen > 1 ? `, ${`termijn ${p.termijn} van ${p.termijnen}`}` : ""}</p>
      <dl class="vg-feiten">${feit("Bedrag", euro(p.bedrag))}${feit("Kwijtgescholden", p.kwijt ? euro(p.kwijt) : "")}${p.kwijt || p.reden ? feit("Reden", esc(p.reden)) : ""}${feit("Nog open", over ? `<b>${euro(p.open)}</b>` : "")}${feit("Te veel betaald", p.open < 0 ? euro(-p.open) : "")}${over ? feit("Betalen voor", dag(p.verval)) : ""}${over ? feit("Hoe", p.wijze === "incasso" ? "Met een incasso" : "Zelf overmaken") : ""}${feit("Herinnerd", p.herinnerd ? (p.herinnerd === 1 ? `Eén keer, op ${dag(p.herinnerdOp)}` : `${p.herinnerd} keer, laatst op ${dag(p.herinnerdOp)}`) : "")}${feit("Kenmerk", esc(p.kenmerk))}</dl>
      ${p.betalingen.length ? `<ul class="vg-lijst vg-nu">${p.betalingen.map((b) => `<li><span class="grow"><b>${euro(b.bedrag)}</b><small>${dag(b.dag)}, ${HOE[b.hoe]}</small></span>${kan ? `<button type="button" class="ghost icoonknop" data-weg="${b.id}" aria-label="${`Betaling van ${dag(b.dag)} weghalen`}">${icoon("prullenbak")}</button>` : ""}</li>`).join("")}</ul>` : ""}
      <div class="vg-knoppen">${kan && over && !p.incasso ? `<button type="button" class="primary" data-p="betaald">${icoon("vink")}Betaald</button><button type="button" class="ghost" data-p="verzoek">${icoon("bericht")}Betaalverzoek</button><button type="button" class="ghost" data-p="anders">${icoon("schrijf")}Aanpassen</button>` : ""}${kan && p.terug ? `<button type="button" class="ghost" data-p="storno">${icoon("terugdraai")}Teruggeboekt</button>` : ""}</div>${p.incasso ? `<p class="muted">Dit bedrag staat in een incasso die klaarstaat.</p>` : ""}`);
    const nog = async (r) => { melding(r); await teken(); }, zelf = { betaald, verzoek, anders, storno: (x) => ds.venster(`<h3>Teruggeboekt</h3><p>${`De incasso van ${esc(x.naam)} is teruggeboekt. Het bedrag staat dan weer open, en het lid betaalt zelf.`}</p><label>Op<input type="date" name="dag" required value="${st.v.vandaag}" max="${st.v.vandaag}"></label>`, async (f) => { await zet(pad("posten", x.id, "storno"), "POST", { dag: f.dag.value }); }, { knop: "Opslaan", daarna: () => nog("Het bedrag staat weer open.") }) };
    for (const k of form.querySelectorAll("[data-p]")) k.onclick = () => zelf[k.dataset.p](p);
    for (const k of form.querySelectorAll("[data-weg]")) k.onclick = async () => { if (!k.dataset.zeker) { k.dataset.zeker = "1"; k.classList.add("danger"); k.classList.remove("icoonknop"); k.removeAttribute("aria-label"); k.innerHTML = `${icoon("prullenbak")}Weet je het zeker?`; return; } k.disabled = true; try { await zet(`${P}/betalingen/${k.dataset.weg}`, "DELETE"); await teken(); await open(p.id); } catch (e) { form.querySelector(".error").textContent = e.message; } };
  }
  function betaald(p) {
    ds.venster(`<h3>${`${esc(p.naam)} heeft betaald`}</h3><div class="vg-twee"><label>Bedrag<input name="bedrag" inputmode="decimal" required maxlength="12" value="${euro(p.open, false)}"></label><label>Op<input type="date" name="dag" required value="${st.v.vandaag}" max="${st.v.vandaag}"></label></div>${keus("hoe", "Hoe", [["bank", "Overgemaakt"], ["contant", "Contant"], ["anders", "Anders"]], "bank")}`,
      async (f) => { await zet(pad("posten", p.id, "betaald"), "POST", { bedrag: leesEuro(f.bedrag.value), dag: f.dag.value, hoe: f.hoe.value }); melding("Opgeslagen."); }, { daarna: teken });
  }
  /** Iets om door te sturen. De cloud stuurt hier zelf niets: je kopieert het, of opent het in je eigen mail. */
  function verzoek(p) {
    const z = p.verzoek, form = ds.venster(`<h3>Betaalverzoek</h3>${z.qr ? `<figure class="vg-qr"><img src="/api/vereniging${P}/posten/${p.id}/qr.svg?${p.open}" alt="QR-code om te betalen" width="150" height="150"><figcaption>Scan met je bankapp</figcaption></figure>` : `<p class="vg-let">${icoon("let-op")}<span>Vul bij de instellingen de rekening van de vereniging in, dan komt er een QR-code bij.</span></p>`}
      <label>Tekst<textarea name="tekst" rows="7" readonly>${esc(z.tekst)}</textarea></label><div class="vg-knoppen"><button type="button" class="primary" data-kopie>${icoon("kopieer")}Tekst kopiëren</button>${p.mail && delen.mail ? `<button type="button" class="ghost" data-mail>${icoon("mail")}Openen in Mail</button>` : ""}</div>`);
    const klaar = async () => { await zet(`${P}/herinnerd`, "POST", { v: st.v.id, posten: [p.id] }); teken(); }; form.querySelector("[data-kopie]").onclick = async () => { if (await kopieer(z.tekst)) { melding("Gekopieerd."); await probeer(klaar); } else form.elements.tekst.select(); };
    const m = form.querySelector("[data-mail]"); if (m) m.onclick = async () => { dlg.close(); await probeer(klaar); delen.mail.open({ to: [p.mail], subject: z.onderwerp, text: z.tekst }); };
  }
  function anders(p) {
    ds.venster(`<h3>Aanpassen</h3><div class="vg-twee"><label>Betalen voor<input type="date" name="verval" required value="${p.verval}"></label>${keus("wijze", "Hoe", [["zelf", "Zelf overmaken"], ["incasso", "Met een incasso"]], p.wijze)}</div><div class="vg-twee"><label>Kwijtschelden<input name="kwijt" inputmode="decimal" maxlength="12" value="${p.kwijt ? euro(p.kwijt, false) : ""}" placeholder="Bijv. 25"></label><label>Reden<input name="reden" maxlength="300" autocomplete="off" value="${esc(p.reden)}"></label></div>
      <button type="button" class="link" data-alles>${`Alles kwijtschelden wat nog open staat (${euro(p.open)})`}</button>`,
    async (f) => { await zet(`${P}/posten/${p.id}`, "PATCH", { verval: f.verval.value, wijze: f.wijze.value, reden: f.reden.value, kwijt: f.kwijt.value.trim() ? leesEuro(f.kwijt.value) : 0 }); melding("Opgeslagen."); }, { daarna: teken }).querySelector("[data-alles]").onclick = (e) => { e.target.form.elements.kwijt.value = euro(p.kwijt + p.open, false); };
  }

  // ───────── Innen ─────────
  async function innen() {
    const plan = await lees(`${P}/voorstel`), v = st.v, geenBedrag = v.soorten.every((s) => !s.bedrag); let klaar = null;
    const form = ds.venster(`<h3>Contributie innen</h3><div class="vg-twee">${keus("soort", "Waarvoor", [["contributie", "Contributie"], ["bedrag", "Eén vast bedrag"]], "contributie")}${keus("van", "Boekjaar", plan.jaren.map((j) => [j.van, j.naam]), plan.jaar)}</div><label>Naam<input name="naam" maxlength="80" required autocomplete="off"></label>
      <div class="vg-twee"><label>Betalen voor<input type="date" name="verval" required min="${v.vandaag}" value="${plan.verval}"></label>${keus("termijnen", "In delen", [[1, "In één keer"], [2, "2 termijnen"], [4, "4 termijnen"], [12, "Elke maand"]], 1)}</div><label data-bedrag hidden>Bedrag per lid<input name="bedrag" inputmode="decimal" maxlength="12" placeholder="Bijv. 25"></label>
      <details class="fold" data-nofold><summary data-teken="personen">Wie, en welke korting</summary><div class="vg-blok">${keus("wie", "Voor wie", [["", "Alle leden"], ...v.soorten.map((s) => [`s:${s.id}`, esc(s.naam)]), ...v.teams.map((t) => [`t:${esc(t.naam)}`, esc(t.naam)])], "")}${keus("gezin", "Meer leden op één adres", [[0, "Geen korting"], ...[10, 15, 20, 25, 50].map((n) => [n, `${n}% korting vanaf het tweede lid`])], 0)}${vink("rato", "Wie later lid werd, betaalt alleen de rest van het jaar", true)}</div></details>
      ${geenBedrag ? `<p class="vg-let">${icoon("let-op")}<span>Vul eerst bij Instellen, Soorten leden in wat het lidmaatschap kost.</span></p>` : ""}<div data-uitkomst aria-live="polite"></div>`,
    async () => { const r = await zet(`${P}/rondes`, "POST", lijf()); klaar = r.id; }, { knop: "Klaarzetten", daarna: () => { melding("Klaargezet. Er is nog niets verstuurd."); toon = "open"; ga(`contributie/${klaar}`); } }), f = form.elements;
    const jaar = () => plan.jaren.find((j) => j.van === f.van.value), lijf = (proef) => { const [w, x] = f.wie.value.split(":", 2); return { v: v.id, naam: f.naam.value.trim() || "-", van: f.van.value, ...(proef ? { proef: true } : {}), keuze: { soort: f.soort.value, bedrag: f.soort.value === "bedrag" ? leesEuro(f.bedrag.value) : 0, soorten: w === "s" ? [Number(x)] : [], team: w === "t" ? f.wie.value.slice(2) : "", verval: f.verval.value, termijnen: Number(f.termijnen.value), rato: f.rato.checked, gezin: Number(f.gezin.value) } }; };
    let zelf = false, beurt = 0; f.naam.oninput = () => { zelf = true; };
    const reken = async () => {
      const vast = f.soort.value === "bedrag"; form.querySelector("[data-bedrag]").hidden = !vast; if (!zelf) f.naam.value = vast ? "" : `Contributie ${jaar().naam}`; const uit = form.querySelector("[data-uitkomst]"), mij = ++beurt; if (vast && !f.bedrag.value.trim()) { uit.innerHTML = ""; return; }
      try {
        const r = await zet(`${P}/rondes`, "POST", lijf(true)); if (mij !== beurt) return; const zin = [r.gratis ? (r.gratis === 1 ? "Eén lid betaalt niets." : `${r.gratis} leden betalen niets.`) : "", r.zonder.length ? (r.zonder.length === 1 ? `${esc(r.zonder[0].naam)} heeft nog geen soort en doet niet mee.` : `${r.zonder.length} leden hebben nog geen soort en doen niet mee.`) : "", r.rato ? (r.rato === 1 ? "Eén lid betaalt een deel van het jaar." : `${r.rato} leden betalen een deel van het jaar.`) : "", r.gezin ? (r.gezin === 1 ? "Eén lid krijgt korting." : `${r.gezin} leden krijgen korting.`) : "", jaar().er && !vast ? "Voor dit jaar heb je al contributie geïnd." : ""].filter(Boolean).join(" ");
        uit.innerHTML = `<p class="vg-stand">${icoon("munt")}<span><b>${`${leden(r.aantal)}, samen ${euro(r.totaal)}`}</b>${zin ? `<small>${zin}</small>` : ""}</span></p>`;
      } catch (e) { if (mij === beurt) uit.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    };
    form.addEventListener("change", reken); await reken();
  }

  // ───────── Bankafschrift ─────────
  async function afschrift() {
    const b = await ds.kiesBestand(".xml,.940,.sta,.mt940,.txt,.swi,text/xml"); if (!b) return; if (b.size > 20e6) throw new Error("Dit bestand is te groot."); if (/\.zip$/i.test(b.name)) throw new Error("Pak het zipbestand eerst uit, en kies dan het afschrift.");
    const r = await fetch(url("/bank"), { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: b }), u = await r.json().catch(() => ({})); if (!r.ok) throw new Error(u.error ?? "Inlezen lukte niet."); bank = u;
    melding(!u.nieuw ? "Hier staat niets nieuws in." : [u.betaald ? (u.betaald === 1 ? `Eén betaling herkend, ${euro(u.bedrag)}.` : `${u.betaald} betalingen herkend, samen ${euro(u.bedrag)}.`) : "", u.incasso ? "De incasso is afgeschreven." : "", u.terug ? (u.terug === 1 ? "Eén incasso is teruggeboekt." : `${u.terug} incasso's zijn teruggeboekt.`) : "", u.items.length ? "" : "Alles is verwerkt."].filter(Boolean).join(" ") || "Ingelezen.");
    if (u.items.length && st.sub !== "contributie/bank") ga("contributie/bank"); else await teken();
  }
  async function uitzoeken() {
    bank = await lees(`${P}/bank`); if (!bank.items.length) return leeg("goed", "Elke betaling heeft een plek.", knop("afschrift", "upload", "Bankafschrift inlezen", "primary")); const n = ds.past(150, 230, 10), b = ds.bladen(bank.items, n);
    return `<ul class="vg-bank">${b.deze.map((r) => `<li><p><b>${euro(r.bedrag)}</b> <span>${esc(r.naam) || "Onbekend"}</span><small>${dag(r.dag)}${r.tekst ? ` · ${esc(r.tekst)}` : ""}</small></p>${r.voorstel ? `<p class="vg-voorstel">${icoon("persoon")}<span>${esc([...new Set(r.voorstel.posten.map((p) => p.naam))].join(", "))}<small>${esc([...new Set(r.voorstel.posten.map((p) => p.ronde))].join(", "))}, ${`open ${euro(r.voorstel.posten.reduce((x, p) => x + p.open, 0))}`}</small></span></p>` : ""}
      <div class="vg-knoppen">${r.voorstel ? knop("klopt", "vink", "Klopt", "primary", `data-id="${r.id}"`) : ""}${knop("kiesLid", "zoek", r.voorstel ? "Iemand anders" : "Kies een lid", "ghost", `data-id="${r.id}"`)}${knop("niet", "sluit", "Hoort er niet bij", "ghost", `data-id="${r.id}"`)}</div></li>`).join("")}</ul>${b.knoppen}<p class="vg-links"><button type="button" class="link" data-doe="afschrift">Bankafschrift inlezen</button></p>`;
  }
  const bij = async (id, posten) => { await zet(`${P}/bank/bij`, "POST", { v: st.v.id, regel: id, posten }); await teken(); };
  function kiesLid(id) {
    const r = bank.items.find((x) => x.id === id); let t;
    const form = ds.venster(`<h3>${`Van wie is ${euro(r.bedrag)}?`}</h3><label><span class="sr">Zoeken</span><input type="search" name="zoek" autocomplete="off" placeholder="Zoek op naam of kenmerk" autofocus></label><ul class="file-list vg-kieslijst"></ul>`), ul = form.querySelector("ul");
    const zoek = async () => { const l = await lees(`${P}/posten`, { toon: "open", aantal: 5, ...(form.elements.zoek.value.trim() ? { q: form.elements.zoek.value.trim() } : {}) }); ul.innerHTML = l.items.map((p) => `<li><button type="button" class="file-row" data-kies="${p.id}"><span class="grow"><b>${esc(p.naam)}</b><small>${esc(p.ronde)}</small></span><span class="vg-geldnr">${euro(p.open)}</span></button></li>`).join("") || `<li class="muted">Niemand gevonden.</li>`; };
    form.elements.zoek.oninput = () => { clearTimeout(t); t = setTimeout(() => probeer(zoek), 200); }; ul.onclick = async (e) => { const k = e.target.closest("[data-kies]"); if (!k) return; try { await bij(id, [Number(k.dataset.kies)]); dlg.close(); } catch (err) { form.querySelector(".error").textContent = err.message; } }; probeer(zoek);
  }

  // ───────── Incasso ─────────
  const overDagen = (n) => { const d = new Date(`${st.v.vandaag}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  async function incasso() {
    incDag ||= overDagen(7); inc = await lees(`${P}/incasso`, { dag: incDag }); const lopend = inc.lijst.filter((i) => !i.gedaan), eerder = inc.lijst.filter((i) => i.gedaan);
    if (inc.mist.length) return leeg("betaal", inc.mist.includes("iban") ? "Voor een incasso heb je een rekening en een incassant-ID nodig. Dat krijg je bij een contract voor incasso van je bank." : "Voor een incasso heb je een incassant-ID nodig. Dat krijg je bij een contract voor incasso van je bank.", mag("geld") ? knop("rekening", "schrijf", "Invullen", "primary") : "");
    return `<div class="vg-smal">${lopend.map((i) => `<article class="vg-incasso"><p><b>${`Incasso van ${dag(i.dag)}`}</b><small>${leden(i.aantal)}, ${euro(i.bedrag)}</small></p>${i.dag <= st.v.vandaag ? `<p class="muted">Staat het geld op de rekening? Dan zet je cloud iedereen op betaald.</p>` : `<p class="muted">Haal het bestand op en lever het in bij je bank, bij Incasso of Bestanden aanleveren. Je cloud schrijft zelf niets af.</p>`}
      ${mag("geld") ? `<div class="vg-knoppen">${i.dag <= st.v.vandaag ? knop("incGedaan", "vink", "Is afgeschreven", "primary", `data-id="${i.id}"`) : ""}${knop("incBestand", "download", "Bestand ophalen", i.dag <= st.v.vandaag ? "ghost" : "primary", `data-id="${i.id}"`)}${knop("incWeg", "prullenbak", "Toch niet", "ghost", `data-id="${i.id}"`)}</div>` : ""}</article>`).join("")}
      ${mag("geld") ? `<form class="vg-form" id="vgIncasso"><label>Afschrijven op<input type="date" name="dag" required min="${overDagen(1)}" value="${inc.dag}"></label><p class="vg-stand">${icoon("betaal")}<span><b>${inc.aantal ? `${leden(inc.aantal)}, samen ${euro(inc.bedrag)}` : "Er is dan niets om af te schrijven"}</b><small>Alles wat op die dag betaald moet zijn. Laat je leden het bedrag en de dag vooraf weten.</small></span></p>
        ${inc.niet.length ? `<details class="fold" data-nofold><summary data-teken="let-op">${inc.niet.length === 1 ? "Eén lid kan niet mee" : `${inc.niet.length} leden kunnen niet mee`}</summary><ul class="vg-lijst">${inc.niet.slice(0, 30).map((p) => `<li><a href="#deel/vereniging/leden/${p.lid}">${esc(p.naam)}</a><small>${NIETMEE[p.waarom]}</small></li>`).join("")}</ul></details>` : ""}<p class="error" role="alert"></p>${inc.aantal ? `<div class="vg-knoppen"><button class="primary">${icoon("plus")}Bestand maken</button></div>` : ""}</form>` : ""}
      ${eerder.length ? `<details class="fold" data-nofold><summary data-teken="verloop">Eerder afgeschreven</summary><ul class="vg-lijst">${eerder.slice(0, 12).map((i) => `<li><b>${dag(i.gedaan)}</b><small>${leden(i.aantal)}, ${euro(i.bedrag)}</small></li>`).join("")}</ul></details>` : ""}</div>`;
  }

  const doe = {
    innen, afschrift, post: ({ id }) => open(id), kiesLid: ({ id }) => kiesLid(id), niet: ({ id }) => bij(id, []), klopt: ({ id }) => bij(id, bank.items.find((x) => x.id === id).voorstel.posten.map((p) => p.id)),
    csv: () => haal(url("/contributie.csv", ronde() ? { ronde: ronde() } : {})),
    papier: () => { const w = vraag(), laat = w.toon === "laat"; ds.venster(`<h3>Betaalverzoeken op papier</h3><p>${laat ? "Je krijgt een pdf met een brief voor elk lid dat te laat is, met een QR-code om te betalen." : "Je krijgt een pdf met een brief voor elk lid dat nog moet betalen, met een QR-code."}</p>${vink("merk", "Onthouden dat ze een bericht kregen", true)}`, (f) => { haal(url("/brieven.pdf", { ...w, toon: laat ? "laat" : "open", ...(f.merk.checked ? { merk: "1" } : {}) })); }, { knop: "Ophalen" }); },
    erbij: () => { const e = r_.erbij; ds.venster(`<h3>${e.aantal === 1 ? "Eén lid erbij" : `${e.aantal} leden erbij`}</h3><ul class="vg-lijst">${e.eerste.map((x) => `<li><b>${esc(x.naam)}</b><small>${euro(x.bedrag)}</small></li>`).join("")}</ul><p>${`Samen ${euro(e.totaal)}. Ze kwamen er later bij, of stonden er nog niet in.`}</p><label>Betalen voor<input type="date" name="verval" required min="${st.v.vandaag}" value="${overDagen(30)}"></label>`, async (f) => { await zet(pad("rondes", r_.id, "erbij"), "POST", { verval: f.verval.value }); melding("Toegevoegd."); }, { knop: "Toevoegen", daarna: teken }); },
    rondeMeer: () => { ds.venster(`<h3>Naam wijzigen</h3><label>Naam<input name="naam" maxlength="80" required value="${esc(r_.naam)}"></label>`, async (f) => { await zet(`${P}/rondes/${r_.id}`, "PATCH", { naam: f.naam.value }); }, { daarna: teken }); weg("Weghalen", "Weet je het zeker?", async () => { await zet(`${P}/rondes/${r_.id}`, "DELETE"); st.sub = "contributie"; ga("contributie"); }); },
    incBestand: ({ id }) => haal(url(`/incasso/${id}.xml`)), incGedaan: async ({ id }) => { await zet(pad("incasso", id, "gedaan"), "POST"); melding("Iedereen staat op betaald. Boekt de bank iets terug, lees dan het afschrift in of kies Teruggeboekt bij het lid."); await teken(); }, incWeg: async ({ id }) => { await zet(`${P}/incasso/${id}`, "DELETE"); melding("Weggehaald. De bedragen staan weer open."); await teken(); },
  };
  return {
    doe, open, titel: (ding) => (ding === "bank" ? "Betalingen uitzoeken" : ding === "incasso" ? "Incasso" : ding === "laat" ? "Te laat" : ding ? r_?.naam ?? "Contributie" : st.v.naam),
    html: (ding) => (!ding ? alles() : ding === "bank" ? uitzoeken() : ding === "incasso" ? incasso() : lijst()),
    input(e) { if (e.target.name === "qp") { clearTimeout(klok); klok = setTimeout(async () => { q = e.target.value.trim(); ds.blad = 0; const html = await probeer(blad), rest = vak.querySelector(".vg-rest"); if (html && rest) rest.innerHTML = html; }, 200); } },
    change(e) { if (e.target.name === "toonp") { toon = e.target.value; ds.blad = 0; teken(); } if (e.target.form?.id === "vgIncasso") { incDag = e.target.value; teken(); } },
    async submit(e) { if (e.target.id !== "vgIncasso") return; e.preventDefault(); const f = e.target; try { const { id } = await zet(`${P}/incasso`, "POST", { v: st.v.id, dag: f.elements.dag.value }); melding("Het bestand staat klaar."); await teken(); doe.incBestand({ id }); } catch (err) { f.querySelector(".error").textContent = err.message; } },
    leeg() { q = ""; },
  };
}
