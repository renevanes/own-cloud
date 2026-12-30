import { blokStand } from "/shared/binnen.js";
import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { nieuwer } from "/shared/versie.js";
import { foldSections } from "./fold.js";
import { onderdeelLink } from "/shared/onderdeellink.js";

/**
 * Updates (src/cluster/voortgang.ts), een blok op het scherm Bewaking en onderhoud: hoe ver je cloud is met een nieuwe versie, per server en per stap, en hoelang het nog
 * duurt. Loopt er niets, dan zie je welke versie elke server en je app hebben (serverversies.js) en wat er straks komt. Daaronder de updates van hiervoor, met waar de tijd in ging.
 */
const PER_PAGINA = 4, MINUUT = 60_000;
const nf = (n) => Number(n).toLocaleString("nl-NL");
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
export const moment = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? `vandaag om ${tijd(ms)}` : `${dag(ms)} om ${tijd(ms)}`);
/** Hoelang iets duurde of nog duurt, in gewone woorden. */
export function duurt(ms) {
  if (ms < 55_000) return "minder dan een minuut";
  const m = Math.round(ms / MINUUT);
  return m <= 1 ? "1 minuut" : m < 60 ? `${m} minuten` : m % 60 ? `${Math.floor(m / 60)} uur en ${m % 60} min` : `${m / 60} uur`;
}
/** Rechts in de regel is weinig plek. */
const kort = (ms) => { const s = Math.round(ms / 1000), m = Math.round(ms / MINUUT); return s < 60 ? `${s} s` : m < 120 ? `${m} min` : `${Math.round(m / 60)} uur`; };

const ROL = { scheidsrechter: "Scheidsrechter", reserve: "Reserve", hoofdserver: "Hoofdserver", tijdelijk: "Tijdelijke server" };
/** Wat er in elk deel van een stap gebeurt. */
const FASE = {
  begin: "Kijken of alles klaarstaat, en zo nodig eerst een back-up maken", backup: "Eerst een back-up maken", extra: "Er komt tijdelijk een server bij, met al je gegevens",
  ophalen: "Nieuwe versie ophalen", herstart: "Opnieuw starten", terughalen: "Gegevens terughalen uit de back-up", kopie: "Nieuwe versie ook in je eigen opslag zetten", vervangen: "Vervangen door een nieuwe server",
  bijhalen: "Gemiste wijzigingen ophalen", kijken: "Even kijken of alles goed blijft gaan", stil: "Wachten tot hij weer antwoordt", wissel: "Je cloud is een paar tellen weg", proef: "Je hoofdserver staat klaar als het misgaat", terug: "Je cloud is een paar tellen weg",
};

