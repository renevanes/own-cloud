import { icoon } from "/shared/iconen.js";
import { keus, vink } from "/shared/deelscherm.js";
import { euro } from "/shared/werkgetallen.js";
import { dag, moment } from "./woorden.js";

/** Een functie overdragen (#deel/vereniging/overdracht/<id>), en hoe je het doet (#deel/vereniging/zo/<functie>). */
export function maakOverdracht(ctx) {
  const { st, esc, lees, zet, ds, dlg, teken, ga, regel, knop, melding, mag, api } = ctx; let o = null, z = null;
  const spul = (l) => l.map((d) => esc(d.naam || "Zonder naam")).join(", "), KVK = "https://www.kvk.nl/wijzigen/bestuurswissel-doorgeven/";
  /** Per punt: icoon, titel, klein eronder, uitleg in het venster, en waar je het doet. Zonder uitleg gaat een tik er meteen heen. */
  const PUNT = {
    tips: () => ["lamp", "Schrijf op wat goed is om te weten", "Wie je belt, wat er loopt, wat vaak misgaat", "", { naar: `zo/${o.functie.id}` }],
    kvk: (v, n) => ["bedrijf", "Geef de wissel door aan de KVK", "Binnen een week", `<p>Dat gaat online, in Mijn KVK. Schrijf eerst ${n} in en daarna ${v} uit, want wie uitgeschreven is kan niet meer tekenen. Tekenen gaat met DigiD.</p><p>Hoort deze functie niet bij het bestuur in het Handelsregister, zoals de kascommissie? Kies dan Niet nodig.</p><p><a href="${KVK}" target="_blank" rel="noopener noreferrer">${icoon("extern")}Naar de KVK</a></p>`],
    bank: (v, n) => ["munt", "Regel de toegang tot de bank", "Nadat de KVK het weet", `<p>Vraag je bank om toegang en een pas voor ${n}, en laat die van ${v} stoppen. De bank kijkt eerst of de KVK het al weet.</p><p>Zorg dat er in de tussentijd altijd iemand bij de rekening kan.</p>`],
    rekening: (v, n, p) => ["munt", "Vul de rekening van de vereniging in", p.mist?.includes("iban") || !p.mist ? "Daar komt de contributie op" : "Het incassant-ID mist nog", "", { doe: "rekening", kan: mag("geld") || mag("bestuur") }],
    afschrift: (v, n, p) => ["upload", "Lees een nieuw bankafschrift in", p.dag ? `Het laatste gaat tot ${dag(p.dag)}` : "Dan weet je wie er betaalde", "", { naar: "contributie", kan: mag("geld") }],
    uitzoeken: (v, n, p) => ["vraagteken", "Zoek betalingen uit", p.n ? (p.n === 1 ? "Eén betaling zonder lid" : `${p.n} betalingen zonder lid`) : "", "", { naar: "contributie/bank", kan: mag("geld") }],
    incasso: (v, n, p) => ["herhaal", "Lever de incasso in bij de bank", p.dag ? `Klaar voor ${dag(p.dag)}` : "", "", { naar: "contributie/incasso", kan: mag("geld") }],
    kas: (v) => ["rekenblad", "Schrijf het saldo op", "Op de dag van de wissel", `<p>Zet samen op papier wat er op de bank en in de kas staat, en teken daar allebei voor. Vraag de kascommissie om mee te kijken.</p><p>Zo is duidelijk tot welke dag ${v} het geld beheerde. Bewaar het bij de stukken van het bestuur.</p>`],
    nakijken: (v, n, p) => ["gezond", "Kijk leden na", p.n ? (p.n === 1 ? "Bij één lid mist er iets" : `Bij ${p.n} leden mist er iets`) : "", "", { naar: "leden/nakijken", kan: mag("leden") }],
    bericht: (v, n, p) => ["mail", "Een bericht is nog niet helemaal verstuurd", p.n > 1 ? `${p.n} berichten` : "Kijk of het nog weg moet", "", { naar: "mail", kan: mag("mail") }],
    adres: (v) => ["huis", "Klopt het adres van de vereniging nog?", esc([st.v.gegevens.straat, st.v.gegevens.plaats, st.v.gegevens.mail].filter(Boolean).join(", ")) || "Er is nog niets ingevuld", `<p>Is het adres, de telefoon of de mail van ${v}? Zet dan het nieuwe erin, en geef het ook door aan de KVK en de bank.</p>`, mag("bestuur") ? { doe: "gegevens", tekst: "Naam en adres" } : null],
    wachtwoorden: (v) => ["sleutel", "Geef de wachtwoorden door", "Van de website, sociale media en het clubhuis", `<p>Stuur een wachtwoord nooit in een gewone mail. Met Geheim versturen maak je een link die vanzelf verdwijnt.</p><p>Kies daarna een nieuw wachtwoord, dan kan ${v} er niet meer bij.</p>`],
    thuis: (v) => ["pakket", "Haal op wat er nog thuis ligt", "Papieren, sleutels en eigen lijsten", `<p>Vraag ${v} om sleutels, papieren en de kas. Stukken zet je in de map van het bestuur, dan zijn ze er voor iedereen die erna komt.</p><p>Heeft ${v} nog eigen lijsten met leden, dan horen die daarna weg.</p>`],
    spullen: (v, n, p) => { const zelf = p.dingen.filter((d) => !d.kan), rest = p.dingen.filter((d) => d.kan); return zelf.length ? ["delen", `Vraag ${v} om dit over te zetten`, spul(zelf), `<p>Dit is van ${v} zelf en stopt met delen zodra diegene weggaat: ${spul(zelf)}.</p><p>Laat ${v} het opnieuw maken in het bestuur, of een kopie opslaan in de map van het bestuur.</p>`] : ["kopieer", rest.length === 1 ? "Er blijft een kopie bij het bestuur" : `Van ${rest.length} dingen blijft een kopie bij het bestuur`, spul(rest), `<p>Dit is van ${v} zelf: ${spul(rest)}. Bij het afronden maakt je cloud er een kopie van voor het bestuur. ${v} houdt het eigen exemplaar.</p>`]; },
    cloud: (v) => ["server", `${v} beheert ook deze cloud`, "Kies of dat zo blijft", `<p>Alleen ${v} kan de cloud aan iemand anders geven, bij Instellingen, Eigenaar. Gebeurt dat niet, dan kan ${v} blijven kiezen wie er in het bestuur zit, maar niet de leden of het geld zien.</p><p>Blijft het zo? Kies dan Niet nodig.</p>`],
  };
  const namen = () => [esc(o.van.naam), esc(o.naar.naam)], tekst = (p) => PUNT[p.id](...namen(), p);
  function rij(p) {
    const [ic, titel, klein, uitleg, naar] = tekst(p), direct = !uitleg && naar && naar.kan !== false;
    return direct && naar.naar ? regel(`#deel/vereniging/${naar.naar}`, ic, titel, klein) : regel(direct ? naar.doe : "punt", ic, titel, klein, `data-id="${p.id}"`);
  }
  const af = (p) => `<li><button type="button" class="meer-row" data-doe="punt" data-id="${p.id}"><span class="tegel">${icoon(p.vink?.nvt ? "min" : "vink")}</span><span class="grow">${tekst(p)[1]}${p.vink ? `<small>${p.vink.nvt ? `Niet nodig, zei ${esc(p.vink.wie)}, ${moment(p.vink.tijd)}` : `Gedaan door ${esc(p.vink.wie)}, ${moment(p.vink.tijd)}`}</small>` : ""}</span></button></li>`;
  function stand(f) {
    const uit = [f.leden !== undefined && ["Leden", `${f.leden}, waarvan ${f.nieuw} nieuw dit jaar`], f.ronde && [esc(f.ronde.naam), `${euro(f.ronde.betaald)} van ${euro(f.ronde.bedrag)} is binnen`], f.laat !== undefined && ["Te laat met betalen", f.laatN ? `${euro(f.laat)}, ${f.laatN === 1 ? "één bedrag" : `${f.laatN} bedragen`}` : "Niemand"], ["Dit boekjaar", `Tot en met ${dag(st.v.boekjaar.tot)}`]].filter(Boolean);
    return `<details class="fold" data-nofold><summary data-teken="info">Zo staat het ervoor</summary><dl class="vg-feiten">${uit.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("")}</dl></details>`;
  }
  async function html(id) {
    o = await api(`/api/vereniging/overdracht/${Number(id)}`); if (st.v?.id !== o.v) { st.v = { id: o.v }; st.v = (await api(`/api/vereniging?v=${o.v}`)).deze; }
    const [van, naar] = namen(), open = o.punten.filter((p) => !p.af), klaar = o.punten.filter((p) => p.af), hoofd = (zin) => `<header class="vg-hoofd"><h2>${esc(o.functie.naam)}</h2><p class="muted">${zin}</p></header>`;
    if (o.stand !== "bezig") return `<div class="vg-smal">${hoofd(o.stand === "klaar" ? `${van} droeg dit over aan ${naar}, op ${moment(o.klaar)}.` : `De overdracht van ${van} aan ${naar} ging niet door.`)}<ul class="files-acts">${regel(`#deel/vereniging/zo/${o.functie.id}`, "lamp", "Zo doe je het", "Wat er in een jaar terugkomt")}</ul></div>`;
    return `<div class="vg-smal vg-wissel">${hoofd(o.van.einde ? `${naar} neemt het over van ${van}, die al gestopt is.` : `${van} draagt dit over aan ${naar}, op ${dag(o.dag)}. Tot het afronden kunnen ze er allebei bij.`)}
      ${o.naar.einde ? `<p class="vg-let">${icoon("let-op")}<span>${naar} heeft deze functie niet meer.</span></p>` : ""}<label class="vg-ver"><span>${klaar.length} van ${o.punten.length} gedaan</span><progress max="${o.punten.length}" value="${klaar.length}"></progress></label>
      ${open.length ? `<ul class="files-acts">${open.map(rij).join("")}</ul>` : `<p class="vg-goed">${icoon("goed")}<span>Alles is gedaan.</span></p>`}
      ${klaar.length ? `<details class="fold" data-nofold><summary data-teken="vink">Gedaan</summary><ul class="files-acts">${klaar.map(af).join("")}</ul></details>` : ""}${stand(o.feiten)}
      <ul class="files-acts">${regel(`#deel/vereniging/zo/${o.functie.id}`, "lamp", "Zo doe je het", "Wat er in een jaar terugkomt")}</ul>
      <div class="vg-knoppen">${o.afronden ? knop("rondAf", "vink", "Afronden", open.length ? "ghost" : "primary") : ""}${o.terug ? knop("gaatNiet", "sluit", "Gaat niet door") : ""}</div>${!o.afronden && !o.naar.einde ? `<p class="muted">${van} rondt dit af, of iemand die het bestuur regelt.</p>` : ""}</div>`;
  }
  const doe = {
    punt: ({ id }) => {
      const p = o.punten.find((x) => x.id === id), [, titel, klein, uitleg, naar] = tekst(p), zetaf = (stand_) => async () => { await zet(`/overdracht/${o.id}`, "PATCH", { punt: p.id, stand: stand_ }); };
      const form = ds.venster(`<h3>${titel}</h3>${uitleg || (p.hand ? "" : `<p class="muted">${p.af ? "Dit klopt nu. Je cloud houdt het zelf bij." : `Dit doet wie erover gaat. ${klein}`}</p>`)}${uitleg && naar?.doe ? knop(naar.doe, "schrijf", naar.tekst, "ghost", "data-door") : ""}`, p.hand && !p.af ? zetaf("gedaan") : undefined, { knop: "Gedaan", daarna: teken }); dlg.querySelector("[data-close]").textContent = "Sluiten";
      const meer = (tekst_, stand_) => { const b = document.createElement("button"); b.type = "button"; b.className = "ghost"; b.textContent = tekst_; b.onclick = async () => { b.disabled = true; try { await zetaf(stand_)(); dlg.close(); await teken(); } catch (e) { b.disabled = false; dlg.querySelector(".error").textContent = e.message; } }; dlg.querySelector(".row").prepend(b); };
      if (p.hand) meer(p.af ? "Toch nog doen" : "Niet nodig", p.af ? "open" : "nvt"); form.querySelector("[data-door]")?.addEventListener("click", () => ctx.doe[naar.doe]());
    },
    rondAf: () => {
      const [van] = namen(), open = o.punten.filter((p) => !p.af).length, dingen = o.punten.find((p) => p.id === "spullen")?.dingen.filter((d) => d.kan) ?? [];
      ds.venster(`<h3>Overdracht afronden</h3>${o.van.einde ? "<p>Heb je alles nagelopen? Dan gaat deze lijst van je scherm.</p>" : `<p>${van} kan daarna niet meer bij de leden, het geld en de mappen van het bestuur.</p>`}${open ? `<p class="vg-let">${icoon("let-op")}<span>${open === 1 ? "Er staat nog één ding open." : `Er staan nog ${open} dingen open.`}</span></p>` : ""}
        ${dingen.length ? `${vink("bewaar", "Bewaar een kopie bij het bestuur", true)}<p class="muted">Van wat ${van} zelf met het bestuur deelt: ${spul(dingen)}.</p>` : ""}`,
      async (f) => { await zet(`/overdracht/${o.id}/klaar`, "POST", { bewaar: f.bewaar?.checked ?? true }); melding("De overdracht is klaar."); if (o.rol === "oud") ga(""); }, { knop: "Afronden", daarna: teken });
    },
    gaatNiet: () => ds.venster(`<h3>Gaat het niet door?</h3><p>${o.naar.einde ? "Deze lijst gaat weg." : `${esc(o.naar.naam)} heeft de functie dan niet meer. Voor ${esc(o.van.naam)} verandert er niets.`}</p>`, async () => { await zet(`/overdracht/${o.id}/terug`, "POST", {}); melding("Het gaat niet door."); ga("bestuur"); }, { knop: "Gaat niet door" }),
    tip: () => ds.venster(`<h3>Goed om te weten</h3><label>Voor wie dit na jou doet<textarea name="tekst" rows="9" maxlength="20000" placeholder="Bijvoorbeeld wie je belt, wat er nu loopt en wat vaak misgaat">${esc(z.tip?.tekst ?? "")}</textarea></label><p class="muted">Iedereen die ${esc(z.functie.naam)} is of wordt leest dit, en wie het bestuur regelt. Zet hier geen wachtwoorden in.</p>`, (f) => zet("/zo", "PUT", { v: st.v.id, functie: z.functie.id, tekst: f.tekst.value }), { daarna: teken }),
    jaarOp: () => { const g = tot(st.v.boekjaar); ds.venster(`<h3>Het jaar opmaken</h3><p>Het bestuur laat binnen zes maanden na het boekjaar zien wat er binnenkwam en uitging. Voor dit boekjaar is dat voor ${g}. Jullie statuten kunnen iets anders zeggen.</p><p>De kascommissie kijkt het na: minstens twee leden die niet in het bestuur zitten. Geef ze de functie Kascommissie, dan zien ze de contributie zonder iets te wijzigen. Daarna keurt de ledenvergadering het goed.</p><p>Bewaar alles zeven jaar.</p>`); },
  };
  /** Zes maanden na het boekjaar (artikel 2:48 BW). */
  const tot = (b) => { const d = new Date(`${b.tot}T12:00:00`); return new Date(d.getFullYear(), d.getMonth() + 7, 1, 12).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }); };
  const STAP = (m, l = (naar) => `#deel/vereniging/${naar}`) => [
    m.has("geld") && [l("instellen"), "munt", "Kijk of de bedragen nog kloppen", "Voor het nieuwe boekjaar, bij Soorten leden"], m.has("geld") && [l("contributie"), "euro", "Int de contributie", "Aan het begin van het boekjaar"], m.has("geld") && [l("contributie"), "upload", "Lees het bankafschrift in", "Elke maand. Dan weet je wie er betaalde"],
    m.has("geld") && [l("contributie/laat"), "klok", "Stuur een herinnering", "Als iemand te laat is"], m.has("geld") && st.v.gegevens.incassant && [l("contributie/incasso"), "herhaal", "Maak het bestand voor de incasso", "Je levert het zelf in bij de bank"], m.has("geld") && ["jaarOp", "rekenblad", "Maak het jaar op", `Voor ${tot(st.v.boekjaar)}`],
    !m.has("geld") && m.has("geld-zien") && [l("contributie"), "euro", "Bekijk de contributie", "Wie betaalde en wat er nog openstaat"], m.has("leden") && [l("leden/nieuw"), "persoon-erbij", "Iemand wordt lid", "Vul in wat je weet, de rest kan later"], m.has("leden") && [l("leden"), "persoon", "Iemand zegt op", "Open het lid en tik op Opzeggen"], m.has("leden") && [l("leden/nakijken"), "gezond", "Kijk leden na", "Een paar keer per jaar"],
    m.has("bestuur") && [l("mail"), "agenda", "Nodig uit voor de ledenvergadering", `Elk jaar, voor ${tot(st.v.boekjaar)}`], m.has("mail") && !m.has("bestuur") && [l("mail"), "mail", "Schrijf de leden", "Kies een tekst om mee te beginnen"], m.has("bestuur") && [l("bestuur"), "personen", "Iemand komt in het bestuur, of stopt", "Geef het binnen een week door aan de KVK"], m.has("bestuur") && [l("instellen"), "huis", "Houd naam en adres bij", "Als er iets verandert"],
  ].filter(Boolean);
  async function zo(id) {
    z = await lees("/zo", id ? { functie: Number(id) } : {}); const m = new Set(z.functie.mag), stappen = STAP(m);
    return `<div class="vg-smal"><header class="vg-hoofd"><h2>${esc(z.functie.naam)}</h2></header>${z.lijst.length > 1 ? keus("zofunctie", "Functie", z.lijst.map((f) => [f.id, esc(f.naam)]), z.functie.id).replace("<label>", '<label class="vg-kies">') : ""}
      <article class="vg-brief vg-tip"><b>Goed om te weten</b>${z.tip ? `<p class="vg-tiptekst">${esc(z.tip.tekst)}</p><small class="muted">${esc(z.tip.wie)}, ${moment(z.tip.tijd)}</small>` : `<p class="muted">Hier staat nog niets. Schrijf op wat iemand moet weten die dit na jou doet.</p>`}<p>${knop("tip", "schrijf", z.tip ? "Aanpassen" : "Opschrijven")}</p></article>
      ${stappen.length ? `<h3>Wat er in een jaar terugkomt</h3><ul class="files-acts">${stappen.map((s) => regel(...s)).join("")}</ul>` : ""}</div>`;
  }
  /** Het venster om te beginnen: wie, wanneer, en of de voorganger nog kan helpen. `t` is de termijn die overgaat, ook als die al voorbij is. */
  function start(f, t, mensen) {
    const over = !t.einde, plus = new Date(`${st.v.vandaag}T12:00:00Z`); plus.setUTCDate(plus.getUTCDate() + 14); const straks = t.tot && t.tot > st.v.vandaag ? t.tot : plus.toISOString().slice(0, 10), van = esc(t.naam);
    const form = ds.venster(`<h3>${`Wie wordt ${esc(f.naam)}?`}</h3>${keus("naar", "Persoon", [["", "Kies iemand"], ...mensen.filter((m) => m.id !== t.wie).map((m) => [m.id, esc(m.naam)])], "")}
      ${over ? `${keus("hoe", `Kan ${van} nog helpen?`, [["samen", "Ja, ze doen het even samen"], ["meteen", `Nee, ${van} stopt nu`]], "samen")}<label data-samen>Dag van de wissel<input type="date" name="dag" min="${st.v.vandaag}" value="${straks}"></label>${t.deelt ? `<div data-meteen hidden>${vink("bewaar", `Bewaar een kopie van wat ${van} met het bestuur deelt`, true)}</div>` : ""}` : ""}
      <label>Treedt weer af op<input type="date" name="tot" min="${st.v.vandaag}"></label>${over ? "" : `<p class="muted">${van} deed dit hiervoor.</p>`}<p class="muted">Je cloud zet klaar wat er nog moet gebeuren. ${st.alles.eigenaar ? `Staat iemand er niet bij, <a href="#instellingen/gebruikers">nodig die dan eerst uit</a>.` : "Staat iemand er niet bij, vraag dan de eigenaar van de cloud om een account."}</p>`,
    async (g) => {
      if (!g.naar.value) throw new Error("Kies iemand"); const meteen = over && g.hoe.value === "meteen";
      const r = await zet("/overdracht", "POST", { v: st.v.id, functie: f.id, naar: Number(g.naar.value), van: t.id, ...(meteen ? { meteen, bewaar: g.bewaar?.checked ?? true } : over && g.dag.value ? { dag: g.dag.value } : {}), ...(g.tot.value ? { tot: g.tot.value } : {}) }); ga(`overdracht/${r.id}`);
    }, { knop: "Beginnen" });
    form.elements.hoe?.addEventListener("change", (e) => { const nu = e.target.value === "meteen"; form.querySelector("[data-samen]").hidden = nu; form.querySelector("[data-meteen]")?.toggleAttribute("hidden", !nu); });
  }
  return { start, wissel: { html, doe, titel: () => "Overdracht" }, zo: { html: zo, titel: () => "Zo doe je het", change(e) { if (e.target.name === "zofunctie") ctx.vervang(`zo/${e.target.value}`); } } };
}
