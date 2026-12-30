import { foldSections } from "./fold.js";
import { KLEUREN } from "./gezin.js";
import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { openVak } from "/shared/slotvak.js";
const KEUZES = [["mail", "Mail die je opent"], ["calendar", "Agenda's die je opent"], ["contacts", "Contacten"], ["notes", "Taken en notities die je opent"], ["photos", "Fotolijsten en kleine voorbeelden"], ["files", "Mappen in Bestanden die je opent"], ["chat", "Gesprekken in Chat"], ["wiki", "Pagina's in Wiki"], ["work", "Klanten en uren"], ["queue", "Wijzigingen bewaren en later bijwerken"]];
const SOORT = { lijsten: ["Takenlijst", "taken"], agendas: ["Agenda", "agenda"], boeken: ["Adresboek", "contacten"], taken: ["Taak", "taken"], notities: ["Notitie", "notitie"], events: ["Afspraak", "agenda"], contacts: ["Contact", "contacten"], mail: ["Bericht", "mail"], uren: ["Uren", "klok"], klok: ["Stopwatch", "klok"], bestanden: ["Bestand", "map"], photos: ["Foto", "foto"], upload: ["Toevoegen", "upload"], post: ["Te versturen", "verzonden"], concept: ["Concept", "schrijf"] };
const VELD = { naam: "Naam", color: "Kleur", titel: "Titel", title: "Titel", name: "Naam", notitie: "Notitie", tekst: "Tekst", description: "Omschrijving", location: "Plek", start: "Begin", end: "Einde", all_day: "Hele dag", rrule: "Herhalen", herhaal: "Herhalen", calendar_id: "Agenda", reminder_min: "Herinnering", datum: "Datum", herinnering: "Herinnering", lijst: "Lijst", voor: "Voor", stand: "Hoe ver", email: "E-mail", phone: "Telefoon", map: "Map", is_favorite: "Favoriet", taken_at: "Datum", klant: "Klant", project: "Project", dag: "Datum", minuten: "Minuten", declarabel: "Op een factuur", soort: "Soort uren", vast: "Bovenaan", boek: "Adresboek",
  "details.emails": "Mailadressen", "details.phones": "Nummers", "details.adressen": "Adressen", "details.verjaardag": "Verjaardag", "details.bedrijf": "Bedrijf", "details.notitie": "Notitie", "details.groepen": "Groepen" };
/** Een waarde in gewone tekst. */
function waarde(veld, v) {
  if (v === null || v === "" || Array.isArray(v) && !v.length) return "Leeg";
  if (["start", "end", "herinnering", "taken_at"].includes(veld)) return datumTijd(v);
  if (["all_day", "vast", "declarabel", "is_favorite"].includes(veld)) return v ? "Ja" : "Nee";
  if (veld === "color") return KLEUREN.find(([k]) => k === v)?.[1] ?? v;
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : x.waarde ?? [x.straat, x.postcode, x.plaats].filter(Boolean).join(" "))).join(", ");
  return typeof v === "object" ? v.naam ?? "" : String(v).slice(0, 300);
}
/** Waar de sleutel staat van wat hier bewaard wordt (web/sw-slot.js). */
const slotTekst = (s) => (!s?.app ? "Alles wat hier staat zit op slot, maar de sleutel ligt in dezelfde browser. Wie dit browserprofiel kan openen, kan het lezen."
  : !s.soort ? "Werk de app bij: dan gaat alles wat hier staat op slot." : !s.open ? "Je telefoon geeft de sleutel nu niet. Wat hier staat is even niet te lezen. Sluit de app en open hem opnieuw."
  : !s.klaar ? "Wat hier al stond gaat nu op slot." : "Alles wat hier staat zit op slot. De sleutel zit in het beveiligde deel van je telefoon.");