function maak({ api, esc, section, houdBij }, delen) {
  const root = section("voortgang", "Updates"), fold = {};
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "voortgangDlg"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });
  /** weg: sinds wanneer de cloud niet antwoordt terwijl hij zich bijwerkt. */
  let d = null, toon = PER_PAGINA, eerder = [], weg = 0, bezig = false;

  const stapNaam = (s) => ({ begin: "Voorbereiden", extra: "Extra server klaarzetten", wissel: `${esc(s.naam ?? "")} neemt het over`, proef: `${esc(s.naam ?? "")} draait proef`, terug: `${esc(s.naam ?? "")} neemt het weer over` })[s.soort] ?? (s.server ? `<a href="${esc(onderdeelLink(s.server))}" data-close>${esc(s.naam ?? "")}</a>` : esc(s.naam ?? ""));

  // ───────── De update die loopt ─────────
  function stapRij(s, v) {
    const versie = d.versies?.servers.find((x) => x.id === s.server)?.versie, nu = s.stand === "bezig", wat = s.stand === "stil" ? "Antwoordt nu niet. Hij volgt zodra hij weer meedoet." : nu ? (v.nu.fase === "proef" && v.nu.tot ? `Tot ${esc(moment(v.nu.tot))}. ${FASE.proef}` : FASE[v.nu.fase]) : s.rol ? [ROL[s.rol], versie && `Versie ${esc(versie)}`].filter(Boolean).join(". ") : "";
    const achter = nu ? v.achter.map((a) => (a.aantal === null ? `${esc(a.naam)} antwoordt nu niet` : `${esc(a.naam)}: nog ${nf(a.aantal)} wijzigingen`)).join(". ") : "";
    return `<li data-stand="${s.stand}" ${nu ? 'aria-current="step"' : ""}><i>${s.stand === "klaar" ? icoon("vink") : s.stand === "stil" ? icoon("let-op") : ""}</i><span class="grow"><b>${stapNaam(s)}</b>${wat ? `<small>${wat}</small>` : ""}${achter ? `<small>${achter}</small>` : ""}</span><span class="vg-tijd">${s.duur === null || s.duur < 1000 ? "" : kort(s.duur)}</span></li>`;
  }
  function loopt(v) {
    const versie = esc(v.versie ?? ""), kop = v.terug ? `Terug naar versie ${versie}` : v.van && v.van !== v.versie ? `Van versie ${esc(v.van)} naar ${versie}` : `Versie ${versie} wordt geïnstalleerd`;
    const nog = v.traag ? `Daarna nog ongeveer ${duurt(v.nog)}.` : `Nog ongeveer ${duurt(v.nog)}.`;
    const let_ = weg ? ["Je cloud antwoordt nu even niet", Date.now() - weg > 3 * MINUUT ? "Dat duurt langer dan normaal. Controleer eerst je eigen internet. Dit scherm blijft het proberen." : "Dat hoort erbij: hij start opnieuw op, of een andere server neemt het over. Dit scherm gaat vanzelf verder."]
      : v.fout ? ["Een stap lukte niet meteen", `Je cloud probeert het vanzelf opnieuw. Melding: ${esc(v.fout)}`]
      : v.traag ? ["Deze stap duurt langer dan normaal", "Je hoeft niets te doen. Lukt het niet, dan stopt de update vanzelf en blijft je cloud op de oude versie werken."] : null;
    return `<div class="vg-kop"><b>${kop}</b><span>${v.procent}%</span></div>
      <progress class="vg-balk" max="100" value="${v.procent}" aria-label="${kop}"></progress>
      <p class="vg-tijden">${v.bezig < MINUUT ? `Net begonnen. ${nog}` : `Al ${duurt(v.bezig)} bezig. ${nog}`} ${nieuws()}</p>
      ${let_ ? `<div class="meer-status warn" role="status"><i></i><span class="grow"><b>${let_[0]}</b><small>${let_[1]}</small></span></div>` : ""}
      <ol class="vg-stappen">${v.stappen.map((s) => stapRij(s, v)).join("")}</ol>
      <p class="muted">${v.reserve ? "Je kunt gewoon doorwerken." : "Je hebt geen reserve. Je cloud is daarom een paar minuten weg als hij opnieuw start."}</p>`;
  }

  // ───────── Er loopt niets ─────────
  function rust() {
    const s = d.straks, laatste = eerder.find((u) => u.ok && u.versie === d.versie), status = (soort, kop, tekst) => `<div class="meer-status ${soort}"><i></i><span class="grow"><b>${kop}</b><small>${tekst}</small></span></div>`;
    const draait = laatste ? `Versie ${esc(d.versie)}, sinds ${esc(moment(laatste.begon + laatste.duur))}` : `Versie ${esc(d.versie)}`;
    if (s.mislukt) return status("fail", `Versie ${esc(s.mislukt.versie)} lukte niet`, `Je cloud werkt gewoon door op versie ${esc(d.versie)}. Melding: ${esc(s.mislukt.fout)}`);
    if (!s.klaar) return status("ok", "Je cloud is bijgewerkt", `${draait}<br>${nieuws()}`);
    const wanneer = s.volgt ? `${s.volgt.map(esc).join(", ")} antwoordt nu niet en krijgt hem zodra hij weer meedoet.`
      : s.wacht?.op.length ? `${s.wacht.op.map(esc).join(", ")} antwoordt nu niet. Je cloud wacht daar op tot ${esc(moment(s.wacht.vanzelf))} en gaat dan vanzelf verder.`
      : s.om === null ? "Je cloud wacht tot jij hem installeert." : s.om - Date.now() > 10 * MINUUT ? `Komt vanzelf, ${esc(moment(s.om))}.` : "Komt vanzelf, binnen een paar minuten.";
    return status("warn", `Versie ${esc(s.komt ?? s.klaar)} staat klaar`, `${wanneer} Nu draait versie ${esc(d.versie)}.`);
  }
  /** Wat er verandert van de oudste versie die nu ergens draait tot wat er klaarstaat, of wat de laatste update bracht. */
  function nieuws() {
    const l = d.loopt, komt = d.straks?.mislukt?.versie ?? d.straks?.komt ?? d.straks?.klaar, laatste = eerder.find((u) => u.ok && !u.terug && u.versie === d.versie);
    if (l) return l.terug || !l.versie ? "" : delen.watnieuw.knop(l.van ?? "", l.versie, "cloud", "Wat is er nieuw", "linkknop");
    if (komt) return delen.watnieuw.knop((d.versies?.servers ?? []).map((x) => x.versie).filter(Boolean).reduce((a, b) => (nieuwer(a, b) ? b : a), d.versie), komt, "cloud", "Wat verandert er");
    return delen.watnieuw.knop(laatste?.van ?? "", d.versie, "cloud", "Wat is er nieuw", "linkknop");
  }
  /** Welke versie elke server en je app nu hebben. Een server van voor deze versie zegt dat hier nog niet. */
  const versies = () => (d.versies ? delen.serverversies.lijst(d.versies) : "");
  const knoppen = () => `<div class="row vg-knoppen">${d.straks.klaar || d.straks.mislukt ? `<button type="button" class="primary" data-nu ${bezig ? "disabled" : ""}>${d.straks.mislukt ? "Opnieuw proberen" : "Nu bijwerken"}</button>` : `<button type="button" class="ghost" data-kijk ${bezig ? "disabled" : ""}>Zoeken naar nieuwe versie</button>`}${d.straks.klaar || d.straks.mislukt ? nieuws() : ""}<button type="button" class="ghost" data-wanneer>Wanneer bijwerken</button>${d.straks.mislukt ? `<button type="button" class="ghost" data-probleem>Probleem kopiëren</button>` : ""}</div>`;

  // ───────── Eerdere updates ─────────
  const chip = (u) => (u.ok ? `<span class="sv-merk goed">Gelukt</span>` : u.teruggezet ? `<span class="sv-merk slecht">Teruggezet</span>` : `<span class="sv-merk slecht">Gestopt</span>`);
  const rij = (u) => `<li><button type="button" class="meer-row" data-update="${esc(u.id)}"><span class="grow">${u.terug ? `Terug naar versie ${esc(u.versie ?? "?")}` : `Versie ${esc(u.versie ?? "?")}`}<small>${esc(moment(u.begon))}, ${duurt(u.duur)}</small></span>${chip(u)}${icoon("rechts", "chev")}</button></li>`;
  function open(id) {
    const u = eerder.find((x) => x.id === id); if (!u) return;
    const stap = (s) => `<li data-stand="klaar"><i>${icoon("vink")}</i><span class="grow"><b>${stapNaam(s)}</b>${s.soort === "server" ? s.delen.filter((x) => x.duur >= 1000).map((x) => `<small>${FASE[x.fase]}: ${kort(x.duur)}</small>`).join("") : ""}</span><span class="vg-tijd">${kort(s.duur)}</span></li>`;
    dialog.innerHTML = `<h3>${u.terug ? `Terug naar versie ${esc(u.versie ?? "?")}` : `Versie ${esc(u.versie ?? "?")}`}</h3>
      <p class="muted">${u.van && u.van !== u.versie ? `Vanaf versie ${esc(u.van)}. ` : ""}Begonnen: ${esc(moment(u.begon))}. Duurde ${duurt(u.duur)}.</p>
      ${u.fout ? `<p class="error" role="alert">Gestopt. Melding: ${esc(u.fout)}</p>` : ""}
      ${u.ok ? "" : `<p>${u.teruggezet ? "De vorige versie is teruggezet. Je cloud bleef daarop werken." : u.teruggezet === false ? "Er hoefde geen server terug naar de vorige versie." : "Of de vorige versie is teruggezet, is niet bijgehouden."}</p>`}
      ${u.stappen.length ? `<ol class="vg-stappen">${u.stappen.map(stap).join("")}</ol>` : `<p>Van deze update is niet bijgehouden hoelang elke stap duurde. Vanaf nu gebeurt dat wel.</p>`}
      <div class="row">${u.versie && !u.terug ? `<button type="button" class="ghost" data-close data-watnieuw="${esc(u.van ?? "")}" data-tot="${esc(u.versie)}">${u.ok ? "Wat was er nieuw" : "Wat er zou veranderen"}</button>` : ""}<span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`;
    dialog.showModal();
  }

  function teken(melding = "", fout = false) {
    if (!d.cluster) { root.innerHTML = ""; return; } // één losse server: dan is dit blok er niet (menu.js)
    blokStand(root, d.loopt ? `${d.loopt.procent}%` : d.straks.mislukt ? "Niet gelukt" : d.straks.klaar ? "Staat klaar" : d.versie);
    root.innerHTML = `<h2>Updates</h2>
      ${d.loopt ? loopt(d.loopt) : `${rust()}${versies()}${knoppen()}`}
      <p class="form-msg ${fout ? "error" : "ok"}" role="status">${esc(melding)}</p>
      ${eerder.length ? `<h3 data-state="${nf(d.aantal)}">Eerdere updates</h3><ul class="meer-group">${eerder.slice(0, toon).map(rij).join("")}</ul>${d.aantal > toon ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}` : ""}
      <h3>Waarom het even duurt</h3>
      <p>Je servers gaan één voor één. Elke server haalt de nieuwe versie op, start opnieuw en haalt in wat hij miste. Daarna kijkt je cloud even of alles goed blijft gaan. Pas dan is de volgende aan de beurt. Lukt het op een server niet, dan zet die de vorige versie terug.</p>
      <p>Hoelang hij na elke server kijkt en of hij eerst proefdraait, kies je bij Wanneer bijwerken.</p>${d.loopt ? `<button type="button" class="ghost" data-wanneer>Wanneer bijwerken</button>` : ""}`;
    foldSections(root, fold);
  }

  /** Het begin van de lijst opnieuw ophalen; wat je al verder terug had opgevraagd blijft staan. */
  async function haal() {
    const was = d?.loopt;
    try {
      const [{ nodes, update, ...n }] = await Promise.all([api("/api/cluster/voortgang"), delen.serverversies.haalApps()]);
      d = { ...n, versies: nodes?.length ? delen.serverversies.overzicht({ nodes, update }) : null }; weg = 0;
      const oudste = n.eerder?.at(-1)?.begon ?? 0; eerder = (n.eerder ?? []).concat(eerder.filter((u) => u.begon < oudste));
    } catch (e) { if (!was || (e.status && e.status < 500)) throw e; weg ||= Date.now(); return ""; } // hij start opnieuw op
    return was && !d.loopt && eerder[0]?.ok ? `Klaar. Je cloud draait nu versie ${eerder[0].versie}.` : "";
  }
  const kijkMee = houdBij("voortgang", async (knop) => {
    const was = JSON.stringify([d, weg]), klaar = await haal();
    if (knop || klaar || d.loopt || JSON.stringify([d, weg]) !== was) teken(klaar);
    return !!d.loopt;
  });

  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-update], [data-meer], [data-nu], [data-kijk], [data-wanneer]"); if (!b) return;
    if (b.dataset.update) return open(b.dataset.update);
    if ("wanneer" in b.dataset) return delen.bijwerktijd.open(() => laad());
    b.disabled = true;
    try {
      if ("meer" in b.dataset) {
        if (eerder.length < Math.min(d.aantal, toon + PER_PAGINA)) eerder = eerder.concat((await api(`/api/cluster/voortgang?voor=${eerder.at(-1).begon}`)).eerder);
        toon += PER_PAGINA; return teken();
      }
      bezig = true; const nu = "nu" in b.dataset;
      const r = await api("/api/cluster/update", { method: "POST", body: nu ? { now: true } : { check: true } }).finally(() => { bezig = false; });
      const nee = delen.echt.gekeken(r.update ?? {});
      await haal(); teken(nu ? "" : nee ? nee : d.straks?.klaar ? "" : r.update?.checkError ? `Kijken lukte niet: ${r.update.checkError}` : "Er is geen nieuwere versie.", !!nee || !!r.update?.checkError); kijkMee();
    } catch (err) { bezig = false; teken(err.message, true); }
  });

  async function laad() {
    toon = PER_PAGINA; if (!d) root.innerHTML = `<h2>Updates</h2><p class="muted">Bezig met laden…</p>`;
    try { const klaar = await haal(); teken(klaar); } catch (err) { if (!d) root.innerHTML = `<h2>Updates</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  return { show: laad };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "voortgang") return d.show(); } };
