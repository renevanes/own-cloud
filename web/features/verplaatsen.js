/**
 * Dingen naar een andere omgeving brengen (src/omgevingen/breng.ts): vanaf het ding zelf met één tik, of een heleboel tegelijk in het
 * venster Verplaatsen. Een heel postvak, een agenda of een takenlijst gaat in één keer, met alles wat er later bij komt. Terugzetten kan
 * meteen met de knop in de melding, en later bij Omgevingen.
 *
 * Voor een scherm: `knop()` geeft het knopje, `kies` opent het venster voor één ding of een paar, `mail` doet dat voor berichten en
 * `postvak` voor een heel postvak.
 */
import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { melding } from "./melding.js";

const SOORT = { bericht: "Mail", afspraak: "Afspraken", taak: "Taken", contact: "Contacten", notitie: "Notities", bestand: "Bestanden en mappen", foto: "Foto's", album: "Albums" };
const BEELD = { bericht: "mail", afspraak: "agenda", taak: "taken", contact: "contacten", notitie: "notitie", bestand: "map", foto: "foto", album: "foto" };
/** Wat in zijn geheel kan. Een map en een album staan ook tussen de losse dingen; de andere kent de server als geheel (src/omgevingen/geheel.ts). */
const HEEL = { postvak: "Postvakken", agenda: "Agenda's", takenlijst: "Takenlijsten", adresboek: "Adresboeken", bestand: "Mappen", album: "Albums", elders: "In een andere cloud of dienst", groep: "Groepen", wiki: "Wikiruimtes" };
const EEN = { agenda: "Agenda", takenlijst: "Takenlijst", adresboek: "Adresboek", bestand: "Map", album: "Album", elders: "Andere cloud of dienst", groep: "Groep", wiki: "Wikiruimte" };
const HEEL_BEELD = { postvak: "mail", agenda: "agenda", takenlijst: "taken", adresboek: "contacten", bestand: "map", album: "foto", elders: "wolk", groep: "personen", wiki: "wiki" };
/** Wat je ook kunt kopiëren. Een mail, foto of album blijft er één: je ziet hem alleen ergens anders. */
const KOPIE = new Set(["afspraak", "taak", "contact", "notitie", "bestand"]);
/** Waar het in komt, en wat er gebeurt als er in die omgeving nog geen is. */
const PLEK = { afspraak: "agenda", taak: "takenlijst", contact: "adresboek", bestand: "bestand" };
const KOMT = { afspraak: "Krijgt daar een nieuwe agenda", taak: "Krijgt daar een nieuwe lijst", contact: "Krijgt daar een nieuw adresboek" };
const UITLEG = { bericht: "Het hele gesprek gaat mee, ook nieuwe antwoorden. De mail blijft in hetzelfde postvak.", album: "Je eigen foto's uit dit album gaan mee.", map: "Alles in de map gaat mee.", reeks: "De hele reeks gaat mee.",
  postvak: "Alle mail gaat mee, ook wat er nog bij komt. Je adres blijft hetzelfde.", agenda: "Alle afspraken gaan mee, ook nieuwe.", takenlijst: "Alle taken gaan mee, ook nieuwe.", adresboek: "Alle contacten gaan mee, ook nieuwe.", groep: "Alles van deze groep gaat mee.", wiki: "Alle pagina's gaan mee, ook nieuwe." };
