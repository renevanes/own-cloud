import { icoon } from "/shared/iconen.js";

const PER_KEER = 8;
/**
 * Nieuwsbrieven afmelden en afzenders blokkeren (src/mail/nieuwsbrieven.ts): een lijst met alle afzenders van nieuwsbrieven,
 * en dezelfde knoppen in een geopend bericht. Alles wat iets weghaalt, is meteen terug te draaien.
 */
function createNieuwsbrieven({ api, esc, melding, postvakken, lijst: mail, houdBij }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "nieuwsDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), aantal = (n) => (n === 1 ? "1 bericht" : `${n} berichten`);
  const pad = (path, box) => (box && box !== postvakken.eigen() ? postvakken.metPostvak(path, box) : `${path}?postvak=${postvakken.eigen()}`);
  const post = (path, box, body = {}) => api(pad(path, box), { method: "POST", body });
  const kop = (titel, terug) => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-act="lijst" aria-label="Terug">${icoon("links")}</button>` : ""}<h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-act="sluit" aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  let rijen = [], dicht = [], bezig = false, inLijst = false, tonen = PER_KEER;

  // ───────── Doen ─────────

  const weg = (r) => r.weg.inbox.length + r.weg.archive.length;
  async function blokkeer(a, na) {
    const r = await post("/api/mail/geblokkeerd", a.postvak, { adres: a.adres, naam: (a.naam ?? "").slice(0, 200) }), n = weg(r);
    mail.changed(); na?.();
    melding(n ? `${a.naam || a.adres} is geblokkeerd. ${aantal(n)} naar de prullenbak.` : `${a.naam || a.adres} is geblokkeerd.`, async () => { await post("/api/mail/geblokkeerd/terug", a.postvak, { adres: a.adres, ...r.weg }); mail.changed(); na?.(); });
  }
  async function meldAf(a, na) {
    await api(`/api/mail/messages/${a.id}/afmelden`, { method: "POST", body: {} });
    na?.();
    melding(a.manier === "web" ? "Maak het afmelden af op de pagina die openging." : a.manier === "mail" ? "Afgemeld met een mail aan de afzender." : `Je bent afgemeld bij ${a.naam || a.adres}.`);
  }
  async function ruimOp(a, na) {
    const r = await post("/api/mail/nieuwsbrieven/opruimen", a.postvak, { adres: a.adres });
    mail.changed(); na?.();
    melding(`${aantal(weg(r))} naar de prullenbak.`, async () => { await post("/api/mail/geblokkeerd/terug", a.postvak, r.weg); mail.changed(); na?.(); });
  }
  /** Een link als afmelden op de site van de afzender gaat: die moet uit de tik zelf open, anders houdt de browser hem tegen. */
  const afmeldknop = (a, cls, inhoud) => (a.manier === "web" ? `<a class="${cls}" href="${esc(a.web)}" target="_blank" rel="noopener noreferrer" data-act="afmelden">${inhoud}</a>` : `<button type="button" class="${cls}" data-act="afmelden">${inhoud}</button>`);

  // ───────── De lijst ─────────

  async function haal() {
    const boxen = postvakken.huidig() === "alle" ? postvakken.alle() : [postvakken.huidig()];
    const alles = await Promise.all(boxen.map(async (b) => ({ b, d: await api(pad("/api/mail/nieuwsbrieven", b)) })));
    rijen = alles.flatMap(({ b, d }) => d.lijst.map((r) => ({ ...r, postvak: b }))).sort((x, y) => y.aantal - x.aantal);
    dicht = alles.flatMap(({ b, d }) => d.geblokkeerd.map((r) => ({ ...r, postvak: b }))); bezig = alles.some(({ d }) => d.bezig);
  }
  const datum = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
  function teken() {
    inLijst = true;
    dialog.innerHTML = `${kop("Nieuwsbrieven")}<p class="muted">${bezig ? "Je mail van het afgelopen jaar wordt nog doorzocht. De lijst groeit vanzelf." : rijen.length ? "Wie je het afgelopen jaar het meest schreef, staat bovenaan." : "Er zijn geen nieuwsbrieven gevonden."}</p>
      <ul class="files-acts">${rijen.slice(0, tonen).map((r, i) => `<li><button type="button" class="meer-row" data-rij="${i}"><span class="grow">${esc(r.naam || r.adres)}<br><small class="muted">${aantal(r.aantal)}, laatste op ${datum(r.laatste)}${r.afgemeld ? `, afgemeld op ${datum(r.afgemeld)}` : ""}</small></span>${icoon("rechts", "klein")}</button></li>`).join("")}</ul>
      <p class="error" role="alert"></p><div class="row">${rijen.length > tonen ? `<button type="button" class="ghost" data-act="meer">Meer tonen</button>` : ""}<span class="grow"></span>${dicht.length ? `<button type="button" class="ghost" data-act="dicht">Geblokkeerd (${dicht.length})</button>` : ""}</div>`;
  }
  function een(r) {
    inLijst = false;
    dialog.innerHTML = `${kop(r.naam || r.adres, true)}<p class="muted">${esc(r.adres)}</p><ul class="files-acts">
      ${r.manier ? `<li>${afmeldknop(r, "meer-row", `${icoon("mail")}<span class="grow">${r.afgemeld ? "Opnieuw afmelden" : "Afmelden"}</span>`)}</li>` : ""}
      ${r.op ? `<li><button type="button" class="meer-row" data-act="opruimen">${icoon("prullenbak")}<span class="grow">${r.op === 1 ? "1 bericht opruimen" : `${r.op} berichten opruimen`}</span></button></li>` : ""}
      <li><button type="button" class="meer-row danger" data-act="blokkeer">${icoon("spam")}<span class="grow">Afzender blokkeren</span></button></li></ul>
      ${r.manier ? "" : `<p class="muted">Afmelden kan hier alleen met een mail, en mail naar buiten staat uit.</p>`}<p class="error" role="alert"></p>`;
    dialog.dataset.wie = String(rijen.indexOf(r));
  }
  function geblokkeerd() {
    inLijst = false;
    dialog.innerHTML = `${kop("Geblokkeerd", true)}<p class="muted">Nieuwe mail van deze afzenders gaat meteen naar de prullenbak.</p>
      <ul class="feature-list">${dicht.map((r, i) => `<li><span class="grow">${esc(r.naam || r.adres)}${r.naam ? `<br><small class="muted">${esc(r.adres)}</small>` : ""}</span><button type="button" class="ghost" data-toelaten="${i}">Toelaten</button></li>`).join("")}</ul><p class="error" role="alert"></p>`;
  }
  houdBij(() => dialog.open && inLijst && bezig, async () => { await haal(); if (dialog.open && inLijst) teken(); return bezig; });
  const opnieuw = async () => { if (!dialog.open) return; await haal(); teken(); };
  dialog.onclick = async (e) => {
    if (e.target === dialog) return dialog.close();
    const b = e.target.closest("[data-act],[data-rij],[data-toelaten]"); if (!b) return;
    const a = b.dataset.act, r = rijen[Number(dialog.dataset.wie)];
    if (a === "sluit") return dialog.close();
    if (b.dataset.rij) return een(rijen[Number(b.dataset.rij)]);
    if (a === "lijst") return teken();
    if (a === "dicht") return geblokkeerd();
    if (a === "meer") { tonen += 20; return teken(); }
    b.disabled = true;
    try {
      if (b.dataset.toelaten) { const wie = dicht[Number(b.dataset.toelaten)]; await post("/api/mail/geblokkeerd/terug", wie.postvak, { adres: wie.adres }); await haal(); if (dicht.length) geblokkeerd(); else teken(); }
      if (a === "afmelden") await meldAf(r, opnieuw);
      if (a === "opruimen") await ruimOp(r, opnieuw);
      if (a === "blokkeer") await blokkeer(r, opnieuw);
    } catch (err) { const p = $(".error"); if (p) p.textContent = err.message; } finally { b.disabled = false; }
  };
  async function open() {
    tonen = PER_KEER; dialog.innerHTML = `${kop("Nieuwsbrieven")}<p class="muted">Laden…</p><p class="error" role="alert"></p>`; if (!dialog.open) dialog.showModal();
    try { await haal(); teken(); } catch (err) { $(".error").textContent = err.message; }
  }

  // ───────── In een geopend bericht ─────────

  const van = (m) => ({ id: m.id, adres: m.from_addr, naam: m.from_name, postvak: m.postvak, manier: m.nieuwsbrief?.manier, web: m.nieuwsbrief?.web });
  const eigen = (m) => ["sent", "drafts"].includes(m.folder) || !m.from_addr;
  return {
    open,
    /** Boven een nieuwsbrief, of als de afzender geblokkeerd is. */
    regel(m) {
      if (eigen(m)) return "";
      if (m.geblokkeerd) return `<p class="note">Deze afzender is geblokkeerd. <button type="button" class="link" data-nieuws="toelaten">Toelaten</button></p>`;
      if (!m.nieuwsbrief?.manier) return "";
      return `<p class="muted" id="nieuwsRegel"><small>${m.afgemeld ? "Je hebt je afgemeld voor deze nieuwsbrief." : "Nieuwsbrief."} ${afmeldknop(van(m), "link", m.afgemeld ? "Opnieuw afmelden" : "Afmelden").replace('data-act="afmelden"', 'data-nieuws="afmelden"')}</small></p>`;
    },
    /** Bij de gegevens van de afzender. */
    knop: (m) => (eigen(m) || m.geblokkeerd || m.folder === "spam" ? "" : `<br><button type="button" class="link" data-nieuws="blokkeer">Afzender blokkeren</button>`),
    /** Een tik op een van deze knoppen; `sluit` sluit het bericht, `opnieuw` toont het nog eens. */
    async tik(e, m, sluit, opnieuw) {
      const b = e.target.closest("[data-nieuws]"); if (!b) return false;
      const doe = b.dataset.nieuws; b.disabled = true;
      try {
        if (doe === "afmelden") await meldAf(van(m), opnieuw);
        if (doe === "blokkeer") await blokkeer(van(m), m.folder === "inbox" ? sluit : opnieuw);
        if (doe === "toelaten") { await post("/api/mail/geblokkeerd/terug", m.postvak, { adres: m.from_addr }); opnieuw(); }
      } catch (err) { melding(err.message); } finally { b.disabled = false; }
      return true;
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createNieuwsbrieven({ ...c, postvakken: delen.postvakken }) };
