import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

const KEUZE = "eigen-postvak", LAAT_ZO = "eigen-postvak-samen";
/** Alleen deze verzoeken gaan over het gekozen postvak; concepten, voorkeuren en versturen regelen het zelf. */
const PER_POSTVAK = /^\/api\/mail\/(messages|folders|labels|bulk|rules|outbox)(?=\/|\?|$)/, SAMEN = /^\/api\/mail\/(messages\?|folders(\?|$))/, EEN_BERICHT = /^\/api\/mail\/messages\/\d/;

/**
 * Extra postvakken naast je eigen: een tweede adres, een gekopieerd postvak (Outlook, Gmail) of een adres dat je met
 * anderen deelt. Hier staat welk postvak je bekijkt, en het scherm om ze te beheren. Zonder extra postvakken ziet Mail
 * er precies zo uit als altijd.
 */
export function createPostvakken({ api, esc, me, section, reloadMail, gekozen, omgevingen, verplaatsen }) {
  const root = section("postvakken", "Postvakken"), dialog = document.createElement("dialog");
  dialog.className = "dlg"; dialog.id = "postvakDlg"; document.body.append(dialog);
  let data = null, keuze = "alle", gevraagd = 0;
  const plaats = new Map(); // bericht → postvak
  /** Van wie jij de mail doet (src/machtigen). Mag je die ook lezen, dan staat dat postvak bij de jouwe, maar nooit tussen je eigen mail. */
  const namens = () => data?.namens ?? [], vanAnder = (id) => namens().some((b) => b.id === id);
  const mijn = () => [...(data?.boxes ?? []).filter((b) => b.member), ...namens().filter((b) => b.lezen).map((b) => ({ ...b, name: `Mail van ${b.name}`, kind: "namens", members: [] }))], meer = () => mijn().length > 0;
  /** Is er meer dan je eigen postvak om samen te laten zien? */
  const samenTeZien = () => mijn().some((b) => b.kind !== "namens");
  const eigen = () => data?.own.id ?? me()?.id, vind = (id) => mijn().find((b) => b.id === id);
  const huidig = () => {
    if (!meer()) return eigen();
    // Hoort er maar één postvak bij de open omgeving, dan gaat alles daarover: ook je handtekening en je mailregels.
    if (!vanAnder(keuze) && !samenTeZien()) return eigen();
    const in_ = omgevingen().open() ? hier() : []; return in_.length === 1 ? in_[0].id : keuze === "alle" || (in_.length && !in_.some((b) => b.id === keuze)) ? "alle" : keuze;
  };
  /** Het ene postvak waar labels, regels en nieuwe mail over gaan; bij alles samen is dat je eigen postvak. */
  const doel = () => (huidig() !== "alle" ? huidig() : hier().find((b) => b.id === eigen() || b.kind === "adres")?.id ?? eigen());
  /** De postvakken in de open omgeving, je eigen postvak eerst. */
  /** Van welk postvak je de lijst ziet. In een omgeving zijn dat ze allemaal samen, tenzij je er zelf één koos: er kan ook een gesprek uit een ander postvak staan. */
  const lijstVan = () => { if (!omgevingen().open()) return huidig(); const in_ = hier(); return keuze !== "alle" && in_.length > 1 && in_.some((b) => b.id === keuze) ? keuze : "alle"; };
  const hier = () => [...(data ? [data.own] : []), ...mijn()].filter((b) => omgevingen().hoort("postvak", b.id));
  const metPostvak = (path, id) => `${path}${path.includes("?") ? "&" : "?"}postvak=${id}`;
  const naam = (id) => (id === eigen() ? "Mijn postvak" : vind(id)?.name ?? "");
  const adres = () => data?.own.address ?? me()?.address ?? "";
  const extra = () => data?.own.adressen ?? [];
  /** Waar je vanuit kunt sturen: je eigen postvak en de gedeelde adressen. */
  const afzenders = () => [{ id: eigen(), address: adres() }, ...kanVersturen()];
  /** Bij een antwoord: het extra adres waar deze mail op binnenkwam, dan gaat het antwoord daar ook vanaf. */
  const binnenOp = (m) => { const box = m.postvak === undefined || m.postvak === eigen() ? extra() : vind(m.postvak)?.adressen ?? [], naar = JSON.stringify([m.to_addrs, m.cc_addrs]).toLowerCase(); return box.find((a) => naar.includes(`"${a.toLowerCase()}"`) || naar.includes(`\\"${a.toLowerCase()}\\"`)); };
  const kanVersturen = () => mijn().filter((b) => b.kind === "adres");

  /** Zet het gekozen postvak achter een verzoek van Mail. */
  function pad(path) {
    if (!meer() || !PER_POSTVAK.test(path) || EEN_BERICHT.test(path) || /[?&]postvak=/.test(path)) return path;
    const id = SAMEN.test(path) ? lijstVan() : huidig();
    if (id === "alle") return SAMEN.test(path) ? metPostvak(path, "alle") : path;
    return id === eigen() && !(SAMEN.test(path) && omgevingen().open()) ? path : metPostvak(path, id);
  }

  async function load() {
    gevraagd = Date.now();
    try { data = await api("/api/postvakken"); } catch { return; } // een oudere server of geen verbinding: alleen je eigen postvak
    const bewaard = localStorage.getItem(KEUZE); keuze = bewaard && bewaard !== "alle" && (Number(bewaard) === eigen() || vind(Number(bewaard))) ? Number(bewaard) : "alle";
    teken();
  }
  /** In een omgeving alleen wat daar hoort. */
  const ongelezen = (b) => { const o = omgevingen().open(); return (o ? b.per ? b.per[o.id] : omgevingen().hoort("postvak", b.id) && b.unread : b.unread) || 0; };
  function teken() {
    if (!data) return;
    const kies = document.querySelector("#postvakKeuze"), nu = String(huidig());
    const vakken = hier().map((b) => ({ ...b, unread: ongelezen(b) })), alles = [data.own, ...mijn()].reduce((n, b) => n + (b.kind === "namens" ? 0 : ongelezen(b)), 0), optie = (id, label, n) => `<option value="${id}" ${String(id) === nu ? "selected" : ""}>${esc(label)}${n ? ` (${n})` : ""}</option>`;
    kies.hidden = !meer() || vakken.length < 2;
    kies.innerHTML = meer() ? (samenTeZien() ? optie("alle", "Alle postvakken", alles) : "") + vakken.map((b) => optie(b.id, naam(b.id), b.unread)).join("") : "";
    tekenBalk(nu, alles, vakken);
    // Regels, nieuwsbrieven en wegwerpadressen regelt iedereen zelf.
    for (const k of ["rules", "nieuws", "wegwerp"]) document.querySelector(`.side-tools [data-kind=${k}]`)?.toggleAttribute("hidden", vanAnder(Number(nu)));
    document.querySelector("#mailQ").placeholder = meer() && nu !== "alle" ? `Zoeken in ${naam(Number(nu)) === "Mijn postvak" ? "mijn postvak" : naam(Number(nu))}` : "Zoeken in mail";
  }
  /** Boven de berichten: op de telefoon de postvakken als knoppen, of het voorstel om mail van elders apart te zetten. */
  function tekenBalk(nu, alles, vakken) {
    const balk = document.querySelector("#postvakBalk"), los = !meer() && samen().length > 0 && localStorage.getItem(LAAT_ZO) !== adressen();
    const knop = (id, label, n) => `<button type="button" data-postvak="${id}" data-geen-icoon aria-pressed="${String(id) === nu}"><span>${esc(label)}</span>${n ? `<b>${Number(n)}</b>` : ""}</button>`;
    balk.hidden = meer() ? vakken.length < 2 : !los; balk.classList.toggle("voorstel", los);
    const html = meer() ? (samenTeZien() ? knop("alle", "Alles", alles) : "") + vakken.map((b) => knop(b.id, naam(b.id), b.unread)).join("")
      : los ? `<span class="grow">${samen().length > 1 ? "Mail van elders staat tussen je eigen mail." : `Mail van ${esc(samen()[0].address)} staat tussen je eigen mail.`}</span><button type="button" class="ghost" data-apart>Apart zetten</button><button type="button" class="ghost icoonknop" data-zo title="Zo laten" aria-label="Zo laten">${icoon("sluit")}</button>` : "";
    if (balk.dataset.html === html) return; // niet onder je vinger vandaan opnieuw tekenen
    balk.innerHTML = balk.dataset.html = html;
    balk.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  /** Mail van elders die nu tussen je eigen mail staat (alleen de eigenaar kopieert mail). */
  const samen = () => data?.samen ?? [], adressen = () => samen().map((s) => s.address).join();
  /** Geeft die mail een eigen postvak. Wat al opgehaald is verhuist vanzelf mee, in de volgende ronde van het kopiëren. */
  async function zetApart(knop) {
    knop.disabled = true;
    try {
      for (const s of samen()) await api(s.id === "gmail" ? "/api/gmail" : `/api/mail-kopie/${s.id}`, { method: s.id === "gmail" ? "PUT" : "PATCH", body: { apart: true } });
      melding("Je mail wordt nu gesplitst. Dat kan een paar minuten duren.");
    } catch (err) { melding(err.message); }
    await load(); reloadMail();
  }
  function kies(waarde) {
    keuze = waarde === "alle" ? "alle" : Number(waarde);
    try { localStorage.setItem(KEUZE, String(keuze)); } catch { /* dan onthoudt dit apparaat het niet */ }
    teken();
  }
  let bezig = null;
  /** Zie je een postvak dat je niet meer hebt (iemand trok het in), dan ga je terug naar je eigen mail. */
  const nogVanMij = () => { if (keuze === "alle" || keuze === eigen() || vind(keuze)) return; kies("alle"); gekozen(); };
  /** De aantallen in de keuzelijst bijwerken, zonder dat elk scherm dat apart hoeft te vragen. Heb je alleen je eigen postvak, dan af en toe: misschien kwam er een bij. */
  const ververs = () => {
    if (!meer() && Date.now() - gevraagd < 60_000) return;
    gevraagd = Date.now(); bezig ??= api("/api/postvakken").then((d) => { data = d; if (document.activeElement?.id !== "postvakKeuze") teken(); nogVanMij(); }).catch(() => {}).finally(() => { bezig = null; });
  };

  /** Onthoudt van deze berichten in welk postvak ze zitten, voor wat je er daarna mee doet. */
  const onthoud = (rows) => { for (const m of rows) if (m.postvak) plaats.set(m.id, m.postvak); };
  /** Veel berichten tegelijk aanpassen: per postvak apart, en de server neemt er 200 tegelijk. */
  async function bulk(ids, body) {
    const groepen = new Map(), before = [];
    for (const id of ids) { const p = plaats.get(id) ?? eigen(); groepen.set(p, [...(groepen.get(p) ?? []), id]); }
    for (const [p, van] of groepen) for (let i = 0; i < van.length; i += 200) {
      before.push(...(await api(p === eigen() ? "/api/mail/bulk" : metPostvak("/api/mail/bulk", p), { method: "POST", body: { ids: van.slice(i, i + 200), ...body } })).before);
    }
    return before;
  }
  /** Naast een bericht: in welk postvak het zit, alleen als dat niet vanzelf spreekt. */
  const merk = (m) => (lijstVan() === "alle" && m.postvak && m.postvak !== (omgevingen().open() && hier()[0]?.id || eigen()) && naam(m.postvak) ? `<span class="vak">${esc(naam(m.postvak))}</span> ` : "");

  // ───────── Beheren ─────────
  const kop = (titel) => `<div class="row"><h2 class="grow">${esc(titel)}</h2><button type="button" class="ghost" data-close>Sluiten</button></div>`;
  const wie = (gekozen) => (data.people.length < 2 ? "" : `<fieldset class="postvak-leden"><legend>Wie erin mag</legend>${data.people.map((p) => `<label class="check"><input type="checkbox" name="lid" value="${p.id}" ${gekozen.includes(p.id) ? "checked" : ""}> ${esc(p.name)}</label>`).join("")}</fieldset>`);
  const leden = (form) => { const vakjes = [...form.querySelectorAll("[name=lid]")]; return vakjes.length ? vakjes.filter((v) => v.checked).map((v) => Number(v.value)) : null; };
  const uitleg = (b) => [b.address !== b.name && b.address, b.adressen?.join(", "), b.members.length > 1 ? `gedeeld met ${b.members.filter((m) => m.id !== eigen()).map((m) => m.name).join(", ")}` : b.kind === "kopie" ? "kopie" : ""].filter(Boolean).join(", ");
  function render(tekst = "") {
    if (!data) { root.innerHTML = `<h2>Postvakken</h2><p>Postvakken laden lukt nu niet. Probeer het zo nog eens.</p>`; return; }
    root.innerHTML = `<h2>Postvakken</h2><p class="muted">Een tweede adres, of een adres dat je samen leest en beantwoordt.</p><p class="form-msg ok" role="status">${esc(tekst)}</p>
      <ul class="meer-group">${data.boxes.map((b) => `<li><button type="button" class="meer-row" data-open="${b.id}">${icoon(b.members.length > 1 ? "personen" : "mail")}<span class="grow">${esc(b.name)}<small>${esc(uitleg(b))}</small></span>${icoon("rechts", "chev")}</button></li>`).join("") || '<li class="muted postvak-leeg">Je hebt alleen je eigen postvak.</li>'}</ul>
      ${samen().map((s) => `<p class="muted">Mail van ${esc(s.address)} staat tussen je eigen mail.</p>`).join("")}${samen().length ? '<div class="row-actions"><button type="button" class="ghost" data-apart>Apart zetten</button></div>' : ""}
      ${data.manage ? `${data.reason ? `<p class="muted">${esc(data.reason)}</p>` : ""}<div class="row-actions"><button type="button" class="primary" data-nieuw ${data.reason ? "disabled" : ""}>Nieuw postvak</button></div>` : ""}
      <ul class="meer-group">${[["mailstart", "ophalen", "Oude mail ophalen", "Van je vorige mailadres"], ["namens", "persoon-erbij", "Namens een ander mailen", "Iemand je mail laten doen, of andersom"]].map(([sec, i, naam, sub]) => `<li><a class="meer-row" href="#instellingen/${sec}">${icoon(i)}<span class="grow">${naam}<small>${sub}</small></span>${icoon("rechts", "chev")}</a></li>`).join("")}${omgevingen().meer() ? `<li><button type="button" class="meer-row" data-omgeving>${icoon("wissel")}<span class="grow">Hele postvak naar een andere omgeving<small>Bijvoorbeeld van privé naar zakelijk</small></span>${icoon("rechts", "chev")}</button></li>` : ""}</ul>`;
    root.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if ("nieuw" in b.dataset) nieuw(); else if ("omgeving" in b.dataset) { if (data.boxes.some((x) => x.member)) verplaatsen().open(); else void verplaatsen().postvak(); } else if ("apart" in b.dataset) zetApart(b).then(() => render()); else if (b.dataset.open) toon(data.boxes.find((x) => x.id === Number(b.dataset.open)));
    };
  }
  /** Bewaart, werkt Mail bij en laat het overzicht weer zien. */
  async function bewaar(werk, tekst) {
    const knoppen = [...dialog.querySelectorAll("button")]; knoppen.forEach((b) => (b.disabled = true));
    try {
      data = await werk(); if (keuze !== "alle" && keuze !== eigen() && !vind(keuze)) kies("alle");
      teken(); render(tekst); dialog.close(); reloadMail();
    } catch (err) { dialog.querySelector(".error").textContent = err.message; } finally { knoppen.forEach((b) => (b.disabled = false)); }
  }
  dialog.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) dialog.close(); });

  function nieuw() {
    dialog.innerHTML = `${kop("Nieuw postvak")}<form><label>Naam<input name="name" required maxlength="60" autocomplete="off" placeholder="Bijvoorbeeld Club"></label>
      <label>Adres<span class="postvak-adres"><input name="localpart" required maxlength="64" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Bijv. club"><span>@${esc(data.domain)}</span></span></label>
      ${wie([eigen()])}<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Maken</button></div></form>`;
    const form = dialog.querySelector("form"), f = form.elements; let zelf = false;
    f.localpart.oninput = () => { zelf = true; };
    f.name.oninput = () => { if (!zelf) f.localpart.value = f.name.value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); };
    form.onsubmit = (e) => { e.preventDefault(); bewaar(() => api("/api/postvakken", { method: "POST", body: { name: f.name.value, localpart: f.localpart.value, members: leden(form) ?? [eigen()] } }), `${f.name.value.trim()} is klaar. Je vindt het bovenaan in Mail.`); };
    dialog.showModal();
  }

  async function toon(b) {
    const beheer = data.manage && !b.groep, verstuurt = b.member && b.kind === "adres", prefs = metPostvak("/api/mail/prefs", b.id);
    const teken = verstuurt ? (await api(prefs).catch(() => null))?.signature ?? "" : "";
    dialog.innerHTML = `${kop(b.name)}<p class="muted">${esc(b.address)}</p><form>
      ${beheer ? `<label>Naam<input name="name" required maxlength="60" autocomplete="off" value="${esc(b.name)}"></label>${wie(b.members.map((m) => m.id))}` : `<p>Samen met ${esc(b.members.filter((m) => m.id !== eigen()).map((m) => m.name).join(", ") || "niemand anders")}.</p>${b.groep ? '<p class="muted">Dit postvak is van een groep. Wie erin mag, regel je bij <a href="#instellingen/groepen" data-close>Groepen</a>.</p>' : ""}`}
      ${b.member ? `<label class="check"><input type="checkbox" name="notify" ${b.notify ? "checked" : ""}> Meldingen bij nieuwe mail</label>` : ""}
      ${verstuurt ? `<label>Handtekening<textarea name="signature" rows="2" maxlength="2000">${esc(teken)}</textarea></label>
        <details><summary>In een mailprogramma</summary><p class="muted">Lees dit postvak ook in Outlook of Thunderbird. Je krijgt de stappen en een eigen wachtwoord bij <a href="#instellingen/mailprogramma">Mailprogramma's</a>; kies daar ${esc(b.address)}.</p></details>` : ""}
      ${b.member ? verplaatsen().knop(true) : ""}
      ${b.kind === "kopie" ? '<p class="muted">Dit is een kopie. Antwoorden gaan vanuit je eigen adres.</p>' : ""}
      <p class="error" role="alert"></p><div class="row">${beheer ? '<button type="button" class="ghost danger" data-weg>Verwijderen</button>' : ""}<span class="grow"></span><button class="primary">Opslaan</button></div></form>`;
    const form = dialog.querySelector("form"), f = form.elements;
    form.onsubmit = (e) => { e.preventDefault(); bewaar(async () => {
      let d = data;
      // Eerst wat alleen kan zolang je er zelf in zit, dan pas wie erin mag.
      if (verstuurt && f.signature.value !== teken) await api(prefs, { method: "PUT", body: { signature: f.signature.value } });
      if (b.member && f.notify.checked !== b.notify) d = await api(`/api/postvakken/${b.id}/melding`, { method: "PUT", body: { on: f.notify.checked } });
      if (beheer) d = await api(`/api/postvakken/${b.id}`, { method: "PATCH", body: { name: f.name.value, ...(leden(form) ? { members: leden(form) } : {}) } });
      return d;
    }, "Opgeslagen."); };
    const naar = dialog.querySelector("[data-naar]"); if (naar) naar.onclick = () => { dialog.close(); void verplaatsen().postvak(b.id); };
    const weg = dialog.querySelector("[data-weg]"); if (weg) weg.onclick = () => verwijder(b);
    dialog.showModal();
  }

  function verwijder(b) {
    dialog.innerHTML = `${kop(`${b.name} verwijderen`)}<form><p>Alle mail in dit postvak gaat weg, voor iedereen. Dit kun je niet terugdraaien.</p>
      <label>Typ ter bevestiging ${esc(b.address)}<input name="confirm" required autocomplete="off" autocapitalize="none" spellcheck="false"></label><p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button class="primary danger">Verwijderen</button></div></form>`;
    dialog.querySelector("form").onsubmit = (e) => { e.preventDefault(); const confirm = e.target.elements.confirm.value; bewaar(() => api(`/api/postvakken/${b.id}`, { method: "DELETE", body: { confirm } }), `${b.name} is verwijderd.`); };
  }

  document.querySelector("#postvakBalk").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.postvak) { kies(b.dataset.postvak); gekozen(); }
    else if ("apart" in b.dataset) zetApart(b);
    else { try { localStorage.setItem(LAAT_ZO, adressen()); } catch { /* dan komt het voorstel terug */ } teken(); }
  };
  document.querySelector("#postvakKeuze").onchange = (e) => { kies(e.target.value); gekozen(); };
  /** Zit er behalve jij nog iemand in dit extra postvak? */
  const gedeeld = (id) => (vind(id)?.members.length ?? 0) > 1;
  return { namens, vanAnder, afzenders, binnenOp, gedeeld, teken, kies, lijst: mijn, load, ververs, pad, huidig, alle: () => [eigen(), ...mijn().filter((b) => b.kind !== "namens").map((b) => b.id)], doel, eigen, meer, naam, merk, open: (id) => { kies(id); gekozen(); location.hash = "mail"; }, nieuw: async () => { await load(); render(); if (data?.manage && !data.reason) nieuw(); }, onthoud, bulk, metPostvak, kanVersturen, adres, extra,
    show: async (name) => { if (name !== "postvakken") return; await load(); render(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createPostvakken({ ...c, gekozen: c.postvakGekozen, omgevingen: () => delen.omgevingen, verplaatsen: () => delen.verplaatsen }), instellingen: (d, naam) => d.show(naam) };