const TIJD = { "": "Altijd", maand: "Laatste 30 dagen", jaar: "Dit jaar", vorig: "Vorig jaar", ouder: "Ouder dan vorig jaar", zelf: "Zelf kiezen" };
/** Bij deze aanbieders heeft iedereen een adres: dan zegt het deel na het apenstaartje niets over een bedrijf. */
const IEDEREEN = /^(gmail|googlemail|outlook|hotmail|live|msn|icloud|me|mac|yahoo|proton|protonmail|pm|gmx|aol|ziggo|kpnmail|kpnplanet|planet|hetnet|home|xs4all|casema|upcmail|chello|telfort|tele2|solcon|zonnet|quicknet|online|caiway|zeelandnet)\.[a-z.]+$/;
const ADRES = /^[^\s@,;<>"]*@[^\s@,;<>"]+\.[^\s@,;<>".]{2,}$/, PER = 50, MAX_KOPIE = 1000, DAG = 864e5;

function maak({ api, esc, me, lijst: mailLijst }, delen) {
  const dialog = document.createElement("dialog"); dialog.id = "verplaatsDlg"; dialog.className = "dlg omg-dlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), omg = () => delen.omgevingen;
  const kop = (titel, terug) => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-terug aria-label="Terug">${icoon("links")}</button>` : ""}<h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-sluit aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  function venster(html, terug) {
    dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); dialog.scrollTop = 0;
    const t = $("[data-terug]"); if (t) t.onclick = terug;
  }
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-sluit]")) dialog.close(); });
  const mislukt = (err) => { const p = $(".error"); if (dialog.open && p) p.textContent = err.message; else melding(err.message); };
  const getal = (n) => Number(n).toLocaleString("nl-NL");
  const NAAM = { ...HEEL, ...SOORT }, telling = (t) => Object.keys(NAAM).filter((s) => t[s]).map((s) => `${NAAM[s]}: ${getal(t[s])}`).join(", ");

  // ───────── Doen en terugzetten ─────────

  async function terug(id, klaar) {
    const d = await api(`/api/omgevingen/verplaatst/${id}/terug`, { method: "POST", body: {} }); await omg().neem(d); await klaar?.(null);
    const { terug: n, blijft } = d.verplaatst;
    melding(!blijft ? "Alles staat weer waar het stond" : n ? `Teruggezet. Wat je daarna zelf nog wijzigde, bleef staan: ${getal(blijft)}.` : "Dit heb je daarna zelf nog gewijzigd. Daarom blijft het zo.");
  }
  async function breng(naar, body, klaar) {
    const d = await api(`/api/omgevingen/${naar.id}/breng`, { method: "POST", body }), { id, aantal, over, mis, naam } = d.verplaatst, n = Object.values(aantal).reduce((a, b) => a + b, 0);
    if (!n && over.length) throw new Error(over[0].reden);
    dialog.close(); await omg().neem(d); await klaar?.(naar);
    const wat = !n ? `Dit stond al in ${naar.naam}` : naam && Object.keys(aantal).some((s) => !(s in SOORT)) ? `${naam} staat nu in ${naar.naam}` : body.kopie ? (n === 1 ? `Kopie gemaakt in ${naar.naam}` : `${getal(n)} kopieën gemaakt in ${naar.naam}`) : n === 1 ? `Verplaatst naar ${naar.naam}` : `${getal(n)} verplaatst naar ${naar.naam}`;
    const niet = over.reduce((a, x) => a + x.aantal, 0), regel = mis ?? (niet ? `Niet gelukt bij ${getal(niet)}: ${over[0].reden}` : "");
    melding(regel ? `${wat}. ${regel}` : wat, id ? () => terug(id, klaar) : undefined, niet || mis ? 15_000 : undefined);
  }
  /** Eén tegelijk: een tweede tik doet niets zolang de eerste bezig is. */
  let bezig = false;
  async function doe(werk) {
    if (bezig) return; bezig = true; dialog.setAttribute("aria-busy", "true"); const p = $(".error"); if (p) p.textContent = "";
    try { await werk(); } catch (err) { mislukt(err); } finally { bezig = false; dialog.removeAttribute("aria-busy"); }
  }

  // ───────── Waar het in komt ─────────

  const thuis = (o, soort) => omg().dingen(PLEK[soort]).find((d) => d.nieuw && d.omgeving === o.id);
  const inPlek = (soort, d) => { const naam = omg().naamVan(PLEK[soort], d); return d.gedeeld ? `Komt in ${naam}, dat je met anderen deelt` : `Komt in ${naam}`; };
  function komtIn(o, soort) { if (!KOMT[soort]) return ""; const d = thuis(o, soort); return d ? inPlek(soort, d) : KOMT[soort]; }
  /** Alles waar het in kan: je eigen agenda's, lijsten, adresboeken of mappen, en wat een ander met je deelt om samen te wijzigen. */
  const plekken = (o, soort) => omg().dingen(PLEK[soort]).filter((d) => d.omgeving === o.id && (soort === "bestand" ? d.eigenaar === me()?.id : d.nieuw));
  const plekOpties = (o, soort, waarde = (d) => d.id) => plekken(o, soort).map((d) => { const naam = omg().naamVan(PLEK[soort], d); return `<option value="${esc(waarde(d))}">${esc(d.gedeeld ? `${naam} (gedeeld)` : naam)}</option>`; }).join("");

  // ───────── Eén ding, of een paar ─────────

  /**
   * `nu`: de omgeving waar het nu hoort, als dat er één is. `vast`: van een ander, dan kan alleen een kopie. `uitleg`: "map" of "reeks".
   * `adressen`: van wie de mail is, om nieuwe mail voortaan ook hierheen te brengen. `klaar(naar)`: na het verplaatsen, en met null na het terugzetten.
   * `form`: het formulier waar het in open staat. `vak`: het postvak waar deze mail in zit, dat ook in zijn geheel kan. `apart`: hoeveel gesprekken uit
   * dit postvak iemand zelf ergens anders zette. `terug`: het venster waar je vandaan komt.
   */
  function kies(soort, wat, { naam, nu = null, vast = false, uitleg, adressen = [], klaar, form, vak, apart = 0, terug } = {}) {
    if (form && getypt.has(form)) return venster(`${kop(naam)}<p>Sla eerst op wat je wijzigde. Daarna kun je het verplaatsen.</p>`);
    const ids = [wat].flat(); if (!(soort in SOORT)) nu ??= omg().van(soort, ids[0])?.id;
    const tekst = UITLEG[uitleg ?? soort], kan = KOPIE.has(soort) && ids.length <= MAX_KOPIE;
    const kopie = () => vast || !!$("[name=kopie]")?.checked, voortaan = () => $("[name=voortaan]")?.value;
    const stuur = (naar, plek) => { const k = kopie(), v = voortaan(); return doe(() => breng(naar, { keuze: [{ soort, ids }], ...(plek ? { plek } : {}), ...(k ? { kopie: true } : {}), ...(v ? { voortaan: v } : {}), ...($("[name=mee]")?.checked ? { mee: true } : {}) }, klaar)); };
    const rij = (o) => { const hier = o.id === nu, sub = komtIn(o, soort); return `<li><button type="button" class="meer-row" data-geen-icoon data-omg="${o.id}" aria-pressed="${hier}">${omg().beeld(o)}<span class="grow">${esc(o.naam)}${sub && !hier ? `<small>${esc(sub)}</small>` : ""}</span>${hier ? icoon("vink") : ""}</button></li>`; };
    const eerste = () => {
      venster(`${kop(naam, !!terug)}<p class="muted">${vast ? "Dit is van een ander. Je kunt er wel een kopie van maken. Waar moet die komen?" : "In welke omgeving hoort dit?"}</p><ul class="files-acts">${omg().lijst().map(rij).join("")}</ul>
        ${tekst ? `<p class="muted">${tekst}</p>` : ""}${kan && !vast ? '<label class="check"><input type="checkbox" name="kopie"><span class="grow">Kopie maken, dit blijft ook staan</span></label>' : ""}${meeVak(apart)}
        ${adressen.length ? `<label>Nieuwe mail<select name="voortaan"><option value="">Alleen dit verplaatsen</option>${adressen.map((a) => `<option value="${esc(a)}">${esc(a.startsWith("@") ? `Voortaan alles van iedereen bij ${a.slice(1)}` : `Voortaan alles van ${a}`)}</option>`).join("")}</select></label>` : ""}
        <p class="error" role="alert"></p>${PLEK[soort] && omg().lijst().some((o) => plekken(o, soort).length > (soort === "bestand" ? 0 : 1)) ? '<div class="row"><button type="button" class="ghost" data-geen-icoon data-plek>Zelf een plek kiezen</button></div>' : ""}${vak ? '<div class="row"><button type="button" class="ghost" data-geen-icoon data-vak>Het hele postvak verplaatsen</button></div>' : ""}`, terug);
      $("ul").onclick = (e) => { const b = e.target.closest("[data-omg]"); if (!b) return; const o = omg().vind(b.dataset.omg); if (o.id === nu && !kopie() && !voortaan() && !$("[name=mee]")?.checked) dialog.close(); else void stuur(o); };
      const p = $("[data-plek]"); if (p) p.onclick = () => plaats(kopie()); const v = $("[data-vak]"); if (v) v.onclick = () => doe(() => postvak(vak, { klaar, terug: eerste }));
    };
    /** Een bepaalde agenda, lijst, map of een bepaald adresboek, uit alle omgevingen. */
    const plaats = (alsKopie) => {
      const groep = omg().lijst().map((o) => { const w = (d) => `${o.id}:${d.id}`, h = plekOpties(o, soort, w); return h && `<optgroup label="${esc(o.naam)}">${h}</optgroup>`; }).join("");
      venster(`${kop(naam, true)}<form><label>Waar moet het in<select name="plek">${groep}</select></label><p class="muted" data-deelt hidden>Dit deel je met anderen. Zij zien het dan ook.</p>${kan && !vast ? `<label class="check"><input type="checkbox" name="kopie" ${alsKopie ? "checked" : ""}><span class="grow">Kopie maken, dit blijft ook staan</span></label>` : ""}
        <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary" data-geen-icoon>${vast ? "Kopie maken" : "Verplaatsen"}</button></div></form>`, eerste);
      const f = $("form"), keuze = () => f.elements.plek.value.split(":").map(Number), bij = () => { const [o, id] = keuze(); $("[data-deelt]").hidden = !plekken({ id: o }, soort).find((d) => d.id === id)?.gedeeld; };
      f.elements.plek.onchange = bij; bij(); f.onsubmit = (e) => { e.preventDefault(); const [o, id] = keuze(); void stuur(omg().vind(o), { [soort]: id }); };
    };
    eerste();
  }

  // ───────── Een heel postvak ─────────

  const meeVak = (n) => (n ? `<label class="check"><input type="checkbox" name="mee"><span class="grow">${esc(n === 1 ? "Ook het ene gesprek dat je zelf ergens anders zette" : `Ook de ${getal(n)} gesprekken die je zelf ergens anders zette`)}</span></label>` : "");
  /** Hoeveel gesprekken uit deze postvakken ergens anders staan. In `naar` telt niet: daar komen ze toch al. */
  const telApart = async (vakken, naar) => (vakken.length ? Object.entries(await api(`/api/omgevingen/apart?postvakken=${vakken.join()}`).catch(() => ({}))).reduce((n, [o, k]) => n + (Number(o) === naar ? 0 : k), 0) : 0);
  const adresVan = (id) => (id === me()?.id ? delen.postvakken.adres() : delen.postvakken.lijst().find((b) => b.id === id)?.address) ?? "";
  const postvak = async (id = me()?.id, { klaar, terug } = {}) => kies("postvak", id, { naam: omg().naamVan("postvak", { id, naam: delen.postvakken.naam(id) }), apart: await telApart([id]), klaar, terug });

  /** Formulieren waarin je iets typte wat nog niet bewaard is. Verplaatsen sluit het venster, en dan was dat weg. */
  const getypt = new WeakSet(); document.addEventListener("input", (e) => { if (e.target.form) getypt.add(e.target.form); }, true);
  /** Het knopje bij een ding, met of zonder tekst; het scherm luistert zelf naar `data-naar`. Zonder tweede omgeving is het er niet. `form`: een formulier dat blijft bestaan en nu met iets anders opent. */
  const knop = (tekst = false, form = null) => (getypt.delete(form), !omg().meer() ? "" : tekst ? `<div><button type="button" class="ghost" data-naar data-geen-icoon>${icoon("wissel")}Naar een andere omgeving</button></div>`
    : `<button type="button" class="ghost icoonknop" data-naar title="Naar een andere omgeving" aria-label="Naar een andere omgeving">${icoon("wissel")}</button>`);
  const hoortIn = (m) => (m.omgeving ? omg().vind(m.omgeving) : null) ?? omg().van("postvak", m.postvak ?? me()?.id);
  /** Bij een open mail: waar hij hoort. Een tik verplaatst het gesprek. */
  const chip = (m) => (omg().meer() && !delen.postvakken.vanAnder(m.postvak) ? `<button type="button" data-act="omgeving" data-geen-icoon aria-label="${esc(`Omgeving: ${hoortIn(m).naam}`)}"><i class="omg-stip" style="background:${esc(hoortIn(m).kleur)}"></i>${esc(hoortIn(m).naam)}</button>` : "");
  function mail(rijen, na) {
    const eigen = me()?.address?.toLowerCase(), van = [...new Set(rijen.map((m) => (m.from_addr ?? "").toLowerCase()))].filter((a) => ADRES.test(a) && a !== eigen), bij = [...new Set(van.map((a) => a.slice(a.lastIndexOf("@"))))];
    const adressen = [...(van.length === 1 ? van : []), ...(bij.length === 1 && !IEDEREEN.test(bij[0].slice(1)) && !eigen?.endsWith(bij[0]) ? bij : [])], waar = [...new Set(rijen.map((m) => hoortIn(m)?.id))], vakken = [...new Set(rijen.map((m) => m.postvak ?? me()?.id))];
    kies("bericht", rijen.map((m) => m.id), { naam: rijen.length === 1 ? rijen[0].subject || "Zonder onderwerp" : `${rijen.length} berichten`, nu: waar.length === 1 ? waar[0] : null, adressen, vak: vakken.length === 1 && !delen.postvakken.vanAnder(vakken[0]) ? vakken[0] : undefined,
      // Hoort het gesprek hier niet meer, dan gaat het dicht; anders laat het zien waar het nu hoort.
      klaar: (naar) => { na?.(); const nu = document.querySelector("#reader [data-act=omgeving]"); if (naar && nu && !omg().open() && rijen.length === 1) nu.outerHTML = chip({ omgeving: naar.id }); else mailLijst.shut(); } });
  }

  // In het venster van een afspraak.
  const bijAfspraak = document.createElement("div"); bijAfspraak.hidden = true; document.querySelector("#eventError").before(bijAfspraak);
  function afspraak(ev, alleenKijken) {
    bijAfspraak.hidden = !ev?.id || !omg().meer(); if (bijAfspraak.hidden) return; bijAfspraak.innerHTML = knop(true, bijAfspraak.closest("form"));
    bijAfspraak.querySelector("button").onclick = () => kies("afspraak", ev.id, { naam: ev.title, nu: omg().van("agenda", ev.calendar_id)?.id, vast: alleenKijken, uitleg: ev.rrule ? "reeks" : undefined, form: bijAfspraak.closest("form"), klaar: (naar) => { if (naar) document.querySelector("#eventDlg").close(); } });
  }

  // ───────── Veel tegelijk ─────────

  /** `los`: losse dingen, met zoeken; anders hele postvakken, agenda's en mappen. `heel`: wat daarvan aangevinkt is, als "postvak:1". */
  const st = { los: false, heel: new Set(), van: 0, naar: 0, q: "", tijd: "", begin: "", eind: "", tel: {}, sel: new Map(), beurt: 0 };
  const dagStart = (s) => new Date(`${s}T00:00:00`).getTime(), jaar = (n) => new Date(new Date().getFullYear() + n, 0, 1).getTime();
  /** Wat er in beeld is, zoals de server het vraagt. */
  function filter() {
    const [van, tot] = { "": [], maand: [Date.now() - Date.now() % 36e5 - 30 * DAG], jaar: [jaar(0)], vorig: [jaar(-1), jaar(0)], ouder: [undefined, jaar(-1)], zelf: [st.begin ? dagStart(st.begin) : undefined, st.eind ? dagStart(st.eind) + DAG : undefined] }[st.tijd];
    return Object.fromEntries(Object.entries({ q: st.q, van, tot }).filter(([, w]) => w));
  }
  const vraag = (erbij = {}) => { const p = new URLSearchParams({ ...filter(), ...erbij }).toString(); return p && `?${p}`; };
  const aantal = (soort) => { const s = st.sel.get(soort); return !s ? 0 : s.alles ? Math.max(0, (st.tel[soort] ?? 0) - s.niet.size) : s.ids.size; };
  const som = () => Object.keys(SOORT).reduce((n, s) => n + aantal(s), 0);
  const keuze = () => Object.keys(SOORT).filter(aantal).map((soort) => { const s = st.sel.get(soort); return s.alles ? { soort, alles: true, niet: [...s.niet] } : { soort, ids: [...s.ids] }; });

  const inHeel = (soort) => omg().dingen(soort).filter((d) => d.omgeving === st.van), sleutel = (soort, d) => `${soort}:${d.id}`, heelIn = (soort) => inHeel(soort).filter((d) => st.heel.has(sleutel(soort, d)));
  /** Tot zoveel staat elk ding zelf in de lijst; daarboven één regel, met een pijl om er zelf uit te kiezen. */
  const PAAR = 3;

  /** `soorten`: wat al aangevinkt staat bij de losse dingen. */
  function open({ van, naar, q = "", soorten = [] } = {}) {
    const l = omg().lijst(); st.van = van ?? omg().open()?.id ?? l[0].id; st.naar = naar ?? l.find((o) => o.id !== st.van).id;
    Object.assign(st, { los: !!q || soorten.length > 0, heel: new Set(), q, tijd: "", tel: {}, sel: new Map(soorten.map((s) => [s, { alles: true, niet: new Set() }])) }); begin();
  }
  function begin() {
    const opties = (nu, zonder) => omg().lijst().filter((o) => o.id !== zonder).map((o) => `<option value="${o.id}" ${o.id === nu ? "selected" : ""}>${esc(o.naam)}</option>`).join("");
    venster(`${kop("Verplaatsen")}<form class="omg-breng"><div class="row"><label>Van<select name="van">${opties(st.van)}</select></label><label>Naar<select name="naar">${opties(st.naar, st.van)}</select></label></div>
      <div class="omg-wat" role="group" aria-label="Wat wil je verplaatsen">${[["", "In zijn geheel"], ["1", "Losse dingen"]].map(([w, n]) => `<button type="button" class="ghost" data-geen-icoon data-los="${w}" aria-pressed="${!!w === st.los}">${n}</button>`).join("")}</div>
      <div class="row" data-zoek><input type="search" name="q" maxlength="200" value="${esc(st.q)}" placeholder="Zoeken, of @bedrijf.nl" aria-label="Zoeken op woord, adres of bedrijf" autocomplete="off"><select name="tijd" aria-label="Uit welke tijd">${Object.entries(TIJD).map(([k, n]) => `<option value="${k}" ${k === st.tijd ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <div class="row" data-dagen><label>Vanaf<input type="date" name="begin" value="${esc(st.begin)}"></label><label>Tot en met<input type="date" name="eind" value="${esc(st.eind)}"></label></div>
      <ul class="omg-soorten" aria-live="polite"></ul><p class="error" role="alert"></p>
      <div class="row"><span class="grow muted" data-som></span><button class="primary" data-geen-icoon>Verder</button></div><div><button type="button" class="link" data-geen-icoon data-heel>Een hele omgeving verplaatsen</button></div></form>`);
    const form = $("form"), f = form.elements; let typt;
    const bij = () => { $("[data-zoek]").hidden = !st.los; $("[data-dagen]").hidden = !st.los || st.tijd !== "zelf"; }; bij();
    // Iets anders in beeld: wat je aanvinkte hoort daar niet meer bij.
    const anders = () => { st.sel.clear(); st.heel.clear(); st.tel = {}; ++st.beurt; laad(); }, laad = () => { if (st.los && !Object.keys(st.tel).length) void haal(); else teken(); };
    $(".omg-wat").onclick = (e) => { const b = e.target.closest("[data-los]"); if (!b || !!b.dataset.los === st.los) return; st.los = !!b.dataset.los; for (const k of $(".omg-wat").children) k.setAttribute("aria-pressed", String(k === b)); bij(); laad(); };
    f.van.onchange = () => { st.van = Number(f.van.value); if (st.naar === st.van) st.naar = omg().lijst().find((o) => o.id !== st.van).id; f.naar.innerHTML = opties(st.naar, st.van); anders(); };
    f.naar.onchange = () => { st.naar = Number(f.naar.value); };
    f.tijd.onchange = () => { st.tijd = f.tijd.value; bij(); anders(); }; for (const n of ["begin", "eind"]) f[n].onchange = () => { st[n] = f[n].value; anders(); };
    f.q.oninput = () => {
      clearTimeout(typt); $(".omg-soorten").inert = f.q.value.trim() !== st.q; // wat er staat hoort bij het vorige woord: nu iets aanvinken zou verloren gaan
       typt = setTimeout(() => { if (f.q.value.trim() !== st.q) { st.q = f.q.value.trim(); anders(); } }, 300);
    };
    $("[data-heel]").onclick = () => { dialog.close(); void omg().verhuis(omg().vind(st.van)); };
    $(".omg-soorten").onclick = (e) => { const b = e.target.closest("[data-bekijk]"); if (b) { if (st.los) void doe(() => bekijk(b.dataset.bekijk)); else bekijkHeel(b.dataset.bekijk); } };
    $(".omg-soorten").onchange = (e) => { const { soort: s, ding } = e.target.dataset; if (ding) st.heel[e.target.checked ? "add" : "delete"](ding); else if (!st.los) for (const d of inHeel(s)) st.heel[e.target.checked ? "add" : "delete"](sleutel(s, d)); else if (e.target.checked) st.sel.set(s, { alles: true, niet: new Set() }); else st.sel.delete(s); teken(); };
    form.onsubmit = (e) => { e.preventDefault(); clearTimeout(typt); if (!st.los) { if (st.heel.size) void doe(verderHeel); return; } if (f.q.value.trim() !== st.q) { st.q = f.q.value.trim(); return anders(); } if (som()) void doe(verder); };
    laad();
  }
  async function haal() {
    const beurt = ++st.beurt; st.tel = {}; teken("Tellen…");
    try { const t = await api(`/api/omgevingen/${st.van}/los/telling${vraag()}`); if (beurt === st.beurt) { st.tel = t; teken(); } } catch (err) { if (beurt === st.beurt) { teken(" "); mislukt(err); } }
  }
  const heelRij = (soort, d, wat = EEN[soort]) => { const sub = soort === "postvak" ? adresVan(d.id) : wat, naam = omg().naamVan(soort, d); return `<li><label class="check"><input type="checkbox" data-ding="${esc(sleutel(soort, d))}" ${st.heel.has(sleutel(soort, d)) ? "checked" : ""}>${icoon(HEEL_BEELD[soort])}<span class="grow">${esc(naam)}${sub && sub !== naam ? `<small>${esc(sub)}</small>` : ""}</span></label></li>`; };
  function tekenHeel(ul) {
    ul.inert = false; const er = Object.keys(HEEL).filter((s) => inHeel(s).length);
    ul.innerHTML = er.map((s) => { const l = inHeel(s), k = heelIn(s).length; return l.length <= PAAR ? l.map((d) => heelRij(s, d)).join("") : `<li><label class="check"><input type="checkbox" data-soort="${s}" ${k === l.length ? "checked" : ""}>${icoon(HEEL_BEELD[s])}<span class="grow">${HEEL[s]}<small>${k && k < l.length ? `${getal(k)} van ${getal(l.length)} gekozen` : getal(l.length)}</small></span></label><button type="button" class="ghost icoonknop" data-bekijk="${s}" title="Zelf kiezen" aria-label="${esc(`Zelf kiezen: ${HEEL[s]}`)}">${icoon("rechts")}</button></li>`; }).join("") || '<li class="muted">Hier staat nog geen postvak, agenda of map.</li>';
    for (const v of ul.querySelectorAll("[data-soort]")) { const s = v.dataset.soort, k = heelIn(s).length; v.indeterminate = k > 0 && k < inHeel(s).length; }
    $("[data-som]").textContent = st.heel.size ? `${getal(st.heel.size)} gekozen` : ""; $("form .primary").disabled = !st.heel.size;
  }
  /** Eén soort met veel erin, zoals je mappen. Alles staat al op het toestel. */
  function bekijkHeel(soort) {
    const l = inHeel(soort); venster(`${kop(HEEL[soort], true)}<label class="check omg-alles"><input type="checkbox" data-alles><span class="grow">${esc(`Alles (${getal(l.length)})`)}</span></label><ul class="omg-soorten">${l.map((d) => heelRij(soort, d, "")).join("")}</ul><div class="row"><span class="grow muted" data-som></span><button type="button" class="primary" data-klaar>Klaar</button></div>`, begin);
    const alles = $("[data-alles]"), ul = $(".omg-soorten"), bij = () => { const n = heelIn(soort).length; alles.checked = n === l.length; alles.indeterminate = n > 0 && n < l.length; $("[data-som]").textContent = n ? `${getal(n)} gekozen` : ""; };
    ul.onchange = (e) => { st.heel[e.target.checked ? "add" : "delete"](e.target.dataset.ding); bij(); };
    alles.onchange = () => { for (const v of ul.querySelectorAll("input")) { v.checked = alles.checked; st.heel[alles.checked ? "add" : "delete"](v.dataset.ding); } bij(); };
    $("[data-klaar]").onclick = begin; bij();
  }
  function teken(leeg = st.q || st.tijd ? "Niets gevonden." : "Hier staat nog niets.") {
    const ul = $(".omg-soorten"); if (!ul) return; if (!st.los) return tekenHeel(ul); ul.inert = $("[name=q]").value.trim() !== st.q; const er = Object.keys(SOORT).filter((s) => st.tel[s]), n = som();
    ul.innerHTML = er.map((s) => { const k = aantal(s), alles = k === st.tel[s]; return `<li><label class="check"><input type="checkbox" data-soort="${s}" ${alles ? "checked" : ""}>${icoon(BEELD[s])}<span class="grow">${SOORT[s]}<small>${k && !alles ? `${getal(k)} van ${getal(st.tel[s])} gekozen` : getal(st.tel[s])}</small></span></label><button type="button" class="ghost icoonknop" data-bekijk="${s}" title="Zelf kiezen" aria-label="${esc(`Zelf kiezen: ${SOORT[s]}`)}">${icoon("rechts")}</button></li>`; }).join("") || `<li class="muted">${leeg}</li>`;
    for (const s of er) ul.querySelector(`[data-soort=${s}]`).indeterminate = aantal(s) > 0 && aantal(s) < st.tel[s];
    $("[data-som]").textContent = n ? `${getal(n)} gekozen` : ""; $("form .primary").disabled = !n;
  }

  const wanneer = (soort, k) => (soort === "taak" ? k.datum && new Date(`${k.datum}T00:00:00`) : k.op && new Date(k.op))?.toLocaleDateString?.("nl-NL", { day: "numeric", month: "short", year: "numeric" });
  /** Eén soort, om er zelf een paar uit te kiezen. */
  async function bekijk(soort) {
    const items = [], sel = () => st.sel.get(soort), totaal = st.tel[soort], beeld = soort === "foto";
    const gekozen = (id) => { const s = sel(); return !!s && (s.alles ? !s.niet.has(id) : s.ids.has(id)); };
    const regel = (k) => { const sub = [k.sub, k.in && `in ${k.in}`, wanneer(soort, k), soort === "bericht" && k.n > 1 && `${k.n} berichten`, soort === "album" && (k.n === 1 ? "1 foto" : `${k.n} foto's`), k.vast && "alleen bekijken"].filter(Boolean).join(" · "), vak = `<input type="checkbox" data-id="${esc(k.id)}" ${gekozen(k.id) ? "checked" : ""}>`;
      return beeld ? `<label class="omg-foto" title="${esc(k.titel)}">${k.beeld ? `<img loading="lazy" src="/api/photos/${Number(k.id)}/thumb" alt="${esc(k.titel)}">` : `<span>${icoon("foto")}</span>`}${vak}</label>`
        : `<label class="check">${vak}<span class="grow"><b>${k.isMap ? icoon("map", "klein") : ""}${esc(k.titel || "Zonder titel")}</b><small>${esc(sub)}</small></span></label>`; };
    const erbij = async () => { const { items: meer } = await api(`/api/omgevingen/${st.van}/los${vraag({ soort, aantal: beeld ? 100 : PER, vanaf: items.length })}`); items.push(...meer); return meer; };
    const eerste = await erbij();
    venster(`${kop(SOORT[soort], true)}<label class="check omg-alles"><input type="checkbox" data-alles><span class="grow">${esc(`Alles (${getal(totaal)})`)}</span></label><div class="omg-kies ${beeld ? "beelden" : ""}">${eerste.map(regel).join("")}</div>
      <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-geen-icoon data-meer>Meer laden</button><span class="grow muted" data-som></span><button type="button" class="primary" data-klaar>Klaar</button></div>`, begin);
    const vak = $(".omg-kies"), alles = $("[data-alles]"), meer = $("[data-meer]");
    const bij = () => { const n = aantal(soort); alles.checked = n === totaal; alles.indeterminate = n > 0 && n < totaal; $("[data-som]").textContent = n ? `${getal(n)} gekozen` : ""; meer.hidden = items.length >= totaal; };
    vak.onchange = (e) => {
      const id = items.find((k) => String(k.id) === e.target.dataset.id).id, aan = e.target.checked, s = sel() ?? { ids: new Set() }; st.sel.set(soort, s);
      if (s.alles) s.niet[aan ? "delete" : "add"](id); else s.ids[aan ? "add" : "delete"](id); bij();
    };
    alles.onchange = () => { if (alles.checked) st.sel.set(soort, { alles: true, niet: new Set() }); else st.sel.delete(soort); for (const i of vak.querySelectorAll("input")) i.checked = alles.checked; bij(); };
    meer.onclick = () => doe(async () => { vak.insertAdjacentHTML("beforeend", (await erbij()).map(regel).join("")); bij(); });
    $("[data-klaar]").onclick = begin; bij();
  }

  /** Hetzelfde voor alles in zijn geheel. */
  async function verderHeel() {
    const van = omg().vind(st.van), naar = omg().vind(st.naar), er = Object.keys(HEEL).filter((s) => heelIn(s).length), apart = await telApart(heelIn("postvak").map((d) => d.id), naar.id);
    const rij = (s) => { const l = heelIn(s); return l.length <= PAAR ? l.map((d) => `<li>${icoon(HEEL_BEELD[s])}<span class="grow">${esc(omg().naamVan(s, d))}<small>${esc(s === "postvak" ? "Alle mail" : EEN[s])}</small></span></li>`).join("") : `<li>${icoon(HEEL_BEELD[s])}<span class="grow">${esc(`${HEEL[s]}: ${getal(l.length)}`)}</span></li>`; };
    venster(`${kop(`Van ${van.naam} naar ${naar.naam}`, true)}<form><ul class="omg-som">${er.map(rij).join("")}</ul>${meeVak(apart)}<p class="muted">Alles erin gaat mee, ook wat er nog bij komt. Terugzetten kan daarna nog, bij Omgevingen.</p>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary" data-geen-icoon>Verplaatsen</button></div></form>`, begin);
    stuurVorm((f) => breng(naar, { van: van.id, keuze: er.map((soort) => ({ soort, ids: heelIn(soort).map((d) => d.id) })), ...(f.mee?.checked ? { mee: true } : {}) }));
  }
  /** De knop onderaan: eerst "Bezig…", want veel losse dingen duren even. */
  function stuurVorm(werk) {
    const form = $("form"), knop = $("form .primary");
    form.onsubmit = (e) => { e.preventDefault(); void doe(async () => { knop.disabled = true; knop.textContent = "Bezig…"; try { await werk(form.elements); } finally { knop.disabled = false; knop.textContent = "Verplaatsen"; } }); };
  }

  /** Nog één keer op een rij, met de keuzes die je maar af en toe nodig hebt. */
  async function verder() {
    const van = omg().vind(st.van), naar = omg().vind(st.naar), wat = Object.keys(SOORT).filter(aantal), kan = wat.every((s) => KOPIE.has(s)) && som() <= MAX_KOPIE, adres = ADRES.test(st.q) && wat.includes("bericht") ? st.q.toLowerCase() : null;
    // Alle mail zonder zoekwoord: dan gaat het postvak zelf mee, niet elk gesprek apart.
    const vakken = !st.q && !st.tijd && st.sel.get("bericht")?.alles ? inHeel("postvak").map((d) => d.id) : [], apart = await telApart(vakken, naar.id);
    const veld = (s) => { const n = plekken(naar, s).length; return PLEK[s] && n > (s === "bestand" ? 0 : 1) ? `<label>${esc(`${SOORT[s]} komen in`)}<select name="${s}">${s === "bestand" ? '<option value="">Bovenaan in Bestanden</option>' : ""}${plekOpties(naar, s)}</select></label>` : ""; };
    const zin = (s) => { const d = s === "bericht" && vakken.length ? "Het hele postvak, ook nieuwe mail" : PLEK[s] && s !== "bestand" && plekken(naar, s).length < 2 ? komtIn(naar, s) : ""; return `<li>${icoon(BEELD[s])}<span class="grow">${esc(`${SOORT[s]}: ${getal(aantal(s))}`)}${d ? `<small>${esc(d)}</small>` : ""}</span></li>`; };
    venster(`${kop(`Van ${van.naam} naar ${naar.naam}`, true)}<form><ul class="omg-som">${wat.map(zin).join("")}</ul>${wat.map(veld).join("")}
      ${meeVak(apart)}${kan ? `<label class="check"><input type="checkbox" name="kopie"><span class="grow">${esc(`Kopieën maken, alles blijft ook in ${van.naam}`)}</span></label>` : ""}
      ${adres ? `<label class="check"><input type="checkbox" name="voortaan"><span class="grow">${esc(adres.startsWith("@") ? `Nieuwe mail van iedereen bij ${adres.slice(1)} hoort voortaan ook in ${naar.naam}` : `Nieuwe mail van ${adres} hoort voortaan ook in ${naar.naam}`)}</span></label>` : ""}
      <p class="muted">Terugzetten kan daarna nog, bij Omgevingen.</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary" data-geen-icoon>Verplaatsen</button></div></form>`, begin);
    stuurVorm((f) => {
      const plek = Object.fromEntries(wat.filter((s) => f[s]?.value).map((s) => [s, Number(f[s].value)]));
      return breng(naar, { van: van.id, filter: filter(), keuze: keuze(), ...(Object.keys(plek).length ? { plek } : {}), ...(f.kopie?.checked ? { kopie: true } : {}), ...(f.voortaan?.checked ? { voortaan: adres } : {}), ...(f.mee?.checked ? { mee: true } : {}) });
    });
  }

  // ───────── Onder Omgevingen: een voorstel, en wat nog terug kan ─────────

  async function geschiedenis() {
    const rijen = await api("/api/omgevingen/verplaatst");
    const kopregel = (r) => (r.naam ? r.naam : telling(r.aantal)), waar = (r) => (!r.naar ? "" : r.kopie ? `Kopie in ${r.naar}` : r.van ? `Van ${r.van} naar ${r.naar}` : `Naar ${r.naar}`);
    venster(`${kop("Eerder verplaatst")}${rijen.length ? `<ul class="omg-som omg-eerder">${rijen.map((r) => `<li><span class="grow">${esc(kopregel(r))}<small>${esc([waar(r), datumTijd(r.op)].filter(Boolean).join(" · "))}</small></span><button type="button" class="ghost" data-geen-icoon data-id="${esc(r.id)}">Terugzetten</button></li>`).join("")}</ul>` : "<p>Je hebt nog niets verplaatst.</p>"}<p class="error" role="alert"></p>`);
    const ul = $("ul"); if (ul) ul.onclick = (e) => { const b = e.target.closest("[data-id]"); if (b) void doe(async () => { b.disabled = true; try { await terug(b.dataset.id); await geschiedenis(); } finally { b.disabled = false; } }); };
  }
  let laatst = 0;
  /** Tekent zichzelf onder het scherm Omgevingen, zodra het er is. */
  async function erbij(root) {
    const beurt = ++laatst; let vak = root.querySelector(".omg-erbij"); if (!vak) { vak = document.createElement("div"); vak.className = "omg-erbij"; root.append(vak); }
    if (!omg().meer()) return vak.replaceChildren(); if (root.hidden) return;
    const [ideeen, eerder] = await Promise.all([api("/api/omgevingen/ideeen").catch(() => []), api("/api/omgevingen/verplaatst").catch(() => [])]); if (beurt !== laatst || !vak.isConnected) return;
    const i = ideeen.find((x) => omg().vind(x.van) && omg().vind(x.naar));
    const html = `${eerder.length ? '<p><button type="button" class="link" data-geen-icoon data-eerder>Eerder verplaatst</button></p>' : ""}${i ? `<div class="note"><p>${esc(i.aantal === 1 ? `Er staat 1 mailgesprek met ${i.naam} in ${omg().vind(i.van).naam}. Hoort het in ${omg().vind(i.naar).naam}?` : `Er staan ${getal(i.aantal)} mailgesprekken met ${i.naam} in ${omg().vind(i.van).naam}. Horen ze in ${omg().vind(i.naar).naam}?`)}</p><div class="row"><button type="button" class="ghost" data-geen-icoon data-ja>Bekijken</button><button type="button" class="ghost" data-geen-icoon data-nee>Nee, laat zo</button></div></div>` : ""}`;
    if (vak.dataset.staat !== html) vak.innerHTML = vak.dataset.staat = html;
    vak.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return; e.stopPropagation();
      if ("eerder" in b.dataset) void geschiedenis().catch((err) => melding(err.message)); else if ("ja" in b.dataset) open({ van: i.van, naar: i.naar, q: i.zoek, soorten: ["bericht"] });
      else if ("nee" in b.dataset) { b.disabled = true; api("/api/omgevingen/ideeen/niet", { method: "POST", body: { zoek: i.zoek, naar: i.naar } }).then(() => erbij(root)).catch((err) => { b.disabled = false; melding(err.message); }); }
    };
  }

  return { kies, mail, postvak: (id, o) => doe(() => postvak(id, o)), chip, knop, afspraak, open, erbij };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