/** Staat alles al klaar om zonder verbinding te openen (web/sw-voorraad.js)? */
const klaarTekst = ({ config, voorraad }) => (!config?.enabled ? "" : voorraad?.bezig ? "Wordt nu klaargezet. Laat de app nog even open." : voorraad?.klaar ? `Staat klaar. Voor het laatst bijgewerkt: ${datumTijd(voorraad.klaar)}.` : "");
export function createOffline({ api, esc, section }, delen) {
  const root = section("offline", "Offline op dit apparaat"), banner = document.querySelector("#offlineBanner");
  let registration, starting, mist = false;
  async function start() {
    if (!navigator.serviceWorker) return;
    if (!starting) starting = navigator.serviceWorker.register("/sw.js").then(async (r) => { registration = r; await navigator.serviceWorker.ready;
      // Of de sleutel van wat hier bewaard wordt in de telefoon kan staan (sw-slot.js).
      (navigator.serviceWorker.controller ?? r.active)?.postMessage({ type: "slot", app: !!window.EigenPhone });
      if (!navigator.serviceWorker.controller) await new Promise((resolve) => {
        // Nam de worker de andere pagina's al over net voordat deze pagina erbij kwam, dan komt dit bericht nooit: niet eeuwig wachten (uitloggen wacht hierop).
        navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }); setTimeout(resolve, 2000);
      });
      setInterval(() => { if (navigator.onLine) message("sync").catch(() => {}); }, 60_000);
    });
    // Werkt de worker hier al, dan niet wachten op het kijken naar een nieuwe versie: bij een storing komt daar geen antwoord op.
    if (navigator.serviceWorker.controller) starting.catch(() => {}); else await starting;
    if (!updating) update(); // kijken gaat zelf ook hierlangs: niet nog eens, anders houdt het nooit op
    if (!klaargezet) { klaargezet = true; await vanzelf().catch(() => { klaargezet = false; }); vulAan(); setInterval(vulAan, 5 * 60_000); }
  }
  /** In de app op je telefoon staat offline bewaren vanzelf aan, tot je het hier zelf uitzet. In een gewone browser kies je er zelf voor. */
  let klaargezet = false;
  const uitgezet = (v) => { try { if (v === undefined) return !!localStorage.getItem("eigen.offline.uit"); if (v) localStorage.setItem("eigen.offline.uit", "1"); else localStorage.removeItem("eigen.offline.uit"); } catch { /* geen opslag */ } return false; };
  async function vanzelf() {
    if (!window.EigenPhone || uitgezet()) return;
    const c = (await message("status")).config;
    // Stond alles al aan, dan gaat wat er later bij kwam vanzelf mee.
    if (c?.mail !== undefined && !(KEUZES.some(([naam]) => c[naam] === undefined) && KEUZES.every(([naam]) => c[naam] !== false))) return;
    await message("configure", { choices: Object.fromEntries(KEUZES.map(([naam]) => [naam, true])) });
    navigator.storage?.persist?.().catch(() => {});
  }
  /** Alvast klaarzetten wat je zonder verbinding nodig hebt (sw.js kijkt zelf of er iets veranderd is). */
  const vulAan = () => { if (navigator.onLine && !document.hidden) message("voorraad", { mail: { postvak: delen.postvakken.meer() ? "?postvak=alle" : "" } }).catch(() => {}); };
  async function message(type, extra = {}) {
    await start(); const worker = navigator.serviceWorker?.controller ?? registration?.active;
    if (!worker) throw new Error("Offline toegang vraagt een browser met service workers en een beveiligd adres.");
    const channel = new MessageChannel();
    return new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error("Offline instellingen zijn nog niet beschikbaar.")), 15000); channel.port1.onmessage = (e) => { clearTimeout(timer); channel.port1.close(); e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.value); }; worker.postMessage({ type, ...extra }, [channel.port2]); });
  }
  // ───────── Bestanden die je zelf offline bewaart ─────────
  const ids = new Set(); let checked = 0, gezegd = null;
  /** De cloud weet zo wat er offline staat: dat gaat nooit vanzelf naar het archief. */
  function zeg() {
    const l = [...ids].filter((id) => id > 0).sort((a, b) => a - b).slice(0, 5000), nu = l.join(); if (nu === gezegd || !navigator.onLine) return;
    gezegd = nu; api("/api/bestanden/archief/offline", { method: "PUT", body: { ids: l } }).catch(() => { gezegd = null; });
  }
  async function keep(file, onProgress = () => {}) {
    const { id, naam, grootte, gewijzigd, soort } = file, copy = { id, naam, grootte, gewijzigd, soort };
    const to = await message("keep-start", { file: copy });
    navigator.storage?.persist?.().catch(() => {}); // anders mag de telefoon het bij ruimtegebrek zelf opruimen
    const r = await fetch(`/api/bestanden/${id}/inhoud/${encodeURIComponent(naam)}`);
    if (r.status !== 200) throw new Error("Het bestand kon niet worden opgehaald.");
    let got = 0; const count = new TransformStream({ transform(part, out) { got += part.length; onProgress(got / Math.max(1, grootte)); out.enqueue(part); } });
    try { await (await openVak(to.cache, to.geheim)).put(to.key, new Response(r.body.pipeThrough(count), { headers: r.headers })); }
    catch { await message("keep-drop", { id }).catch(() => {}); throw new Error("Bewaren lukte niet. Is er nog genoeg ruimte op dit apparaat?"); }
    await message("keep-done", { file: copy, identity: to.identity }); ids.add(id); zeg();
  }
  /** Welke bestanden zijn hier bewaard? Met verbinding wordt hooguit elke tien minuten gekeken of ze nog kloppen. */
  async function kept() {
    if (!navigator.serviceWorker || !window.caches) return ids;
    const read = async () => { const list = await message("kept"); ids.clear(); for (const f of list) ids.add(f.id); };
    await read();
    if (ids.size && navigator.onLine && Date.now() - checked > 600_000) { checked = Date.now(); for (const f of await message("keep-check")) await keep(f).catch(() => {}); await read(); }
    zeg(); return ids;
  }
  /** De verbinding is weg: het bestand blijft hier staan en gaat later vanzelf. Geeft false als bewaren hier uit staat. */
  async function wachten(file, url) {
    if (!navigator.serviceWorker?.controller || !(await message("status")).config?.queue) return false;
    await message("bewaar-bestand", { file, url, omgeving: delen.omgevingen.open()?.id }); navigator.storage?.persist?.().catch(() => {}); return true;
  }
  const weg = async () => !navigator.onLine || !!navigator.serviceWorker?.controller && (await message("status").catch(() => ({}))).weg === true;
  const files = { wachten, weg, can: () => !!navigator.serviceWorker && !!window.caches, has: (id) => ids.has(id), keep, kept, drop: async (id) => { await message("keep-drop", { id }); ids.delete(id); zeg(); } };
  let updating = false, nogEens = false;
  async function update() {
    if (!navigator.serviceWorker?.controller) return;
    if (updating) { nogEens = true; return; } // er veranderde weer iets terwijl we keken: anders blijft bijvoorbeeld "niet bereikbaar" staan
    updating = true;
    try { const s = await message("status"); const count = s.wacht.filter((r) => r.status === "pending").length, vraag = s.wacht.length - count; mist = s.weg || count > 0;
      const klaar = root.querySelector("[data-klaar]"); if (klaar) klaar.textContent = klaarTekst(s);
      banner.hidden = navigator.onLine && !s.weg && !s.wacht.length;
      banner.textContent = `${!navigator.onLine ? "Offline — je ziet eerder bewaarde gegevens. " : s.weg ? "Je cloud is nu niet bereikbaar. Je ziet wat op dit apparaat is bewaard. " : ""}${count === 1 ? "1 wijziging wacht op verbinding. " : count ? `${count} wijzigingen wachten op verbinding. ` : ""}`;
      if (s.wacht.length) banner.insertAdjacentHTML("beforeend", `<a href="#instellingen/offline">${vraag === 1 ? "1 wijziging vraagt je keuze" : vraag ? `${vraag} wijzigingen vragen je keuze` : "Bekijken"}</a>`);
    } catch { /* initial worker startup */ } finally { updating = false; if (nogEens) { nogEens = false; void update(); } }
  }
  const fold = { open: null };
  /** Eén wachtende wijziging: wat het is, hoe het ervoor staat, en bij een botsing jouw versie naast die in je cloud. */
  function rij(r) {
    const [soort, teken] = SOORT[r.soort], b = r.botsing, knop = (keuze, tekst, stijl = "ghost") => `<button type="button" class="${stijl}" data-kies="${keuze}" data-id="${esc(r.id)}">${tekst}</button>`;
    const wat = r.op === "weg" ? "Verwijderen" : r.op === "maak" ? "Nieuw" : r.op === "klaar" ? "Afvinken" : r.op === "start" ? "Gestart" : r.op === "stop" ? "Gestopt" : "Gewijzigd";
    const uitleg = !b ? (r.status === "pending" ? (r.soort === "post" ? "Gaat vanzelf weg zodra er verbinding is" : "Wacht op verbinding") : r.error ?? "Dit kon niet worden bijgewerkt.")
      : b.soort === "weg" ? "Jij wijzigde dit, maar het is ergens anders verwijderd." : b.soort === "gewijzigd" ? "Jij verwijderde dit, maar het is ergens anders gewijzigd." : "Dit is ook ergens anders gewijzigd. Welke versie wil je houden?";
    const vergelijk = b?.soort === "velden" ? `<dl class="botsing">${b.velden.map((v) => `<dt>${esc(VELD[v.veld] ?? v.veld)}</dt><dd><small>Hier</small> ${esc(waarde(v.veld, v.mijn))}</dd><dd><small>In je cloud</small> ${esc(waarde(v.veld, v.cloud))}</dd>`).join("")}</dl>` : "";
    const knoppen = !b ? (r.status === "pending" ? knop("cloud", r.soort === "post" ? "Niet versturen" : "Niet bijwerken", "ghost danger") : knop("opnieuw", "Opnieuw proberen") + knop("cloud", "Weggooien", "ghost danger"))
      : b.soort === "weg" ? knop("mijn", "Mijn versie terugzetten", "primary") + knop("cloud", "Verwijderd laten") : b.soort === "gewijzigd" ? knop("mijn", "Toch verwijderen", "ghost danger") + knop("cloud", "Bewaren", "primary")
      : knop("mijn", "Die van hier", "primary") + knop("cloud", "Die in je cloud") + knop("allebei", "Allebei houden");
    return `<li class="stack"><b>${icoon(teken, "klein")} ${soort}: ${esc(r.naam || "Zonder titel")}</b><small class="muted">${wat}, ${datumTijd(r.created)}</small><span>${esc(uitleg)}</span>${vergelijk}<span class="row">${knoppen}</span></li>`;
  }
  async function render() {
    try { const s = await message("status"), c = s.config ?? {};
      // Wacht er iets, dan staat dat bovenaan: daar kom je voor.
      const wachtend = `<h3>Wijzigingen op dit apparaat</h3><p>Ze gaan vanzelf naar je cloud zodra je verbinding hebt.</p><ul class="feature-list" id="offlineWacht">${s.wacht.map(rij).join("") || "<li>Alles is bijgewerkt.</li>"}</ul><button id="syncOffline" class="ghost">Nu bijwerken</button>`;
      root.innerHTML = `<h2>Offline op dit apparaat</h2>${s.wacht.length ? wachtend : ""}<h3>Wat je bewaart</h3><p>Bewaar alleen op je eigen apparaat. Uitloggen wist alles wat hier staat, ook wijzigingen die nog wachten.</p><p class="muted" role="status" data-klaar>${klaarTekst(s)}</p><form id="offlineForm" class="form narrow-form">${KEUZES.map(([name, label]) => `<label class="check"><input type="checkbox" name="${name}" ${c[name] ? "checked" : ""}> ${label}</label>`).join("")}<button class="primary">Offline toegang inschakelen</button><button type="button" id="clearOffline" class="ghost danger">Alles wissen en uitschakelen</button></form><p class="error" id="offlineMessage" role="status"></p>${s.wacht.length ? "" : wachtend}<h3>Hoelang het blijft</h3><p>Je browser bewaart gekozen gegevens tot 7 dagen na je laatste verbinding, tot 300 MB. Bestanden waarbij je zelf <b>Offline bewaren</b> koos blijven langer: tot 30 dagen na je laatste verbinding, samen tot 1 GB. Met een ander account inloggen wist ook alles.</p><p class="muted" data-slot>${slotTekst(s.slot)} <a href="#instellingen/versleuteling">Hoe het slot werkt</a></p>`;
      fold.open ??= s.wacht.length ? "Wijzigingen op dit apparaat" : "Wat je bewaart"; foldSections(root, fold);
      root.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const choices = Object.fromEntries([...e.target.querySelectorAll("input")].map((input) => [input.name, input.checked]));
        // Niets aangevinkt en toch inschakelen: dan bedoel je alles.
        if (!Object.values(choices).includes(true)) for (const input of e.target.querySelectorAll("input")) choices[input.name] = input.checked = true;
        try { await message("configure", { choices }); uitgezet(false); vulAan(); await api("/api/me"); root.querySelector("#offlineMessage").textContent = "Ingeschakeld. Gegevens die je vanaf nu opent worden bewaard."; } catch (err) { root.querySelector("#offlineMessage").textContent = err.message; }
      };
      root.querySelector("#clearOffline").onclick = async () => { if (!confirm("Lokale gegevens en nog niet gesynchroniseerde wijzigingen wissen?")) return; await message("clear"); uitgezet(true); render(); };
      root.querySelector("#syncOffline").onclick = async () => { try { await message("sync"); render(); } catch (err) { root.querySelector("#offlineMessage").textContent = err.message; } };
      root.onclick = async (e) => { const b = e.target.closest("[data-kies]"); if (!b) return; const { kies, id } = b.dataset;
        if (kies === "cloud" && s.wacht.find((r) => r.id === id)?.status !== "botsing" && !confirm("Deze wijziging weggooien? Hij gaat dan niet naar je cloud.")) return;
        await message("kies", { id, keuze: kies }); fold.open = "Wijzigingen op dit apparaat"; setTimeout(() => { if (!root.hidden) render(); }, 800); };
    } catch (err) { root.textContent = err.message; }
  }
  navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data.type === "offline-status") update(); if (e.data.type === "bijgewerkt" && !root.hidden && !document.querySelector("#tab-instellingen").hidden) render(); });
  window.addEventListener("online", () => { message("sync").catch(() => {}); update(); }); window.addEventListener("offline", update);
  return { start, files, message, show: (name) => name === "offline" ? render() : undefined, clear: () => message("clear").catch(() => {}), /** Een app ging voor jou uit (rechten.js): wat er hier van stond gaat weg, wat nog wacht blijft. */ appDicht: (apps) => (navigator.serviceWorker?.controller ? message("app-dicht", { apps }).catch(() => {}) : undefined),
    /** Mag een wijziging of bestand hier wachten tot er verbinding is? */
    wachtAan: async () => !!navigator.serviceWorker?.controller && !!(await message("status").catch(() => ({}))).config?.queue,
    /** Is je cloud nu niet te bereiken, of wacht er nog iets? Dan is het goed om vaker te kijken of hij er weer is (verversen.js). */
    mist: () => mist,
    /** Hoeveel wijzigingen nog niet in je cloud staan: uitloggen gooit ze weg. */
    wacht: async () => { try { return (await message("status")).wacht.length; } catch { return 0; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createOffline, instellingen: (d, naam) => d.show(naam) };
