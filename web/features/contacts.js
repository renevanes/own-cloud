import { phoneScreen } from "./fold.js";
import { createDubbel } from "./dubbel.js";
import { createContactfoto, metFoto } from "./contactfoto.js";
import { icoon } from "/shared/iconen.js";
import { inBladen, lettersVan, opVolgorde } from "/shared/contactorde.js";
import { plat } from "/shared/plat.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { maakLetters } from "./contactletters.js";
import { belNummer, maakRijen, regelVan } from "./contactrijen.js";
const SOORT = { "": "Soort", home: "Thuis", work: "Werk", cell: "Mobiel" };
const ADRES = [["straat", "Straat en nummer"], ["postcode", "Postcode"], ["plaats", "Plaats"], ["land", "Land"]];
const LEEG = { emails: [], phones: [], adressen: [], verjaardag: "", bedrijf: "", notitie: "", groepen: [] };
export function createContacts({ api, esc, melding, post }, delen) {
  const form = document.querySelector("#contactForm"), root = document.querySelector("#contactList"), status = document.querySelector("#contactMessage");
  let rows = [], pagina = 0, zoek = "", groep = "", boek = null, boekStand = ""; // boek = het adresboek waar je naar kijkt
  // Telefoon: eerst je contacten (met zoeken, een paar per bladzijde), het formulier pas bij een nieuw of gekozen contact.
  // Altijd gemaakt (CSS verbergt ze op een breed scherm): draaien of uitvouwen van de telefoon mag niets onbereikbaar maken.
  const tab = document.querySelector("#tab-contacten"), bar = document.createElement("div"), pager = document.createElement("div");
  bar.className = "contact-bar"; bar.innerHTML = `<input type="search" placeholder="Zoeken" aria-label="Zoeken in contacten"><a class="btn ghost" href="#instellingen/contactgedrag" title="Weergave" aria-label="Weergave">${icoon("weergave")}<span>Weergave</span></a><button type="button" class="primary">Nieuw</button>`;
  pager.className = "contact-pager"; pager.innerHTML = `<button type="button" class="ghost" data-blad="-1">Vorige</button><span class="muted"></span><button type="button" class="ghost" data-blad="1">Volgende</button>`;
  root.before(bar); root.after(pager);
  // De lijst met de letters ernaast.
  const vak = document.createElement("div"), letters = maakLetters((l) => naarLetter(l)); vak.className = "contact-vak"; root.before(vak); vak.append(root, letters.balk);
  const gedrag = () => delen.contactgedrag.alles(), rijen = maakRijen({ esc, post, stip: (c) => delen.omgevingen.stip("adresboek", c.boek ?? 0) });
  // Welke bladzijde je ziet hangt aan wie er bovenaan staat: komt er iemand bij of past er meer op, dan blijf je bij dezelfde mensen.
  let lijst = [], bladen = [[]], houvast = null; const vooraan = () => { houvast = null; draw(); };
  // Je groepen, om op te filteren; van een gekozen groep mail je iedereen in één keer.
  const groepen = document.createElement("div"); groepen.className = "chips"; groepen.id = "contactGroepen"; groepen.setAttribute("role", "group"); groepen.setAttribute("aria-label", "Groepen"); groepen.hidden = true; vak.before(groepen);
  const inGroep = (c) => delen.omgevingen.hoort("adresboek", c.boek ?? 0) && (!boek || c.boek === boek) && (!groep || (c.details?.groepen ?? []).some((g) => g.toLowerCase() === groep));
  groepen.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("groepMail" in b.dataset) return delen.mail.open({ to: rows.filter((c) => inGroep(c) && c.email).map((c) => (c.name && !/[",;<>]/.test(c.name) ? `${c.name} <${c.email}>` : c.email)) });
    if ("boekNieuw" in b.dataset) return delen.adresboeken.bewerk();
    if ("boekMeer" in b.dataset) return delen.adresboeken.bewerk(delen.adresboeken.alle().find((x) => x.id === boek));
    if (b.dataset.boek) boek = boek === Number(b.dataset.boek) ? null : Number(b.dataset.boek);
    else groep = groep === b.dataset.groep ? "" : b.dataset.groep;
    vooraan();
  };
  document.querySelector("#contactBestand").onclick = () => delen.contactlijst.open(() => { form.reset(); edit(false); void load(); });
  const dubbel = createDubbel({ api, esc, melding, changed: () => load(), voor: bar });
  bar.querySelector("input").oninput = (e) => { zoek = plat(e.target.value).trim(); vooraan(); };
  bar.querySelector("button").onclick = () => { form.reset(); edit(true); };
  pager.onclick = (e) => { const b = e.target.closest("[data-blad]"); if (b) { pagina += Number(b.dataset.blad); blad(); } };
  matchMedia("(max-width: 900px)").addEventListener("change", () => draw());

  // ───────── Het formulier: meer nummers en adressen, en wat je minder vaak nodig hebt in een uitklapblok ─────────
  const acties = document.createElement("div"); acties.className = "contact-acties"; acties.hidden = true; form.prepend(acties);
  const rondje = (c) => metFoto(post.rondje({ from_name: c.name }), c), foto = createContactfoto({ form, rondje, zeg: (t) => { status.textContent = t; } });
  const keuze = (naam, welke, soort) => `<select data-soort aria-label="${naam}">${welke.map((k) => `<option value="${k}" ${k === soort ? "selected" : ""}>${SOORT[k]}</option>`).join("")}</select>`;
  const LIJST = { emails: { veld: form.elements.email, naam: "Soort mailadres", type: "email", max: 320, soorten: ["", "home", "work"], nog: "Nog een mailadres" }, phones: { veld: form.elements.phone, naam: "Soort nummer", type: "tel", max: 100, soorten: ["", "cell", "home", "work"], nog: "Nog een nummer" } };
  for (const [k, l] of Object.entries(LIJST)) {
    const rij = document.createElement("span"); rij.className = "contact-rij"; l.veld.before(rij); rij.append(l.veld); rij.insertAdjacentHTML("beforeend", keuze(l.naam, l.soorten, ""));
    l.eerste = rij; l.vak = document.createElement("div"); l.vak.className = "contact-extra"; l.vak.dataset.extra = k; l.veld.closest("label").after(l.vak);
  }
  const extraRij = (l, w = { waarde: "", soort: "" }) => `<span class="contact-rij"><input type="${l.type}" maxlength="${l.max}" value="${esc(w.waarde)}" aria-label="${l.nog}">${keuze(l.naam, l.soorten, w.soort)}<button type="button" class="ghost icoonknop" data-rij-weg title="Weghalen" aria-label="Weghalen">${icoon("sluit")}</button></span>`;
  const maanden = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString("nl-NL", { month: "long" }));
  const adresBlok = (a = {}) => `<div class="contact-adres" data-rest="${esc(JSON.stringify(a))}">${ADRES.map(([k, n]) => `<input data-adres="${k}" maxlength="300" value="${esc(a[k] ?? "")}" placeholder="${n}" aria-label="${n}">`).join("")}</div>`;
  const meer = document.createElement("details"); meer.className = "fold"; meer.id = "contactMeer";
  meer.innerHTML = `<summary>Verjaardag, adres, groepen en notitie</summary><div class="form">
    <fieldset class="contact-dag"><legend>Verjaardag</legend><input name="dag" type="number" min="1" max="31" inputmode="numeric" placeholder="Dag" aria-label="Dag"><select name="maand" aria-label="Maand"><option value="">Maand</option>${maanden.map((m, i) => `<option value="${String(i + 1).padStart(2, "0")}">${m}</option>`).join("")}</select><input name="jaar" type="number" min="1605" max="2200" inputmode="numeric" placeholder="Jaar" aria-label="Jaar, mag leeg blijven"></fieldset>
    <div class="contact-adressen"></div><button type="button" class="ghost" data-nog-adres>Nog een adres</button>
    <label>Groepen<input name="groepen" maxlength="600" placeholder="Bijvoorbeeld Familie, Sportclub" autocomplete="off"></label><label>Bedrijf<input name="bedrijf" maxlength="500"></label><label>Notitie<textarea name="notitie" rows="3" maxlength="20000"></textarea></label></div>`;
  form.querySelector(":scope > .row").before(meer);
  const nog = document.createElement("div"); nog.className = "contact-nog"; nog.innerHTML = Object.entries(LIJST).map(([k, l]) => `<button type="button" class="link" data-nog="${k}">${l.nog}</button>`).join(""); meer.before(nog);
  const boekVak = document.createElement("div"); boekVak.className = "contact-boek"; nog.after(boekVak);
  const adressen = meer.querySelector(".contact-adressen");
  const weg = document.createElement("button"); weg.type = "button"; weg.className = "ghost danger"; weg.textContent = "Verwijderen"; weg.hidden = true; form.querySelector("#contactBestand").before(weg);
  const naar = document.createElement("span"); weg.after(naar);
  naar.onclick = (e) => { const c = e.target.closest("[data-naar]") && rows.find((r) => r.id === form.elements.id.value); if (c) delen.verplaatsen.kies("contact", c.id, { naam: c.name, nu: delen.omgevingen.van("adresboek", c.boek ?? 0)?.id, vast: !!c.kijken, form, klaar: (o) => { if (o) { form.reset(); edit(false); } return load(); } }); };
  weg.onclick = async () => { const c = rows.find((r) => r.id === form.elements.id.value); if (c && await verwijder(c)) { form.reset(); edit(false); } };
  form.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.nog) { const l = LIJST[b.dataset.nog]; l.vak.insertAdjacentHTML("beforeend", extraRij(l)); l.vak.lastElementChild.querySelector("input").focus(); }
    if ("rijWeg" in b.dataset) b.closest(".contact-rij").remove();
    if ("nogAdres" in b.dataset) { adressen.insertAdjacentHTML("beforeend", adresBlok()); adressen.lastElementChild.querySelector("input").focus(); }
    if ("mailen" in b.dataset) delen.mail.open({ to: [form.elements.email.value] });
  });
  /** De gegevens die niet in een vast veld passen; ook een leeg formulier heeft één leeg adres klaarstaan. */
  function vul(d) {
    const f = form.elements;
    for (const [k, l] of Object.entries(LIJST)) { l.eerste.querySelector("select").value = d[k][0]?.soort ?? ""; if (l.eerste.querySelector("select").selectedIndex < 0) l.eerste.querySelector("select").value = ""; l.vak.innerHTML = d[k].slice(1).map((w) => extraRij(l, w)).join(""); }
    const [jaar, maand, dag] = d.verjaardag ? [d.verjaardag.startsWith("--") ? "" : d.verjaardag.slice(0, 4), ...d.verjaardag.slice(-5).split("-")] : ["", "", ""];
    f.dag.value = dag && Number(dag); f.maand.value = maand; f.jaar.value = jaar; f.bedrijf.value = d.bedrijf; f.notitie.value = d.notitie; f.groepen.value = (d.groepen ?? []).join(", ");
    adressen.innerHTML = (d.adressen.length ? d.adressen : [{}]).map(adresBlok).join("");
    meer.open = !!(d.verjaardag || d.adressen.length || d.bedrijf || d.notitie || d.groepen?.length) && !phoneScreen();
    const a = d.adressen[0], mail = d.emails[0]?.waarde, bel = d.phones[0]?.waarde;
    acties.hidden = !(mail || bel || a);
    acties.innerHTML = `${mail ? `<button type="button" class="ghost" data-mailen>${icoon("mail")}Mailen</button>` : ""}${bel ? `<a class="btn ghost" href="${esc(belNummer(bel))}">${icoon("telefoon")}Bellen</a>` : ""}${a ? `<a class="btn ghost" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/search?query=${esc(encodeURIComponent([a.straat, a.postcode, a.plaats, a.land].filter(Boolean).join(", ")))}">${icoon("plek")}Kaart</a>` : ""}`;
  }
  function lees() {
    const f = form.elements, rij = (el) => ({ waarde: el.querySelector("input").value.trim(), soort: el.querySelector("select").value });
    const waarden = (k) => [LIJST[k].eerste, ...LIJST[k].vak.children].map(rij).filter((w) => w.waarde);
    if (!!f.dag.value !== !!f.maand.value || f.jaar.value && !f.dag.value) { meer.open = true; throw new Error("Vul bij de verjaardag een dag en een maand in. Het jaar mag leeg blijven."); }
    return {
      emails: waarden("emails"), phones: waarden("phones"), bedrijf: f.bedrijf.value.trim(), notitie: f.notitie.value.trim(), groepen: f.groepen.value.split(",").map((g) => g.trim().slice(0, 60)).filter(Boolean).slice(0, 20),
      verjaardag: f.dag.value ? `${f.jaar.value ? f.jaar.value.padStart(4, "0") : "-"}-${f.maand.value}-${f.dag.value.padStart(2, "0")}` : "",
      adressen: [...adressen.children].map((el) => ({ ...JSON.parse(el.dataset.rest), ...Object.fromEntries([...el.querySelectorAll("[data-adres]")].map((i) => [i.dataset.adres, i.value.trim()])) })),
    };
  }

  function edit(on) { tab.classList.toggle("bewerken", on); if (on && phoneScreen()) { status.textContent = ""; if (!form.elements.id.value) form.elements.name.focus(); } }
  const tekst = (c) => plat([c.name, c.email, c.phone, ...(c.details ? [...c.details.emails, ...c.details.phones].map((w) => w.waarde) : []), ...(c.details?.adressen ?? []).flatMap((a) => [a.straat, a.plaats]), c.details?.bedrijf, c.details?.notitie].join(" "));
  function draw() {
    const namen = new Map(rows.flatMap((c) => c.details?.groepen ?? []).map((g) => [g.toLowerCase(), g]));
    if (!namen.has(groep)) groep = "";
    const boeken = delen.adresboeken.alle(); boek = boeken.find((b) => boek && (b.id === boek || b.was === boek))?.id ?? null; // `was`: zonder verbinding gemaakt, nu met zijn echte nummer
    const stand = JSON.stringify([boek, boeken, delen.omgevingen.open()?.id]); // alleen bij iets nieuws: anders verdwijnt wat je net koos
    if (!form.elements.id.value && stand !== boekStand) { boekStand = stand; boekVak.innerHTML = delen.adresboeken.keuze(boek); }
    groepen.hidden = false;
    groepen.innerHTML = boeken.map((b) => `<button type="button" data-boek="${b.id}" aria-pressed="${b.id === boek}">${icoon("contacten", "klein")} ${esc(b.naam)}</button>`).join("") + (boek ? `<button type="button" data-boek-meer>${icoon("delen", "klein")} Delen en wijzigen</button>` : `<button type="button" data-boek-nieuw>${icoon("plus", "klein")} Adresboek</button>`) + [...namen].sort((a, b) => a[1].localeCompare(b[1], "nl")).map(([k, n]) => `<button type="button" data-groep="${esc(k)}" aria-pressed="${k === groep}">${esc(n)}</button>`).join("") + (groep && rows.some((c) => inGroep(c) && c.email) ? `<button type="button" data-groep-mail>${icoon("mail", "klein")} Groep mailen</button>` : "");
    const small = phoneScreen(), g = gedrag();
    form.querySelector("[type=reset]").textContent = small ? "Terug" : "Nieuw contact";
    lijst = opVolgorde(rows.filter((c) => inGroep(c) && (!zoek || tekst(c).includes(zoek))), g);
    bladen = small && g.bladeren === "blad" ? inBladen(lijst, maten(g)) : [lijst];
    pagina = houvast ? Math.max(0, bladen.findIndex((b) => b.some((r) => r.c.id === houvast))) : 0;
    blad();
  }
  function blad() {
    const g = gedrag(); houvast = pagina ? bladen[pagina][0].c.id : null;
    pager.hidden = bladen.length < 2; pager.querySelector("span").textContent = `${pagina + 1} van ${bladen.length}`;
    pager.querySelector('[data-blad="-1"]').disabled = !pagina; pager.querySelector('[data-blad="1"]').disabled = pagina >= bladen.length - 1;
    letters.teken(g.letterbalk === "ja" ? lettersVan(lijst) : [], bladen.length > 1 ? lettersVan(bladen[pagina]) : []);
    root.innerHTML = lijst.length ? rijen(bladen[pagina], g) : `<ul class="feature-list"><li>${zoek ? "Niets gevonden." : `Je adresboek is nog leeg.${delen.telefooncontacten.aanbod() ? ' <a href="#instellingen/telefoon">Ophalen van je telefoon</a>' : ""} <a href="#instellingen/vandaan">Ophalen uit Google, Outlook of iCloud</a>`}</li></ul>`;
  }
  /** Hoe hoog een rij op de telefoon is, en wat er tussen de knoppen erboven en de balk onderaan past. Een lange regel onder de naam loopt door op de volgende. */
  function maten(g) {
    const boven = vak.getBoundingClientRect().top + tab.scrollTop, ruimte = Math.max(270, schermHoogte() - (boven > 60 ? boven : 178) - 124), kop = g.kopjes === "letter" ? 0 : 30;
    if (g.vorm === "tegels") return { ruimte, kop, rij: () => (g.ruimte === "compact" ? 92 : 118), per: Math.max(1, Math.floor((innerWidth - (kop ? 56 : 80)) / 102)) };
    const breed = innerWidth - 160, rij = g.ruimte === "compact" ? 51 : 67; return { ruimte, kop, rij: (r) => rij + (regelVan(r.c, g).length * 6.7 > breed ? 19 : 0) };
  }
  let sprong = 0; for (const wat of ["wheel", "touchstart", "keydown"]) tab.addEventListener(wat, (e) => { if (!letters.balk.contains(e.target)) sprong++; }, { passive: true }); // wie zelf schuift, gaat voor
  /** Naar de eerste met deze letter: de bladzijde waar die op staat, of ernaartoe schuiven. */
  function naarLetter(l) {
    if (bladen.length > 1) { pagina = Math.max(0, bladen.findIndex((b) => b.some((r) => r.letter === l))); return blad(); }
    const li = root.querySelector(`li[data-letter="${CSS.escape(l)}"]`), sectie = li?.closest("section");
    const doel = sectie?.querySelector("li") === li ? sectie : li, mijn = ++sprong; let nog = 60, stil = 0;
    // In een groot adresboek krijgt een rij pas zijn echte hoogte als hij in beeld komt. Blijf dus richten tot de plek een paar beelden lang gelijk is.
    const schuif = () => {
      if (mijn !== sprong || !doel?.isConnected) return;
      const was = tab.scrollTop; doel.scrollIntoView({ block: "start" }); stil = Math.abs(tab.scrollTop - was) < 1 ? stil + 1 : 0;
      if (--nog && stil < 5) requestAnimationFrame(schuif);
    };
    schuif();
  }
  async function load() {
    void delen.gezin.refresh();
    try { [rows] = await Promise.all([api("/api/contacts"), delen.adresboeken.haal()]);
      draw(); dubbel.kijk();
    } catch (err) { status.textContent = err.message; }
  }
  form.onsubmit = async (e) => {
    e.preventDefault(); const f = form.elements, id = f.id.value;
    try { const details = lees(), r = await api(id ? `/api/contacts/${id}` : "/api/contacts", { method: id ? "PUT" : "POST", body: { name: f.name.value, email: f.email.value, phone: f.phone.value, details, ...foto.lees(), ...(f.boek ? { boek: f.boek.value === "nieuw" ? await delen.omgevingen.thuis("adresboek") || null : Number(f.boek.value) || null } : {}), ...(id ? { revision: Number(f.revision.value) } : {}) } });
      form.reset(); edit(false); status.textContent = r.queued ? "Wijziging staat op dit apparaat in de wachtrij." : "Contact opgeslagen."; load();
    } catch (err) { status.textContent = err.message; }
  };
  const bewerk = (c) => {
    for (const key of ["id", "revision", "name", "email", "phone"]) form.elements[key].value = c[key] ?? "";
    foto.vul(c);
    vul({ ...LEEG, ...(c.details ?? { emails: c.email ? [{ waarde: c.email, soort: "" }] : [], phones: c.phone ? [{ waarde: c.phone, soort: "" }] : [] }) });
    boekVak.innerHTML = delen.adresboeken.keuze(c.boek ?? 0);
    edit(true); alleenKijken(!!c.kijken); if (!phoneScreen()) form.elements.name.focus(); scrollTo(0, 0);
  };
  /** Een contact uit een adresboek dat je alleen mag bekijken. */
  function alleenKijken(kijk) {
    form.classList.toggle("kijken", kijk);
    for (const el of form.querySelectorAll("input, select, textarea")) el.disabled = kijk;
    for (const el of [form.querySelector("button.primary"), nog, ...form.querySelectorAll("[data-rij-weg], [data-nog-adres]")]) el.hidden = kijk;
    foto.alleenKijken(kijk); weg.hidden = kijk || !form.elements.id.value; naar.innerHTML = form.elements.id.value ? delen.verplaatsen.knop(false, form) : "";
    if (kijk) status.textContent = "Dit contact mag je alleen bekijken.";
  }
  /** Vanuit zoeken: haal de nieuwste versie op en open dit contact. */
  async function open(id) {
    await load(); const c = rows.find((r) => r.id === id);
    if (c) bewerk(c); else status.textContent = "Dit contact bestaat niet meer.";
  }
  root.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b) return; const c = rows.find((r) => r.id === (b.dataset.edit ?? b.dataset.mail ?? b.dataset.delete)); if (!c) return;
    if (b.dataset.edit) bewerk(c);
    if (b.dataset.mail) delen.mail.open({ to: [c.email] });
    if (b.dataset.delete) await verwijder(c);
  };
  async function verwijder(c) {
    try { const r = await api(`/api/contacts/${c.id}`, { method: "DELETE", headers: { "If-Match": `"contact-${c.id}-${c.revision}"` } });
      load(); melding(`${c.name} is verwijderd.`, r.kaart && (async () => { await api("/api/contacts/terugzetten", { method: "POST", body: { kaart: r.kaart, ...(r.boek ? { boek: r.boek } : {}) } }); await load(); })); return true;
    } catch (err) { status.textContent = err.message; return false; }
  };
  form.querySelector("[type=reset]").addEventListener("click", () => edit(false));
  form.onreset = () => { queueMicrotask(() => { form.elements.id.value = ""; form.elements.revision.value = ""; alleenKijken(false); foto.vul(null); vul(LEEG); boekVak.innerHTML = delen.adresboeken.keuze(boek); }); };
  foto.vul(null); vul(LEEG);
  return { load, ververs: load, open, teken: draw, async toonBoek(id) { boek = id; houvast = null; await load(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createContacts };
