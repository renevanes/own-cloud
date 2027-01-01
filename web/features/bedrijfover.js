import { icoon } from "/shared/iconen.js";
import { periodeKeuze } from "/shared/periodekeuze.js";
import { phoneScreen } from "./fold.js";
import { melding } from "./melding.js";

/**
 * Een heel bedrijf in één keer overzetten van Microsoft 365 (src/bedrijfover): akkoord van de beheerder, kiezen wie en wat er meekomt, en zien hoe
 * het ervoor staat. Alleen voor de eigenaar. Ieder die meekomt ziet op "Wat is overgezet" wat er van hem hierheen kwam.
 */
const TITEL = "Een bedrijf overzetten", ENTRA = "https://entra.microsoft.com/#view/Microsoft_AAD_IAM/StartboardApplicationsMenuBlade/~/AppAppsPreview";
const DEEL = { mail: "Mail", agenda: "Agenda's", contacten: "Contacten", taken: "Taken", bestanden: "Bestanden in OneDrive" }, MIST = { ...DEEL, bestanden: "Bestanden en gedeelde schijven", mensen: "De lijst met mensen" };

function maak({ api, esc, section, metTerugknop, houdBij }, delen) {
  const root = section("bedrijfover", TITEL), mijn = section("overgezet", "Wat is overgezet"), dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "bedrijfoverDlg"; document.body.append(dlg);
  let data = null, vorige = "";
  const nf = (n) => Number(n).toLocaleString("nl-NL"), dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }), $ = (s) => dlg.querySelector(s);
  const mails = (n) => (n === 1 ? "1 mail" : `${nf(n)} mails`), files = (n) => (n === 1 ? "1 bestand" : `${nf(n)} bestanden`), mensen = (n) => (n === 1 ? "1 persoon" : `${nf(n)} mensen`), schijven = (n) => (n === 1 ? "1 schijf" : `${nf(n)} schijven`);
  const rij = (attr, icon, naam, sub, fout) => `<li><button type="button" class="meer-row" ${attr}>${icoon(icon)}<span class="grow">${esc(naam)}${sub ? `<small${fout ? ' class="error"' : ""}>${esc(sub)}</small>` : ""}</span>${icoon("rechts", "chev")}</button></li>`;
  const vouw = (naam, html) => `<details class="fold"><summary>${naam}</summary>${html}</details>`;

  // ───────── Het scherm ─────────
  const HOE = vouw("Hoe werkt dit?", `<ul class="feature-list"><li>De beheerder van je bedrijf geeft één keer toestemming. Je cloud mag dan alleen lezen.</li><li>Jij kiest wie en wat er meekomt. Je kunt het eerst met één persoon proberen.</li><li>Je cloud haalt alles op en houdt het bij, ook wat er intussen bij komt. Zo kan iedereen rustig overstappen.</li><li>Werkt iedereen hier? Dan rond je het af. Je cloud kan er daarna niet meer bij.</li><li>Iedereen die meekomt ziet in de cloud wat er van hem is overgezet.</li><li>Prullenbak, ongewenste mail en concepten komen niet mee.</li></ul>`);
  const GOOGLE = vouw("En Google Workspace?", `<p>Een heel bedrijf in één keer kan bij Google nog niet. Google vraagt daar technische stappen voor en een dure keuring per jaar.</p><p>Per persoon kan het wel. Kijk bij <a href="#instellingen/vandaan">Waar kom je vandaan?</a>.</p>`);
  const eigen = () => vouw("Zelf aanmelden bij Microsoft", `<p class="muted">Voor wie de computers van het bedrijf beheert. Met deze stappen kan het ook zonder de knop van je aanbieder.</p>
    <ol class="howto"><li>Open <a href="${ENTRA}" target="_blank" rel="noopener noreferrer">Microsoft Entra</a> en maak bij App-registraties een nieuwe registratie met de naam Eigen Cloud, alleen voor je eigen organisatie.</li><li>Voeg bij API-machtigingen voor Microsoft Graph deze toepassingsmachtigingen toe, en geef daarna beheerderstoestemming: ${data.rechten.map((r) => `<code>${esc(r)}</code>`).join(", ")}.</li><li>Maak bij Certificaten en geheimen een nieuw clientgeheim. Zes maanden is lang genoeg.</li></ol>
    <form class="form" data-eigen><label>Map-ID (tenant)<input name="tenant" required maxlength="80" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="Bijvoorbeeld 1a2b3c4d-…"></label><label>Toepassings-ID (client)<input name="id" required maxlength="80" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="Bijvoorbeeld 1a2b3c4d-…"></label><label>Waarde van het geheim<input name="geheim" type="password" required maxlength="400" autocomplete="off"></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Koppelen</button></div></form>`);
  const inlogKnop = (tekst) => `<div class="row-actions"><button type="button" class="primary" data-inloggen>${icoon("extern")}${tekst}</button></div>`;
  const opnieuw = () => (data.via ? inlogKnop("Opnieuw akkoord geven") : eigen());

  function begin() {
    const s = data.stand, klaar = s?.stand === "klaar" ? `<p class="note">${esc(s.naam)} is overgezet: ${[mensen(s.mensen.klaar), mails(s.mail.hier), files(s.bestanden.hier)].join(", ")}. Haal de app Eigen Cloud nu ook weg bij <a href="${ENTRA}" target="_blank" rel="noopener noreferrer">Microsoft</a>.</p>` : s?.stand === "gestopt" ? `<p class="note">Het overzetten van ${esc(s.naam || "je bedrijf")} is gestopt. Wat er al was staat hier nog. Begin je opnieuw, dan komt er geen mail dubbel.</p>` : "";
    return `${klaar}${data.via ? `<p>Log in met het account waarmee je Microsoft 365 beheert, en geef toestemming om te lezen.</p>${inlogKnop(s ? "Nog een keer inloggen bij Microsoft" : "Inloggen bij Microsoft")}<p><a href="${esc(data.via.privacy)}" target="_blank" rel="noopener noreferrer">Zo gaan we om met de gegevens van je bedrijf</a></p>` : '<p class="note">Inloggen met één knop kan nog niet in jouw cloud. Eigen Cloud moet daarvoor eerst zijn aangemeld bij Microsoft.</p>'}${HOE}${GOOGLE}${eigen()}`;
  }
  const kiesRijen = (s) => `<ul class="meer-group">${rij('data-open="mensen"', "personen", "Wie komt er mee", s.mensen.mis ? `Bij ${mensen(s.mensen.mis)} lukt iets niet` : `${nf(s.mensen.mee)} van ${mensen(s.mensen.alle)}`, s.mensen.mis)}${s.schijven.alle ? rij('data-open="schijven"', "map", "Gedeelde schijven", s.schijven.mee ? `${nf(s.schijven.mee)} van ${schijven(s.schijven.alle)}` : `Nog niets gekozen van ${schijven(s.schijven.alle)}`) : ""}${rij('data-open="delen"', "lijst", "Wat komt er mee", watMee(s))}</ul>
    ${s.mist.length ? `<p class="note">Microsoft gaf geen toestemming voor: ${s.mist.map((m) => esc(MIST[m])).join(", ")}. Dat komt nu niet mee.</p>` : ""}`;
  const watMee = (s) => { const l = Object.keys(DEEL).filter((d) => s.kan[d]); return `${l.length === 5 ? "Alles" : l.map((d) => DEEL[d]).join(", ") || "Niets"}${s.kan.mail && s.delen.vanaf ? `, mail vanaf ${dag(Date.parse(s.delen.vanaf))}` : ""}`; };
  function loopt(s) {
    const nog = [s.mail.nog && mails(s.mail.nog), s.bestanden.nog && files(s.bestanden.nog)].filter(Boolean), wacht = s.mensen.wacht + s.schijven.wacht, bij = s.binnen && !nog.length && !s.uitzonderingen;
    return `<p role="status">${s.uitzonderingen ? "Controleer de uitzonderingen voordat je afrondt." : bij ? "Alles is binnen. Je cloud houdt het bij tot je het afrondt." : nog.length ? `Bezig met ophalen. Nog ${nog.join(" en ")}.` : "Bezig met kijken wat er moet komen."}</p><p class="muted">Hier staan nu ${mails(s.mail.hier)} en ${files(s.bestanden.hier)}.${s.mail.mis ? s.mail.mis === 1 ? " Bij 1 mail lukt het steeds niet." : ` Bij ${nf(s.mail.mis)} mails lukt het steeds niet.` : ""}</p>${kiesRijen(s)}
      ${wacht ? `<p>${wacht === 1 ? "1 gekozen persoon of schijf doet nog niet mee." : `${nf(wacht)} gekozen mensen en schijven doen nog niet mee.`}</p>` : ""}<div class="row-actions">${wacht ? '<button type="button" class="primary" data-begin>Ook overzetten</button>' : ""}<button type="button" class="${bij && !wacht ? "primary" : "ghost"}" data-afronden>Afronden</button><button type="button" class="ghost" data-nu>Nu kijken</button></div>
      ${vouw("Tot wanneer, en stoppen", `<p>Je cloud mag tot ${dag(s.tot)} lezen. Daarna rondt het vanzelf af.</p><div class="row-actions"><button type="button" class="ghost" data-langer>Verlengen met 90 dagen</button><button type="button" class="ghost danger" data-stop>Meteen stoppen</button></div>`)}
      ${vouw("Wat moet je zelf nog doen?", `<ul class="feature-list"><li>Geef iedereen zijn uitnodiging. Kwijt? Maak een nieuwe bij <a href="#instellingen/gebruikers">Gebruikers</a>.</li><li>Wil je dat mail op je oude adressen voortaan hier binnenkomt? Zet dan je domein over bij <a href="#instellingen/adressen">Domeinen en adressen</a>.</li><li>Rond het pas af als er geen mail meer bij Microsoft binnenkomt.</li><li>Zeg Microsoft 365 pas op als het hier klaar is.</li></ul>`)}`;
  }
  const SCHERM = {
    lezen: () => '<p role="status">Bezig met kijken wie en wat er is. Dat duurt meestal een paar minuten. Je kunt dit scherm gewoon sluiten.</p><div class="row-actions"><button type="button" class="ghost danger" data-stop>Stoppen</button></div>',
    kiezen: (s) => `<p>Er is nog niets opgehaald. Kies eerst wie en wat er meekomt.</p>${kiesRijen(s)}<div class="row-actions"><button type="button" class="primary" data-begin ${s.mensen.mee + s.schijven.mee ? "" : "disabled"}>Overzetten beginnen</button><button type="button" class="ghost" data-proef>Eerst één persoon</button><button type="button" class="ghost danger" data-stop>Stoppen</button></div>${HOE}`,
    loopt,
    afronden: (s) => `<p role="status">Bezig met afronden. Je cloud kijkt overal nog één keer. ${mensen(s.mensen.klaar)} klaar, nog ${nf(s.mensen.bezig + s.schijven.bezig)} te gaan.</p>${kiesRijen(s)}<div class="row-actions"><button type="button" class="ghost" data-toch>Niet langer wachten</button></div>`,
  };
  function verslag(s) {
    if (!s?.gestart) return "";
    const tekst = s.uitzonderingen ? (s.klaar ? "Afgerond met uitzonderingen" : "Er ontbreken gegevens") : "Overstapverslag";
    return `<details${s.uitzonderingen ? " open" : ""}><summary data-teken="map">${tekst}</summary>
      <p>Niet overgezet of niet bijgewerkt · ${mails(s.mail.mis)} · ${files(s.bestanden.mis)}. Onvolledig gecontroleerde bronnen · ${nf(s.bronnenMis ?? 0)}.</p>
      <p>Controleer ook je keuze, de toestemmingen en de ontvangst van nieuwe mail voordat je de oude dienst opzegt.</p>
      <button type="button" class="ghost" data-verslag>Verslag downloaden</button>
      ${s.uitzonderingen && !s.klaar ? '<button type="button" class="ghost" data-nu>Opnieuw proberen</button>' : ""}</details>`;
  }
  function teken() {
    const s = data.stand, bezig = s && SCHERM[s.stand];
    root.innerHTML = `<header class="sec-head"><h2>${bezig && s.naam ? `${esc(s.naam)} overzetten` : TITEL}</h2><p class="muted">Mail, agenda's, contacten, taken en bestanden van je hele bedrijf, in één keer uit Microsoft 365. Daar verandert er niets.</p></header>
      ${data.reden ? `<p class="note">${esc(data.reden)}</p>` : ""}${bezig && s.fout ? `<p class="note">${esc(s.fout)}</p>${s.opnieuw ? `${opnieuw()}<div class="row-actions"><button type="button" class="ghost" data-nu>Opnieuw proberen</button></div>` : ""}` : ""}${verslag(s)}${data.reden ? "" : bezig ? bezig(s) : begin()}<p class="error" role="alert" data-mis></p>`;
  }
  /** Loopt het nog? Dan kijkt het scherm vanzelf mee. Een open blok en wat iemand typt blijven staan. */
  const kijkMee = houdBij("bedrijfover", async () => { await laad(); const s = data.stand; return ["lezen", "afronden"].includes(s?.stand) || (s?.stand === "loopt" && !s.binnen); });
  function neem(d) { const nu = JSON.stringify(d); data = d; if (nu === vorige) return; const open = [...root.querySelectorAll("details[open] > summary")].map((x) => x.textContent); if (root.querySelector("form")?.contains(document.activeElement)) return; vorige = nu; teken(); for (const x of root.querySelectorAll("details > summary")) if (open.includes(x.textContent)) x.parentElement.open = true; }
  const laad = async () => neem(await api("/api/bedrijfover"));
  async function doe(pad, body = {}, method = "POST") { const d = await api(`/api/bedrijfover/${pad}`, { method, body }), { nieuw, ...stand } = d; neem(stand); kijkMee(); return nieuw; }
  async function knop(b, werk) { b.disabled = true; try { await werk(); } catch (e) { const mis = root.querySelector("[data-mis]"); if (mis) mis.textContent = e.message; else melding(e.message); } finally { b.disabled = false; } }

  // ───────── Vensters ─────────
  const kop = (titel, terug) => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-terug aria-label="Terug">${icoon("links")}</button>` : ""}<h2 class="grow">${esc(titel)}</h2><button type="button" class="ghost icoonknop" data-sluit aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const open = (html) => { dlg.innerHTML = html; if (!dlg.open) { dlg.showModal(); metTerugknop(dlg); } };
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-sluit]")) dlg.close(); });
  async function bewaar(werk) {
    const knoppen = [...dlg.querySelectorAll("button")]; knoppen.forEach((b) => { b.disabled = true; }); const mis = $(".error"); if (mis) mis.textContent = "";
    try { await werk(); } catch (e) { if (dlg.open && $(".error")) $(".error").textContent = e.message; else melding(e.message); } finally { knoppen.forEach((b) => { b.disabled = false; }); }
  }
  async function inloggen() {
    const { adres } = await api("/api/bedrijfover/aanmelden", { method: "POST", body: {} });
    open(`${kop("Akkoord van de beheerder van je bedrijf")}<ol class="howto"><li>Log bij Microsoft in met het account waarmee je Microsoft 365 beheert.</li><li>Kijk of het adres van je cloud klopt, en geef toestemming.</li><li>Vul de code die je daarna ziet hier in.</li></ol><div class="row-actions"><a class="btn primary" href="${esc(adres)}" target="_blank" rel="noopener noreferrer">${icoon("extern")}Naar Microsoft</a></div>
      <form class="form"><label>Code<input name="code" inputmode="numeric" maxlength="9" autocomplete="off" required></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Verder</button></div></form>`);
    $("form").onsubmit = (e) => { e.preventDefault(); void bewaar(async () => { await doe("code", { code: e.target.elements.code.value }); dlg.close(); }); };
  }
  /** Een lijst per blad, met zoeken. `regel` maakt een rij, `tik` doet iets met de gekozen rij. */
  function lijst(soort, titel, boven, regel, tik, filter = "") {
    const per = phoneScreen() ? 7 : 12; let blad = 0, zoek = "", beurt = 0, rijen = [];
    open(`${kop(titel)}${boven}<input type="search" placeholder="Zoeken" aria-label="Zoeken"><p class="error" role="alert"></p><ul class="feature-list bedrijf-lijst"></ul><div class="row" data-blad hidden><button type="button" class="ghost" data-vorige>Vorige</button><span class="grow"></span><button type="button" class="ghost" data-volgende>Volgende</button></div>`);
    async function haal() {
      const mijnBeurt = ++beurt, r = await api(`/api/bedrijfover/${soort}?${new URLSearchParams({ zoek, blad, per, alleen: filter })}`); if (mijnBeurt !== beurt || !$(".bedrijf-lijst")) return;
      rijen = r[soort]; $(".bedrijf-lijst").innerHTML = rijen.map((x, i) => regel(x, i, r)).join("") || `<li class="muted">Niets gevonden.</li>`; $("[data-blad]").hidden = !blad && !r.meer; $("[data-vorige]").disabled = !blad; $("[data-volgende]").disabled = !r.meer; haal.r = r;
    }
    const ververs = () => haal().catch((e) => { const mis = $(".error"); if (mis) mis.textContent = e.message; });
    $("input[type=search]").oninput = (e) => { zoek = e.target.value; blad = 0; void ververs(); }; $("[data-vorige]").onclick = () => { blad--; void ververs(); }; $("[data-volgende]").onclick = () => { blad++; void ververs(); };
    $(".bedrijf-lijst").onchange = (e) => { const i = e.target.closest("[data-mee]")?.dataset.mee; if (i !== undefined) void bewaar(async () => { try { await tik.mee(rijen[i], e.target.checked, haal.r); } finally { await haal(); } }); };
    $(".bedrijf-lijst").onclick = (e) => { const i = e.target.closest("[data-meer]")?.dataset.meer; if (i !== undefined) tik.open(rijen[i], haal.r); };
    dlg.querySelectorAll("[data-alles]").forEach((b) => { b.onclick = () => void bewaar(async () => { await doe("kies", { alles: { [soort]: b.dataset.alles === "1" } }, "PUT"); await haal(); }); });
    void ververs();
  }
  const kanKiezen = () => ["kiezen", "loopt"].includes(data.stand?.stand), alles = () => (kanKiezen() ? '<div class="row-actions"><button type="button" class="ghost" data-alles="1">Iedereen</button><button type="button" class="ghost" data-alles="0">Niemand</button></div>' : "");
  /** Een vinkje om iets mee te laten komen; een tik op de naam geeft meer keuze. Wat al meedoet staat vast. */
  const vinkRij = (x, i, sub, fout) => { const vast = x.stand || !kanKiezen(), tekst = `${esc(x.naam)}<small${fout ? ' class="error"' : ""}>${esc(sub)}</small>`;
    return `<li>${vast ? `<span class="grow">${tekst}</span>` : `<input type="checkbox" data-mee="${i}" ${x.doel === "niet" ? "" : "checked"} aria-label="${esc(x.naam)}"><button type="button" class="link grow" data-meer="${i}"><span>${tekst}</span>${icoon("rechts", "chev")}</button>`}</li>`; };
  const telt = (x) => [x.mail && (x.mail.hier || x.mail.nog) && `${mails(x.mail.hier)}${x.mail.nog ? `, nog ${nf(x.mail.nog)}` : ""}`, x.bestanden && `${files(x.bestanden.hier)}${x.bestanden.nog ? `, nog ${nf(x.bestanden.nog)}` : ""}`].filter(Boolean).join(" · ");
  const mensSub = (m) => (m.stand ? m.fout || [m.stand === "klaar" ? "Klaar" : m.leest ? "Bezig met kijken" : "", telt(m)].filter(Boolean).join(" · ") || "Komt eraan"
    : m.doel === "nieuw" ? `Krijgt ${m.lokaal}@${data.domein}` : m.doel === "postvak" ? `Gedeeld postvak ${m.lokaal}@${data.domein}` : m.doel === "bestaand" ? `Komt bij ${m.hier?.naam ?? "iemand die hier niet meer is"}` : `${m.adres}. ${m.uit ? "Kan daar niet inloggen: een gedeeld postvak of een oud-collega." : "Komt niet mee."}`);
  const mensenLijst = (filter = "") => lijst("mensen", "Wie komt er mee", alles(), (m, i) => vinkRij(m, i, mensSub(m), m.fout), {
    mee: (m, ja) => doe("kies", { mensen: [{ id: m.id, doel: !ja ? "niet" : m.hier ? "bestaand" : m.uit ? "postvak" : "nieuw" }] }, "PUT"), open: mensKeuze }, filter);
  function mensKeuze(m, { wie }) {
    const keuze = (w, naam, uitleg) => `<label class="check"><input type="radio" name="doel" value="${w}" ${m.doel === w ? "checked" : ""}><span>${naam}<br><small>${uitleg}</small></span></label>`, passend = m.hier?.id ?? wie[0]?.id;
    open(`${kop(m.naam, true)}<p class="muted">${esc(m.adres)}</p><form class="form"><fieldset><legend>Waar komt dit terecht?</legend>${keuze("nieuw", "Een nieuw account", "Je krijgt een uitnodiging om door te geven.")}${keuze("bestaand", "Bij iemand die hier al is", "Mail en bestanden komen bij die persoon erbij.")}${keuze("postvak", "Een gedeeld postvak", "Zoals info of verkoop. Alleen de mail komt mee. Eerst kun jij er alleen bij.")}${keuze("niet", "Komt niet mee", "Er wordt niets opgehaald.")}</fieldset>
      <label data-bij="nieuw postvak">Adres hier, voor @${esc(data.domein)}<input name="lokaal" maxlength="64" autocapitalize="off" spellcheck="false" value="${esc(m.lokaal)}"></label><label data-bij="bestaand">Van wie is dit hier?<select name="wie">${wie.map((w) => `<option value="${w.id}" ${w.id === passend ? "selected" : ""}>${esc(w.naam)}${w.adres ? ` (${esc(w.adres)})` : ""}</option>`).join("")}</select></label>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    const f = $("form"), zet = () => dlg.querySelectorAll("[data-bij]").forEach((x) => { x.hidden = !x.dataset.bij.split(" ").includes(f.doel.value); }); f.onchange = zet; zet(); $("[data-terug]").onclick = () => mensenLijst();
    f.onsubmit = (e) => { e.preventDefault(); void bewaar(async () => { await doe("kies", { mensen: [{ id: m.id, doel: f.doel.value, lokaal: f.lokaal.value, ...(f.doel.value === "bestaand" ? { wie: Number(f.wie.value) } : {}) }] }, "PUT"); mensenLijst(); }); };
  }
  const schijfSub = (s) => (s.stand ? s.fout || [s.stand === "klaar" ? "Klaar" : "", telt(s)].filter(Boolean).join(" · ") || "Komt eraan" : s.doel === "groep" ? `In de groep ${s.groep}` : s.doel === "nieuw" ? (s.leden ? `Nieuwe groep, met wie er daar bij kon (${nf(s.leden)})` : "Nieuwe groep, eerst alleen met jou erin") : "Komt niet mee");
  const schijvenLijst = () => lijst("schijven", "Gedeelde schijven", `<p class="muted">Een gedeelde schijf wordt hier een groep met een eigen map.</p>${alles().replace("Iedereen", "Alles").replace("Niemand", "Niets")}`, (s, i) => vinkRij(s, i, schijfSub(s), s.fout), { mee: (s, ja) => doe("kies", { schijven: [{ id: s.id, doel: ja ? "nieuw" : "niet" }] }, "PUT"), open: schijfKeuze });
  function schijfKeuze(s, { groepen }) {
    open(`${kop(s.naam, true)}<form class="form"><label>Waar komt dit terecht?<select name="doel"><option value="nieuw" ${s.doel === "nieuw" ? "selected" : ""}>In een nieuwe groep</option>${groepen.map((g) => `<option value="${g.id}" ${s.doel === "groep" && s.groepId === g.id ? "selected" : ""}>In de groep ${esc(g.naam)}</option>`).join("")}<option value="niet" ${s.doel === "niet" ? "selected" : ""}>Komt niet mee</option></select></label>
      <p class="muted">${s.leden ? "In een nieuwe groep zitten de mensen die er daar bij konden en ook meekomen." : "We konden niet zien wie er daar bij kan. In een nieuwe groep zit je eerst alleen; daarna voeg je zelf mensen toe."}</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    $("[data-terug]").onclick = () => schijvenLijst();
    $("form").onsubmit = (e) => { e.preventDefault(); const w = e.target.doel.value; void bewaar(async () => { await doe("kies", { schijven: [{ id: s.id, ...(w === "nieuw" || w === "niet" ? { doel: w } : { doel: "groep", groep: Number(w) }) }] }, "PUT"); schijvenLijst(); }); };
  }
  function delenKeuze() {
    const { delen: d, mist } = data.stand;
    open(`${kop("Wat komt er mee")}<form class="form"><fieldset><legend>Van iedereen die meekomt</legend>${Object.entries(DEEL).map(([id, naam]) => `<label class="check"><input type="checkbox" name="${id}" ${d[id] ? "checked" : ""}><span>${esc(naam)}${mist.includes(id) ? "<br><small>Microsoft gaf hier geen toestemming voor.</small>" : ""}</span></label>`).join("")}</fieldset>
      <div data-periode></div><small>Oudere mail blijft bij Microsoft staan.</small>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    const mail = periodeKeuze($("[data-periode]"), { label: "Hoe ver terug voor mail", periode: d.vanaf ?? "alles", since: data.stand.stand === "loopt" ? (d.vanaf ? Date.parse(d.vanaf) : null) : undefined });
    $("form").onsubmit = (e) => { e.preventDefault(); let vanaf; try { vanaf = mail.vanaf(); } catch (err) { $("form > .error").textContent = err.message; return; }
      const f = e.target.elements, nu = { ...Object.fromEntries(Object.keys(DEEL).map((id) => [id, f[id].checked])), vanaf };
      if (data.stand.stand === "loopt" && d.agenda && !nu.agenda && !confirm("De agenda's die al hier zijn, gaan dan weer weg. Doorgaan?")) return;
      void bewaar(async () => { await doe("kies", { delen: nu }, "PUT"); dlg.close(); }); };
  }
  async function beginnen(proef) { const nieuw = await doe("begin", proef ? { proef } : {}); if (dlg.open) dlg.close(); if (nieuw?.length) delen.mensenveel.links(nieuw); }
  const proefLijst = () => lijst("mensen", "Eerst één persoon", '<p class="muted">Kies wie je wilt proberen, bijvoorbeeld jezelf. De rest wacht.</p>', (m, i) => `<li><button type="button" class="link grow" data-meer="${i}"><span>${esc(m.naam)}<small>${esc(mensSub(m))}</small></span>${icoon("rechts", "chev")}</button></li>`, { open: (m) => void bewaar(() => beginnen(m.id)) }, "mee");

  const VENSTER = { mensen: () => mensenLijst(), schijven: schijvenLijst, delen: delenKeuze };
  root.addEventListener("submit", (e) => { if (!e.target.matches("[data-eigen]")) return; e.preventDefault(); const f = e.target, b = f.querySelector("button"); b.disabled = true; f.querySelector(".error").textContent = "";
    const v = Object.fromEntries(["tenant", "id", "geheim"].map((n) => [n, f.elements[n].value])); document.activeElement?.blur(); doe("eigen", v).catch((err) => { f.querySelector(".error").textContent = err.message; }).finally(() => { b.disabled = false; }); });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return; const heeft = (n) => n in b.dataset, s = data.stand;
    if (heeft("verslag")) {
      const a = document.createElement("a");
      a.download = "overstap.json";
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...s, fout: undefined, op: new Date().toISOString() }, null, 2)], { type: "application/json" }));
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return;
    }
    if (heeft("open")) return VENSTER[b.dataset.open]();
    if (heeft("inloggen")) return void knop(b, inloggen); if (heeft("proef")) return proefLijst(); if (heeft("nu")) return void knop(b, () => doe("nu")); if (heeft("langer")) return void knop(b, () => doe("langer"));
    if (heeft("begin") && confirm(`${[s.mensen.wacht && mensen(s.mensen.wacht), s.schijven.wacht && schijven(s.schijven.wacht)].filter(Boolean).join(" en ")} overzetten? Iedereen die meekomt krijgt dat hier te zien.`)) return void knop(b, () => beginnen());
    if (heeft("afronden") && confirm(`${s.uitzonderingen ? "Er zijn uitzonderingen. Wil je toch doorgaan? " : s.binnen ? "" : "Nog niet alles is binnen. "}Afronden? Je cloud kijkt overal nog één keer en kan daarna niet meer bij Microsoft 365. Nieuwe mail daar komt dan niet meer mee.`)) return void knop(b, () => doe("afronden", { gezien: !!s.uitzonderingen }));
    if (heeft("toch") && confirm("Niet langer wachten? Wat nog niet is opgehaald komt dan niet meer mee.")) return void knop(b, () => doe("afronden", { toch: true }));
    if (heeft("stop") && confirm("Stoppen? Wat al is opgehaald blijft hier staan. Je cloud kan daarna niet meer bij Microsoft 365.")) return void knop(b, () => doe("stop"));
  });

  // ───────── Voor ieder die meekwam ─────────
  function tekenMijn({ van }) {
    mijn.innerHTML = `<header class="sec-head"><h2>Wat is overgezet</h2><p class="muted">De eigenaar van je cloud zet je mail en bestanden van je oude werkplek voor je over. Daar verandert er niets.</p></header>${van.map((v) => `<h3 data-teken="persoon">${esc(v.adres)}</h3><p role="status">${v.stand === "klaar" ? `Klaar sinds ${dag(v.klaar)}. Nieuwe mail op je oude adres komt niet meer vanzelf mee.` : v.mail.nog || v.bestanden?.nog ? `Bezig met ophalen. Nog ${[v.mail.nog && mails(v.mail.nog), v.bestanden?.nog && files(v.bestanden.nog)].filter(Boolean).join(" en ")}.` : "Kijk of alles klopt. Wat er nog bij komt volgt vanzelf."}</p>
      <ul class="meer-group">${[v.delen.mail && ["mail", "mail", "Mail", mails(v.mail.hier)], v.bestanden && ["bestanden", "map", "Bestanden", `${files(v.bestanden.hier)}, in de map OneDrive`], v.delen.agenda && ["agenda", "agenda", "Agenda's", v.agendas ? "Staan bij je andere agenda's" : ""], v.delen.contacten && ["contacten", "contacten", "Contacten", ""]].filter(Boolean).map(([naar, i, naam, sub]) => `<li><a class="meer-row" href="#${naar}">${icoon(i)}<span class="grow">${naam}${sub ? `<small>${sub}</small>` : ""}</span>${icoon("rechts", "chev")}</a></li>`).join("")}</ul>`).join("") || "<p>Er is niets voor je overgezet.</p>"}
      ${van.length ? vouw("Mis je iets?", '<ul class="feature-list"><li>Je eigen mappen zijn labels geworden. Je vindt die mail in Archief.</li><li>Prullenbak, ongewenste mail en concepten komen niet mee.</li><li>De nieuwste mail komt het eerst. Oudere mail volgt.</li><li>Klopt er iets niet, vraag het dan de eigenaar van deze cloud.</li></ul>') : ""}`;
  }
  const kijkMijn = houdBij("overgezet", async () => { const r = await api("/api/bedrijfover/mij"); tekenMijn(r); return r.van.some((v) => v.mail.nog || v.bestanden?.nog); });
  return { async show(naam) {
    const waar = naam === "bedrijfover" ? root : naam === "overgezet" ? mijn : null; if (!waar) return;
    try { if (waar === mijn) { tekenMijn(await api("/api/bedrijfover/mij")); kijkMijn(); } else { vorige = ""; await laad(); kijkMee(); } } catch (e) { waar.innerHTML = `<h2>${waar === mijn ? "Wat is overgezet" : TITEL}</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => void d.show(naam) };
