import { icoon } from "/shared/iconen.js";
import { toonGezien } from "./gezien.js";
import { uitleg } from "./nakijken.js";
import { createOntvangen } from "./ontvangen.js";

const RECHTEN = {
  file: ["Alleen kijken", "Samen wijzigen"], calendar: ["Alleen bekijken", "Samen wijzigen"], album: ["Alleen bekijken", "Ook foto's toevoegen"],
  addressbook: ["Alleen bekijken", "Samen wijzigen"],
  tasklist: ["Alleen bekijken", "Samen wijzigen"], note: ["Alleen bekijken", "Samen wijzigen"], wiki: ["Lezen en reageren", "Samen schrijven"],
};

const CLOUD = new Set(["calendar", "tasklist", "file", "album"]); // zie SOORTEN in src/verbonden/schaduw.ts
const GAST = new Set(["file", "tasklist", "calendar", "album"]); // zie VOOR_GASTEN in src/inlogregels.ts
/** Tot en met: die hele dag telt nog mee. */
const eindeVanDag = (dag) => { const d = new Date(`${dag}T00:00`); d.setDate(d.getDate() + 1); return d.getTime() - 1; };
const vandaag = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
let gasten = () => null;
/** Het onderdeel dat gasten uitnodigt (web/features/gasten.js). */
export const zetGasten = (f) => { gasten = f; };

/**
 * Delen met mensen in deze cloud, en met wie je kent in een andere cloud (verbonden.js): wie erbij kan, iemand uitnodigen en het delen stoppen. Voor een bestand of map ("file"),
 * een agenda ("calendar"), een album ("album"), een takenlijst ("tasklist"), een adresboek ("addressbook") of een notitie ("note"); `samen` = mag de ander ook wijzigen.
 */
export function createMensen({ api, esc, me, dialog, open, changed }) {
  const $ = (s) => dialog.querySelector(s), error = (err) => { $(".error").textContent = err.message; };
  return async function people({ kind, id, naam, samen = true, vorige = null }) {
    const [all, everyone] = await Promise.all([api("/api/sharing"), api("/api/sharing/people")]);
    if (vorige && !(dialog.open && vorige.isConnected)) return; // intussen gesloten, of er staat al iets anders in het venster
    const now = all.filter((s) => s.kind === kind && s.resource_id === id && s.beheer && s.member_id !== me().id), [read, write] = RECHTEN[kind];
    const others = everyone.filter((p) => (!p.cloud || p.soorten.includes(kind)) && !now.some((s) => s.member_id === p.id && s.status !== "declined"));
    const state = { invited: ", nog niet aangenomen", declined: ", afgewezen" };
    open(`<div class="row"><h3 class="grow">Delen met iemand</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div><p class="muted">${esc(naam)}</p>
      <ul class="files-acts">${now.map((s) => `<li class="deel-rij"><span class="grow"><b>${esc(s.member ?? "Onbekend")}</b><small>${esc((s.role === "write" ? write : read) + (state[s.status] ?? "") + (s.tot ? `, tot en met ${new Date(s.tot).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" })}` : ""))}</small></span><button type="button" class="ghost danger" data-weg="${esc(s.id)}">${s.status === "accepted" ? "Stoppen" : "Intrekken"}</button></li>`).join("")}</ul>
      ${others.length ? `<form><label>Met wie?<select name="member">${others.map((p) => `<option value="${esc(p.address)}">${esc(p.name)} (${p.groep ? "groep" : p.cloud ? `andere cloud, ${esc(p.cloud)}` : `${p.gast ? "gast, " : ""}${esc(p.address)}`})</option>`).join("")}</select></label><label>Wat mag die persoon?<select name="role"><option value="read">${read}</option>${samen ? `<option value="write">${write}</option>` : ""}</select></label><label>Tot en met (leeg is zonder einde)<input name="tot" type="date" min="${vandaag()}"></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Uitnodigen</button></div></form>`
        : `<p>${everyone.some((p) => !p.cloud) ? "Je deelt dit al met iedereen in je cloud." : `Er is nog niemand anders in je cloud.${me().owner ? "" : " De eigenaar kan iemand toevoegen."}`}</p><p class="error" role="alert"></p>${everyone.some((p) => !p.cloud) || !me().owner ? "" : '<div class="row"><span class="grow"></span><a class="btn primary" href="#instellingen/gebruikers" data-close>Iemand toevoegen</a></div>'}`}`);
    if (me().gasten && GAST.has(kind)) {
      dialog.insertAdjacentHTML("beforeend", `<div class="row"><button type="button" class="link" data-gast>Nodig iemand van buiten uit</button></div>`);
      $("[data-gast]").onclick = () => { dialog.close(); gasten().nodigUit({ kind, id, naam, samen, rechten: [read, write] }, changed); };
    }
    if (CLOUD.has(kind) && !me().gast) dialog.insertAdjacentHTML("beforeend", `<div class="row"><a class="link" href="#instellingen/verbonden" data-close>Iemand met een andere cloud</a></div>`);
    const hier = $("ul"), again = () => people({ kind, id, naam, samen, vorige: hier });
    const form = $("form");
    // Een groep hoeft niets aan te nemen: die kan er meteen bij.
    const knop = () => { form.querySelector("button.primary").textContent = form.elements.member.value.startsWith("groep:") ? "Delen" : "Uitnodigen"; };
    if (form) { knop(); form.onchange = knop; }
    if (form) form.onsubmit = async (e) => {
      e.preventDefault(); const el = e.target.elements;
      try { await api("/api/sharing", { method: "POST", body: { kind, resourceId: id, member: el.member.value, role: el.role.value, ...(el.tot.value ? { tot: eindeVanDag(el.tot.value) } : {}) } }); changed(); await again(); } catch (err) { error(err); }
    };
    $("ul").onclick = async (e) => { const share = e.target.closest("[data-weg]")?.dataset.weg; if (share) try { await api(`/api/sharing/${share}`, { method: "DELETE" }); changed(); await again(); } catch (err) { error(err); } };
  };
}

