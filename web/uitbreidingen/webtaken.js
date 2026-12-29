import { icoon } from "/shared/iconen.js";
import { deelScherm, keus, leeg, vink } from "/shared/deelscherm.js";
import { maakVenster } from "./webtaken/venster.js";
import { aiKeuze, ANDERS, DATUMS, ELKE, moment, naamVan, NEE, TE_KLEIN, TEKEN, uitkomst, waarom, wanneer, WEEK, WELKE, zin } from "./webtaken/zinnen.js";

export const onderdeel = { maak: createWebtaken, stijl: true };
const ID = /^[0-9a-f-]{36}$/;
/** In de app kan de telefoon het zelf (WebtaakActivity.java en WebtaakRun.java). `hier`: welke taken er op deze telefoon zijn voorgedaan. */
const app = window.EigenPhone?.webtaken ? window.EigenPhone : null;
const telefoon = () => { try { return JSON.parse(app?.webtaken() ?? "null") ?? { hier: [], inlog: [], bezig: null }; } catch { return { hier: [], inlog: [], bezig: null }; } };
const WIE = [["telefoon", "Deze telefoon"], ["server", "Je server"]];

/** Webtaken (src/webtaken). Adressen: #deel/webtaken en #deel/webtaken/<id>. Het venster met de website zelf staat in webtaken/venster.js. */
export function createWebtaken(kit) {
  const { root, api, esc, melding, delen } = kit, ds = deelScherm(kit, { id: "webtaken", titel: "Webtaken", delen: [] }), { $, vak, dlg, ga } = ds;
  const st = { sub: "", r: null, open: false, server: null }; let beurt = 0;
  const zet = (url, method, body) => api(`/api/webtaken${url}`, { method, body });
  const probeer = async (f) => { try { return await f(); } catch (e) { melding(e.message); } };
  const knop = (doe, ic, tekst, klas = "ghost") => `<button type="button" class="${klas}" data-doe="${doe}">${icoon(ic)}${tekst}</button>`;
  const let_ = (tekst, ic = "let-op") => `<p class="wt-let">${icoon(ic)}<span>${tekst}</span></p>`, loopt = (t) => t.bezig || telefoon().bezig === t.id;
  const venster = maakVenster({ api, esc, melding, klaar: (z, s, blijft) => {
    if (st.sub !== z.taak) { if (s && !blijft) ga(z.taak); return; } void teken();
    // Net voorgedaan: meteen vragen wanneer het moet, want daar ging het om.
    if (s && !blijft && z.soort === "voordoen") { melding("Onthouden. Je kunt hem nu zelf laten lopen."); if (!st.r?.schema) void teken().then(() => { if (st.r?.id === z.taak && !st.r.schema && !dlg.open) planning(); }); } else if (s && !blijft) melding("Je bent ingelogd.");
  } });

  // ───────── De lijst ─────────
  const staat = (t) => (loopt(t) ? "Loopt nu" : t.aantal < 2 ? "Nog niet voorgedaan" : t.reden ? (t.zelf ? "Heeft je even nodig" : "Lukte niet. Hij probeert het later nog eens.") : t.volgende && !t.vraagtJa ? `Volgende keer ${moment(t.volgende)}` : t.gelukt ? `Laatst gedaan ${moment(t.gelukt)}` : "Klaar om te beginnen");
  function lijst(r) {
    const kan = r.server.kan || !!app, nee = kan ? "" : let_(`${NEE[r.server.waarom]} ${"Je telefoon kan het wel: open Webtaken in de app."}`);
    if (!r.items.length) return `${nee}${leeg("hand", "Doe iets één keer voor op een website, zoals inloggen en een factuur ophalen. Daarna doet je cloud het zelf.", `${kan ? knop("nieuw", "plus", "Webtaak maken", "primary") : ""}<button type="button" class="link" data-doe="hoe">Hoe werkt dit?</button>`)}`;
    const p = ds.bladen(r.items, ds.past(66, 300));
    return `${nee}<ul class="file-list">${p.deze.map((t) => `<li><a class="file-row" href="#deel/webtaken/${t.id}"><span class="tegel">${icoon(loopt(t) ? "zandloper" : t.reden && t.zelf ? "let-op" : "hand")}</span><span class="grow"><b>${esc(t.naam)}</b><small>${staat(t)}</small></span>${icoon("rechts", "chev")}</a></li>`).join("")}</ul>${p.knoppen}
      <div class="wt-knoppen">${kan ? knop("nieuw", "plus", "Webtaak maken") : ""}<button type="button" class="link" data-doe="hoe">Hoe werkt dit?</button></div>`;
  }

  // ───────── Eén taak ─────────
  const waarheen = (t) => (t.map === "@inkoop" ? "Je administratie, bij Binnen" : t.map || `Webtaken/${t.naam}`);
  const rij = (doe, ic, naam, sub) => `<li><button type="button" class="file-row" data-doe="${doe}"><span class="tegel">${icoon(ic)}</span><span class="grow"><b>${naam}</b><small>${sub}</small></span>${icoon("rechts", "chev")}</button></li>`;
  /** De website is veranderd (src/webtaken/herstel.ts): wat er nu staat, met bovenaan wat je eigen AI denkt. Er verandert pas iets als je er zelf een aanwijst. */
  const keuzes = (t) => { const i = st.ai?.op === t.herstel.op ? st.ai.i : -1, l = t.herstel.lijst.map((k, nr) => ({ ...k, nr, ai: nr === i })); return [...l.filter((k) => k.ai), ...l.filter((k) => !k.ai)]; };
  const keuze = (k) => `<li><button type="button" class="file-row" data-doe="kies" data-nr="${k.nr}"><span class="tegel">${icoon(k.ai ? "assistent" : "hand")}</span><span class="grow"><b>${esc(k.tekst)}</b>${k.ai || k.bij || k.n > 1 || k.vraag ? `<small>${[k.ai ? "Lijkt er volgens je AI het meest op" : "", k.bij ? esc(k.bij) : "", k.n > 1 ? `${k.n} in een lijst` : "", k.vraag ? "Verstuurt of wijzigt iets" : ""].filter(Boolean).join(". ")}</small>` : ""}</span>${icoon("rechts", "chev")}</button></li>`;
  const nuKop = (t) => { const n = naamVan(t.stappen[t.stap - 1]); return n ? `Wat is “${esc(n)}” nu?` : "Welke is het nu?"; };
  function wijsAan(t) {
    const l = keuzes(t), ai = st.ai?.op === t.herstel.op ? st.ai.zegt : "";
    return `<section class="wt-nu"><h3 data-teken="oog">${nuKop(t)}</h3><p class="muted" role="status">${ai}</p><ul class="file-list">${l.slice(0, 3).map(keuze).join("")}</ul>${l.length > 3 ? `<button type="button" class="link" data-doe="kiezen">${`Alles wat er staat (${l.length})`}</button>` : ""}</section>`;
  }
  /** Je eigen AI kijkt mee, op deze telefoon of in je cloud. Hij krijgt alleen de namen uit de lijst. Heeft hij het druk, is er geen of is hij te klein, dan kies je zonder hem. */
  async function vraagAi(t) {
    const op = t.herstel?.lijst.length ? t.herstel.op : 0, a = delen.assistent; if (!op || st.ai?.op === op || !a?.schrijf) return; st.rem?.abort();
    const mij = (st.ai = { op, i: -1, zegt: "" }), rem = (st.rem = new AbortController()), teller = () => st.ai === mij && st.open && st.r?.id === t.id;
    try {
      const model = await a.model(); if (!model || model === TE_KLEIN || a.druk() || !teller()) return; mij.zegt = "Je eigen AI kijkt mee…"; vak.innerHTML = taak(st.r);
      const o = await a.schrijf({ id: t.id, op }, { rem, bij: () => {} }, "webtaak"); mij.i = o ? aiKeuze(o.tekst, t.herstel.lijst) : -1;
      mij.zegt = o && mij.i < 0 ? "Je eigen AI ziet niets wat erop lijkt." : "";
    } catch { mij.zegt = ""; }
    if (teller() && !st.r.bezig) vak.innerHTML = taak(st.r);
  }
  function taak(t) {
    const klaar = t.aantal > 1, inlog = t.reden === "inloggen" || t.reden === "mens", anders = ANDERS.includes(t.reden), over = !inlog && (anders || t.reden === "domein"), laatst = t.keren[0], lees = t.stappen.some((s) => s.doe === "lees");
    // Op een telefoon loopt een taak alleen als hij op die telefoon is voorgedaan: daar ben je ingelogd.
    const tel = t.waar === "telefoon", h = telefoon(), hier = !tel || h.hier.includes(t.id), nu = !!t.herstel?.lijst.length && !t.bezig, zelf = h.inlog.includes(t.id), kan = tel ? !!app : t.server.kan, bezig = loopt(t);
    const nee = !kan ? let_(tel ? "Deze taak doet je telefoon. Open Webtaken in de app om hem voor te doen of nu te laten lopen." : NEE[t.server.waarom]) : klaar && !hier ? let_("Deze taak is nog niet op deze telefoon voorgedaan. Doe hem hier één keer voor, dan doet deze telefoon hem.", "telefoon") : "";
    const stil = t.reden && !bezig ? let_(`${t.stap ? `Hij stopte bij stap ${t.stap}. ` : ""}${waarom(t.reden)}${anders && !nu ? ` ${"Doe de taak opnieuw voor."}` : ""}`) : t.vraagtJa ? let_("Deze taak verstuurt of wijzigt iets. Hij loopt alleen als jij erbij bent en ja zegt.", "hand") : "";
    const eerst = nu && hier ? "" : !klaar || over || !hier ? "voordoen" : inlog ? "inloggen" : "nu", k = (id, ic, tekst) => knop(id, ic, tekst, id === eerst ? "primary" : "ghost");
    return `${nu ? "" : nee}${stil}${nu ? wijsAan(t) : ""}<div class="wt-knoppen">${t.bezig ? knop("kijk", "oog", "Meekijken", "primary") : kan && !bezig ? `${k("voordoen", "hand", klaar ? "Opnieuw voordoen" : "Voordoen")}${inlog && hier ? k("inloggen", "inloggen", "Inloggen") : ""}${klaar && hier && !(tel && inlog) ? k("nu", "speel", "Nu doen") : ""}` : ""}${t.herstel?.terug && !bezig ? knop("terug", "terug", "Laatste keuze terugdraaien") : ""}</div>
      <ul class="file-list">${klaar ? `${t.vraagtJa ? "" : rij("planning", "klok", "Wanneer", wanneer(t.schema))}${rij("stappen", "lijst", "Stappen", `${t.aantal} stappen`)}` : ""}
        ${klaar && t.stappen.some((s) => s.doe === "download") ? rij("map", "map", "Waar het heen gaat", esc(waarheen(t))) : ""}
        ${lees ? rij("gelezen", "tabel", "Wat hij bijhoudt", laatst && Object.keys(laatst.gelezen).length ? Object.entries(laatst.gelezen).map(([n, w]) => `${esc(n)}: ${esc(w)}`).join(", ") : "Nog niets") : ""}
        ${laatst ? rij("keren", "logboek", "Vorige keren", `${moment(laatst.begon)}. ${laatst.reden ? "Niet gelukt" : uitkomst(laatst)}`) : ""}
        ${tel && app && klaar && hier ? rij("inlog", "sleutel", "Zelf inloggen", zelf ? "Deze telefoon vult je wachtwoord in" : "Uit") : ""}
        ${t.ingelogd ? rij("sessie", "sleutel", "Ingelogd op je server", `Sinds ${moment(t.ingelogd)}`) : ""}</ul>
      <div class="wt-knoppen">${knop("wijzig", "schrijf", "Wijzigen")}${knop("weg", "prullenbak", "Weghalen")}</div>`;
  }

  // ───────── Vensters ─────────
  const bewaar = async (body) => { await zet(`/${st.r.id}`, "PATCH", body); await teken(); };
  /** Uit het adres een naam: mijn.energie.nl wordt Energie. */
  const naamUit = (adres) => { try { const h = new URL(/^[a-z]+:\/\//i.test(adres) ? adres : `https://${adres}`).hostname.split("."), w = h.at(-2) ?? h[0]; return w.charAt(0).toUpperCase() + w.slice(1); } catch { return ""; } };
  const wie = (nu) => (app && (st.server?.kan || nu === "server") ? `${keus("waar", "Wie doet het?", WIE, nu)}<p class="muted">${"Je telefoon doet het als hij aanstaat en internet heeft. Je server doet het ook als je telefoon uit is, maar sommige websites weigeren een server."}</p>` : "");
  const velden = (t) => `<label>Adres van de website<input name="adres" required maxlength="1000" inputmode="url" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="Bijvoorbeeld mijn.leverancier.nl" value="${esc(t?.adres ?? "")}"></label>
    <label>Naam<input name="naam" maxlength="80" autocomplete="off" placeholder="Bijvoorbeeld Factuur van mijn energie" value="${esc(t?.naam ?? "")}"></label>${wie(t?.waar ?? "telefoon")}${vink("breed", "Website voor de computer gebruiken", t?.breed)}`;
  const uitVelden = (f) => ({ adres: f.adres.value.trim(), naam: f.naam.value.trim() || naamUit(f.adres.value.trim()) || "Webtaak", breed: f.breed.checked, ...(f.waar ? { waar: f.waar.value } : {}) });
  function planning() {
    const s = st.r.schema ?? { elke: "", dag: 1, om: "08:00" };
    const form = ds.venster(`<h3>Wanneer</h3>${keus("elke", "Hoe vaak", ELKE, st.r.schema ? s.elke : "maand")}<div data-dag></div><label data-om>Tijd<input type="time" name="om" required value="${s.om}"></label>${st.r.waar === "telefoon" ? `<p class="muted">${"Je telefoon doet het rond deze tijd, als hij aanstaat en internet heeft."}</p>` : ""}`, (f) => bewaar({ schema: f.elke.value ? { elke: f.elke.value, om: f.om.value, ...(f.dag ? { dag: Number(f.dag.value) } : {}) } : null }));
    const bij = () => { const e = form.elements.elke.value; $("[data-dag]", form).innerHTML = e === "week" ? keus("dag", "Dag", WEEK, s.elke === "week" ? s.dag : 1) : e === "maand" ? `<label>Dag van de maand<input type="number" name="dag" min="1" max="31" required value="${s.elke === "maand" ? s.dag : 1}"></label>` : ""; $("[data-om]", form).hidden = !e; };
    form.elements.elke.onchange = bij; bij();
  }
  function stappen() {
    const l = st.r.stappen; ds.venster(`<h3>Stappen</h3><ol class="wt-stappen">${l.map((s, i) => { const kan = ["vul", "download", "lees"].includes(s.doe), tekst = `${icoon(TEKEN[s.doe])}<span class="grow">${zin(s, esc)}${s.vraag ? `<small>${"Vraagt eerst om jouw ja"}</small>` : ""}</span>`; return `<li>${kan ? `<button type="button" class="meer-row" data-stap="${i}">${tekst}${icoon("rechts", "chev")}</button>` : `<div class="wt-stap">${tekst}</div>`}</li>`; }).join("")}</ol><p class="muted">${"Klopt een stap niet meer, doe de taak dan opnieuw voor."}</p>`);
    for (const b of dlg.querySelectorAll("[data-stap]")) b.onclick = () => stap(Number(b.dataset.stap));
  }
  function stap(i) {
    const s = st.r.stappen[i], nieuw = (o) => bewaar({ stappen: st.r.stappen.map((x, j) => (j === i ? o : x)) }), klaar = { daarna: () => setTimeout(stappen) }, p = `<p>${zin(s, esc)}</p>`;
    if (s.doe === "lees") return ds.venster(`<h3>Tekst bijhouden</h3><label>Hoe noem je dit?<input name="naam" maxlength="60" required autocomplete="off" value="${esc(s.naam)}"></label>`, (f) => nieuw({ ...s, naam: f.naam.value.trim() || s.naam }), klaar);
    if (s.doe === "download") return ds.venster(`<h3>Bestand ophalen</h3>${p}${keus("welke", "Welke bestanden", WELKE, s.welke)}<p class="muted">${"Wat hij al eens ophaalde, komt er niet dubbel in."}</p>`, (f) => nieuw({ ...s, welke: f.welke.value }), klaar);
    const VORMEN = [["dd-mm-jjjj", "31-12-2026"], ["dd/mm/jjjj", "31/12/2026"], ["jjjj-mm-dd", "2026-12-31"], ["ddmmjjjj", "31122026"]], vorm = s.vorm ?? (/^\d{4}-/.test(s.tekst ?? "") ? "jjjj-mm-dd" : /\//.test(s.tekst ?? "") ? "dd/mm/jjjj" : /^\d{8}$/.test(s.tekst ?? "") ? "ddmmjjjj" : "dd-mm-jjjj");
    const form = ds.venster(`<h3>Veld invullen</h3>${p}${keus("dag", "Wat vult hij in?", DATUMS, s.dag ?? "")}<label data-tekst>Tekst<input name="tekst" maxlength="1000" autocomplete="off" value="${esc(s.tekst ?? "")}"></label><div data-vorm>${keus("vorm", "Schrijfwijze", VORMEN, vorm)}</div>`,
      (f) => { const { tekst, dag, vorm: v, ...rest } = s; return nieuw(f.dag.value ? { ...rest, dag: f.dag.value, vorm: f.vorm.value } : { ...rest, tekst: f.tekst.value }); }, klaar);
    const bij = () => { const d = !!form.elements.dag.value; $("[data-tekst]", form).hidden = d; $("[data-vorm]", form).hidden = !d; }; form.elements.dag.onchange = bij; bij();
  }
  const open = async (soort) => {
    const t = st.r; if (t.waar === "telefoon") { app.webtaakOpen(t.id, soort !== "voordoen"); return; }
    const { venster: id } = soort === "spelen" ? await zet(`/${t.id}/start`, "POST", {}) : await zet(`/${t.id}/venster`, "POST", { soort }); venster(id, t, soort);
  };
  const doe = {
    hoe: () => ds.venster(`<h3>Zo werken webtaken</h3><ol class="wt-hoe"><li>${"Je opent de website, logt in en doet één keer voor wat er moet gebeuren."}</li><li>${"Je kiest wanneer. Daarna doet je telefoon of je server precies die stappen. Er komt geen AI aan te pas."}</li><li>${"Is de website veranderd, dan zoekt je eigen AI mee wat het nu is. Het kleinste model kan dat niet goed genoeg. Er verandert pas iets als jij ja zegt."}</li><li>${"Wat hij ophaalt staat in Bestanden. Past er iets niet meer, dan stopt hij en zegt hij waarom."}</li></ol>
      <p>${"Iets versturen, bestellen of wijzigen doet hij alleen als jij erbij bent en ja zegt."}</p><p class="muted">${"Je wachtwoord komt nooit in je cloud. Je server onthoudt alleen dat je bent ingelogd, op slot. Op websites van banken, voor betalen en met DigiD werkt dit niet."}</p>`),
    nieuw: () => ds.venster(`<h3>Webtaak maken</h3>${velden(null)}<p class="muted">${"Hierna opent de website en doe je het één keer voor."}</p>`, async (f) => { const t = await zet("", "POST", { waar: app ? "telefoon" : "server", ...uitVelden(f) }); st.r = { ...t, stappen: [] }; ga(t.id); await open("voordoen"); }, { knop: "Verder" }),
    wijzig: () => ds.venster(`<h3>Webtaak wijzigen</h3>${velden(st.r)}`, (f) => bewaar(uitVelden(f))),
    weg: async () => { const t = st.r; if (!confirm(`${t.naam} weghalen? Wat hij ophaalde blijft in Bestanden staan.`)) return; await zet(`/${t.id}`, "DELETE"); app?.webtaakVergeet(t.id, true); melding("Weggehaald."); history.replaceState(history.state, "", "#deel/webtaken/"); await show(""); },
    kiezen: () => { const t = st.r; ds.venster(`<h3>${nuKop(t)}</h3><ul class="file-list wt-keuzes">${keuzes(t).map(keuze).join("")}</ul>`); $(".wt-keuzes", dlg).onclick = (e) => { const b = e.target.closest("[data-nr]"); if (b) { dlg.close(); doe.kies(b); } }; },
    kies: (b) => {
      const t = st.r, k = t.herstel.lijst[Number(b.dataset.nr)], n = naamVan(t.stappen[t.stap - 1]), kan = t.waar === "telefoon" ? app && telefoon().hier.includes(t.id) : t.server.kan;
      ds.venster(`<h3>Is dit het?</h3><p>${n ? `${`Eerst: “${esc(n)}”`}<br>` : ""}${`Nu: “${esc(k.tekst)}”`}</p>${k.vraag ? `<p>${"Dit verstuurt of wijzigt iets. Hij loopt dan alleen als jij erbij bent en ja zegt."}</p>` : ""}<p class="muted">${"Kijk of het klopt, want ook een AI vergist zich. Is het toch niet de goede, dan draai je dit weer terug."}</p>`,
        async () => { await zet(`/${t.id}/herstel`, "POST", { op: t.herstel.op, kies: Number(b.dataset.nr) }); await teken(); if (kan) setTimeout(() => void probeer(() => open("spelen"))); else melding("Onthouden. De volgende keer gebruikt hij dit."); }, { knop: kan ? "Ja, probeer het nu" : "Ja, dit is het" });
    },
    terug: async () => { await zet(`/${st.r.id}/herstel`, "DELETE"); melding("Teruggedraaid."); await teken(); },
    voordoen: () => open("voordoen"), inloggen: () => open("inloggen"), nu: () => open("spelen"), kijk: () => venster(st.r.bezig, st.r, "spelen"), planning, stappen,
    map: async () => {
      const inkoop = (await zet("", "GET")).inkoop, l = [["cloud", "map", "Een map in Bestanden", ""], ["zelf", "hand", "Een eigen map", `Webtaken/${st.r.naam}`], ...(inkoop ? [["@inkoop", "bon", "Je administratie", "Leest facturen en zet ze klaar bij Werk"]] : [])];
      ds.venster(`<h3>Waar het heen gaat</h3><p>${esc(waarheen(st.r))}</p><ul class="files-acts">${l.map(([id, ic, naam, sub]) => `<li><button type="button" class="meer-row" data-map="${id}">${icoon(ic)}<span class="grow">${naam}${sub ? `<small>${esc(sub)}</small>` : ""}</span></button></li>`).join("")}</ul>`);
      $(".files-acts", dlg).onclick = (e) => { const m = e.target.closest("[data-map]")?.dataset.map; if (!m) return; dlg.close(); if (m !== "cloud") return void probeer(() => bewaar({ map: m === "zelf" ? "" : m })); delen.bijlagen.kiesMap({ titel: "Waar het heen gaat", knop: "Deze map", klaar: async (map) => { if (!Number(map)) throw new Error("Open eerst een map"); await bewaar({ map: Number(map) }); } }); };
    },
    keren: () => ds.venster(`<h3>Vorige keren</h3><ul class="wt-keren">${st.r.keren.map((k) => `<li>${icoon(k.reden ? "mis" : "goed")}<span><b>${moment(k.begon)}</b><small>${uitkomst(k)}</small></span></li>`).join("")}</ul>`),
    gelezen: () => { const l = st.r.keren.filter((k) => Object.keys(k.gelezen).length), namen = [...new Set(l.flatMap((k) => Object.keys(k.gelezen)))].slice(0, 4); ds.venster(`<h3>Wat hij bijhoudt</h3>${l.length ? `<div class="wt-tabel"><table><thead><tr><th>Wanneer</th>${namen.map((n) => `<th>${esc(n)}</th>`).join("")}</tr></thead><tbody>${l.map((k) => `<tr><td>${moment(k.begon)}</td>${namen.map((n) => `<td>${esc(k.gelezen[n] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div><p><a href="/api/webtaken/${st.r.id}/gelezen.csv" download>Alles als rekenblad</a></p>` : "<p>Nog niets. De eerste waarde komt erbij als de taak gelopen heeft.</p>"}`); },
    inlog: () => { const t = st.r; if (!telefoon().inlog.includes(t.id)) return app.webtaakInlog(t.id, t.naam);
      ds.venster(`<h3>Zelf inloggen</h3><p>${"Je gebruikersnaam en wachtwoord staan alleen op deze telefoon, op slot. De app vult ze alleen in op de websites waar je was bij het voordoen."}</p><ul class="files-acts"><li><button type="button" class="meer-row" data-anders>${icoon("schrijf")}<span class="grow">Andere gegevens invullen</span></button></li></ul>`, async () => { app.webtaakVergeet(t.id, false); await teken(); }, { knop: "Vergeten" });
      $("[data-anders]", dlg).onclick = () => { dlg.close(); app.webtaakInlog(t.id, t.naam); }; },
    sessie: () => ds.venster(`<h3>Ingelogd op je server</h3><p>${"Je server onthoudt dat je op deze website bent ingelogd. Je wachtwoord kent hij niet. Log je uit, dan stopt hij bij de volgende keer en vraagt hij je om in te loggen."}</p>`, async () => { await zet(`/${st.r.id}/sessie`, "DELETE"); await teken(); }, { knop: "Uitloggen" }),
  };

  // ───────── Tekenen ─────────
  async function teken() {
    const mij = ++beurt, id = ID.test(st.sub) ? st.sub : null; let html, r = null;
    try { r = await zet(id ? `/${id}` : "", "GET"); if (mij !== beurt) return; st.r = id ? r : null; st.server = r.server; html = id ? taak(r) : lijst(r); }
    catch (e) { html = leeg("fout", esc(navigator.onLine ? e.message : "Geen verbinding. Probeer het straks opnieuw.")); }
    if (mij !== beurt) return; st.loopt = id ? !!r && loopt(r) : !!r?.items?.some(loopt); ds.kop("", id && r?.naam ? r.naam : "Webtaken", !!id); vak.innerHTML = html; if (id && r) void vraagAi(r);
  }
  delen.verversen.houdBij(() => st.open && st.loopt, async () => { await teken(); return st.loopt; });
  vak.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-doe],[data-blad]"); if (!b) return; if (b.dataset.blad) { ds.blad += Number(b.dataset.blad); return teken(); }
    b.disabled = true; await probeer(() => doe[b.dataset.doe](b)); b.disabled = false;
  });
  if (app) {
    // Terug van de website op je telefoon. Net voorgedaan: meteen vragen wanneer het moet, want daar ging het om.
    window.addEventListener("eigenphone", async ({ detail: d }) => {
      if (d?.type !== "webtaak" || !st.open || st.sub !== d.id) return; void teken();
      if (d.voorgedaan) await probeer(async () => {
        const r = await zet(`/${d.id}`, "GET"); if (st.sub !== d.id) return;
        st.r = r; melding("Onthouden. Je kunt hem nu zelf laten lopen."); if (!r.schema && !r.vraagtJa && !dlg.open) planning();
      });
    });
  }
  async function show(sub = "") { if (sub !== st.sub) { ds.blad = 0; st.r = null; vak.innerHTML = ""; } st.sub = sub; await teken(); }
  return { show: (sub) => { st.open = true; return show(sub); }, leave: () => { st.open = false; st.rem?.abort(); }, ververs: () => teken() };
}