/**
 * Het venster "Delen" bij een bestand of map ("file") of een album ("album"): met iemand in je cloud, of met een link
 * (src/bestanden/delen.ts en src/photos/albumlink.ts). `f` is { id, naam, isMap, soort }.
 */
export function createDelen({ api, esc, me, dialog, open, changed }) {
  const $ = (s) => dialog.querySelector(s);
  const day = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  const head = (f, title) => `<div class="row"><h3 class="grow">${esc(title)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div><p class="muted">${esc(f.naam)}</p>`;
  const row = (name, small, id, label) => `<li class="deel-rij"><span class="grow"><b>${esc(name)}</b><small>${esc(small)}</small></span><button type="button" class="ghost danger" data-weg="${esc(id)}">${label}</button></li>`;
  const error = (err) => { $(".error").textContent = err.message; };

  const people = createMensen({ api, esc, me, dialog, open, changed });
  const ontvangen = createOntvangen({ api, esc, dialog, open, changed, head, row, day, error, aanzetten: switchOn, klaar: ready });
  const pad = (f) => `/api/${f.soort === "album" ? "albums" : "bestanden"}/${f.id}`;

  const vraagRij = `<li><button type="button" class="meer-row" data-wie="ontvangen">${icoon("ophalen")}<span class="grow">Bestanden ontvangen<small>Laat een ander iets in deze map zetten, ook zonder account</small></span>${icoon("rechts", "chev")}</button></li>`;
  const gezienRij = `<li><button type="button" class="meer-row" data-wie="gezien">${icoon("oog")}<span class="grow">Wie heeft dit geopend?<small>Wie, wanneer, en of het gedownload is</small></span>${icoon("rechts", "chev")}</button></li>`;
  /** `f.van` = de naam van de groep waar dit van is: een beheerder deelt dat met mensen, niet met een link. */
  function start(f) {
    if (f.van) return people({ kind: f.soort ?? "file", id: f.id, naam: f.naam, samen: f.isMap || f.soort === "album" }).catch(error);
    open(`${head(f, "Delen")}<ul class="files-acts"><li><button type="button" class="meer-row" data-wie="mensen">${icoon("personen")}<span class="grow">Met iemand in je cloud of een andere cloud<small>Kijken of samen wijzigen</small></span>${icoon("rechts", "chev")}</button></li>
      <li><button type="button" class="meer-row" data-wie="link">${icoon("link")}<span class="grow">Met een link<small>Ook voor mensen zonder account; de link verloopt vanzelf</small></span>${icoon("rechts", "chev")}</button></li>${f.isMap ? vraagRij : ""}${f.soort === "album" ? "" : gezienRij}</ul><p class="error" role="alert"></p>`);
    $("ul").onclick = (e) => { const b = e.target.closest("[data-wie]"); if (b) (b.dataset.wie === "link" ? links(f) : b.dataset.wie === "gezien" ? toonGezien({ api, esc, open, dialog, kop: head, f }) : b.dataset.wie === "ontvangen" ? ontvangen(f) : people({ kind: f.soort ?? "file", id: f.id, naam: f.naam, samen: f.isMap || f.soort === "album" })).catch(error); };
  }

  async function links(f) {
    const r = await api(`${pad(f)}/delen`);
    if (!r.linksAan) return switchOn(f, undefined, undefined, r.linksRegel);
    // Het label Vertrouwelijk (src/lekken/labellink.ts): alleen met een wachtwoord en niet te lang, of helemaal niet.
    const label = r.vertrouwelijk, hooguit = Math.min(r.hooguit ?? 90, label?.dagen ?? 90), keuzes = [[1, "1 dag"], ...(label ? [[3, "3 dagen"]] : []), [7, "7 dagen"], ...(label ? [[14, "14 dagen"]] : []), [30, "30 dagen"], [90, "90 dagen"]].filter(([n]) => n <= hooguit), gekeken = [];
    const zit = (map) => (map ? `Dit is vertrouwelijk, want het zit in de map ${esc(map)}.` : "Dit is vertrouwelijk."), mag = hooguit === 1 ? "Een link werkt daarom alleen met een wachtwoord, en hooguit 1 dag." : `Een link werkt daarom alleen met een wachtwoord, en hooguit ${hooguit} dagen.`;
    const waarom = label ? `<p class="muted">${zit(label.map)} ${label.mag ? mag : "Volgens de regels van je cloud mag het niet met een link naar buiten."}</p>` : r.binnenin ? '<p class="muted">Hier zit iets vertrouwelijks in. Met een link zonder wachtwoord is dat niet te zien.</p>' : "";
    open(`${head(f, "Delen met een link")}<ul class="files-acts">${r.links.map((l) => row(l.voor ? `${l.voor}, tot ${day(l.verloopt)}` : `Tot ${day(l.verloopt)}`, l.stil ? "Werkt nu niet, want dit is vertrouwelijk" : `${l.wachtwoord ? "Met wachtwoord, " : ""}${l.geopend ? `${l.geopend} keer geopend` : "nog niet geopend"}`, l.id, "Intrekken")).join("")}</ul>${f.soort === "album" ? '<p class="muted">Wie de link heeft, ziet alleen jouw eigen foto\'s in dit album, zonder de plaats waar ze gemaakt zijn.</p>' : ""}${r.klanten?.length ? `<p class="muted">Dit staat ook op de klantpagina van ${r.klanten.map((k) => `<a href="#werk/klant/${k.id}/pagina" data-close>${esc(k.naam)}</a>`).join(", ")}.</p>` : ""}
      ${waarom}<form>${label && !label.mag ? "" : `<label>Hoe lang werkt de link?<select name="dagen">${keuzes.map(([n, t]) => `<option value="${n}" ${n === Math.min(r.dagen, hooguit) ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      ${f.soort === "album" ? "" : `<label>Voor wie? (mag leeg blijven)<input name="voor" maxlength="80" autocomplete="off" placeholder="Bijvoorbeeld de boekhouder"></label>`}
      <label>${label ? "Wachtwoord (minstens 6 tekens)" : "Wachtwoord (mag leeg blijven)"}<input name="wachtwoord" ${label ? 'required minlength="6" ' : ""}maxlength="200" autocomplete="off" autocapitalize="none"></label>`}<div data-vondst></div><p class="error" role="alert"></p>
      <div class="row">${me().owner ? '<button type="button" class="ghost danger" data-uit>Alle links uitzetten</button>' : ""}<span class="grow"></span>${label && !label.mag ? "" : '<button class="primary">Link maken</button>'}</div></form>`);
    // Staat er iets gevoeligs in, dan vraagt je cloud eerst om een wachtwoord (src/lekken/deling.ts).
    const vondst = (err) => {
      $("[data-vondst]").innerHTML = `<ul class="nakijk">${err.nakijken.map((p) => { const u = uitleg(p); return `<li>${icoon("let-op")}<div><b>${esc(u.kop)}</b>${u.regels.map((x) => `<span>${esc(x)}</span>`).join("")}</div></li>`; }).join("")}</ul>${err.nakijken.some((p) => p.doe === "tegenhouden") ? "" : '<button type="button" class="link" data-geen-icoon data-toch>Toch zonder wachtwoord</button>'}`;
      const toch = $("[data-toch]"); if (toch) toch.onclick = () => { gekeken.push(...err.nakijken.map((p) => p.id)); $("form").requestSubmit(); };
      $("form").elements.wachtwoord.focus();
    };
    $("form").onsubmit = async (e) => {
      e.preventDefault(); const el = e.target.elements; $(".error").textContent = $("[data-vondst]").innerHTML = "";
      try { const made = await api(`${pad(f)}/links`, { method: "POST", body: { dagen: Number(el.dagen.value), wachtwoord: el.wachtwoord.value, ...(el.voor && { voor: el.voor.value }), ...(f.soort === "album" ? {} : { nagekeken: gekeken }) } }); changed(); ready(f, made, `Kopieer hem nu: later is hij niet meer te zien. ${el.wachtwoord.value ? "Stuur het wachtwoord apart." : "Iedereen met deze link kan dit openen."}`); } catch (err) { if (err.nakijken) vondst(err); error(err); }
    };
    $("ul").onclick = async (e) => { const id = e.target.closest("[data-weg]")?.dataset.weg; if (id) try { await api(`${pad(f)}/links/${id}`, { method: "DELETE" }); changed(); await links(f); } catch (err) { error(err); } };
    const off = $("[data-uit]"); if (off) off.onclick = async () => { if (!confirm("Alle gedeelde links in je cloud werken dan niet meer. Doorgaan?")) return; try { await api("/api/security/file-links", { method: "POST", body: { open: false } }); changed(); dialog.close(); } catch (err) { error(err); } };
  }

  function ready(f, made, uitleg) {
    open(`${head(f, "Je link is klaar")}<label>Werkt tot ${day(made.verloopt)}<input readonly value="${esc(made.url)}"></label><p class="muted">${uitleg}</p><p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span>${navigator.share ? '<button type="button" class="ghost" data-stuur>Versturen</button>' : ""}<button type="button" class="primary" data-kopie>Kopiëren</button></div>`);
    const input = $("input"); input.select();
    $("[data-kopie]").onclick = async (e) => { input.select(); try { await navigator.clipboard.writeText(made.url); } catch { document.execCommand("copy"); } e.target.textContent = "Gekopieerd"; };
    const send = $("[data-stuur]"); if (send) send.onclick = () => navigator.share({ title: f.naam, url: made.url }).catch(() => {});
  }

  /** Links staan nog uit. `verder` = waar je was, als het daarna aanstaat. */
  function switchOn(f, verder = links, titel = "Delen met een link", regel = false) {
    if (regel) return open(`${head(f, titel)}<p>Een regel van je cloud of je groep staat dit niet toe.</p><p class="error" role="alert"></p>`);
    if (!me().owner) return open(`${head(f, titel)}<p>Dit staat uit. De eigenaar van de cloud kan het aanzetten.</p><p class="error" role="alert"></p>`);
    open(`${head(f, titel)}<p>Dit staat nog uit, zodat er nooit per ongeluk iets openbaar wordt. Zet het één keer aan met je wachtwoord.</p>
      <form><label>Je wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Aanzetten</button></div></form>`);
    $("form").onsubmit = async (e) => { e.preventDefault(); const el = e.target.elements; try { await api("/api/security/file-links", { method: "POST", body: { open: true, password: el.password.value, code: el.code.value } }); await verder(f); } catch (err) { error(err); } };
  }
  return start;
}
