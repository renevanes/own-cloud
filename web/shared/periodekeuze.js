import { lees, PERIODEN } from "./periode.js";
import { onbekendZin, vrijZin } from "./vrijeruimte.js";
import { bytes } from "./weergave.js";

const FOUT = {
  getal: "Vul een heel getal in, vanaf 1.",
  datum: "Kies een geldige datum.",
  toekomst: "Deze datum ligt in de toekomst. Kies vandaag of een eerdere dag.",
  ver: "Dat is te ver terug. Kies 'Alles' als je al je mail wilt.",
};
/** Vanaf zoveel dagen vragen we na hoeveel mail het is. */
const LANG = 365, GROOT = 1e9, VEEL = 10_000;
/** Gmail geeft per dag ongeveer 2,5 GB door. */
const GMAIL_DAG = 2.5e9;
/** Een bijlage staat ook los op de schijf, dus een mail kost meer dan hij bij de aanbieder groot is. */
const OP_SCHIJF = 1.8;

const vandaag = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }); // net als de server
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const mails = (n) => (n === 1 ? "1 mail" : `${n.toLocaleString("nl-NL")} mails`);

function naam(periode) {
  const n = parseInt(periode, 10);
  if (periode === "alles") return "Alles";
  if (periode.includes("-")) return `Vanaf ${dag(Date.parse(periode))}`;
  if (periode.endsWith("d")) return n === 1 ? "Laatste dag" : `Laatste ${n} dagen`;
  if (periode.endsWith("m")) return n === 1 ? "Laatste maand" : `Laatste ${n} maanden`;
  return n === 1 ? "Laatste jaar" : `Laatste ${n} jaar`;
}

/** Per plek de luisteraars van de keuze die er nu staat. Tekent een scherm zich opnieuw, dan gaan die van de vorige weg: anders verbergt die het vak dat bij de nieuwe keuze hoort. */
const luistert = new WeakMap();

/** Wat een lange periode kost, voor zover de cloud dat kan zien. */
function gevolg(s, gmail) {
  if (!s) return ["Een lange periode kan veel ruimte en tijd kosten.", false];
  if (!s.mails) return ["Er komt geen oudere mail bij.", false];
  const past = s.bytes * OP_SCHIJF < (s.erbij ?? s.vrij), zinnen = [`Ongeveer ${mails(s.mails)}, samen zo'n ${bytes(Math.max(s.bytes, 1000))}.`];
  zinnen.push(vrijZin(s));
  if (!past) zinnen.push(s.server ? `Dat is misschien te weinig. Kies een kortere periode of maak eerst ruimte op ${s.server}.` : "Dat past misschien niet. Kies een kortere periode of maak eerst ruimte.");
  const vraag = onbekendZin(s); if (vraag) zinnen.push(vraag);
  if (gmail && s.bytes > GMAIL_DAG) zinnen.push("Gmail geeft per dag een beperkte hoeveelheid mail door, dus dit duurt een paar dagen.");
  else if (s.bytes > GROOT || s.mails > VEEL) zinnen.push("Dit kan lang duren. Het gaat vanzelf door, ook als je de app sluit.");
  return [zinnen.join(" "), !past || !!vraag];
}

/**
 * De keuze "Hoe ver terug": vaste periodes, een eigen aantal of een begindag. Overal dezelfde, dus maak er geen tweede.
 *   periode  wat er nu gekozen is; `since` het begin daarvan als er al mail wordt opgehaald (weglaten bij een nieuw postvak)
 *   schat    vraagt de cloud hoeveel mail een keuze is: { mails, bytes, vrij, server, onbekend } (src/mail/schatting.ts). Mag mislukken.
 *   gmail    Gmail geeft per dag maar een deel door; dat zeggen we erbij
 *   eigen    begrijpt deze server een eigen keuze? Zo niet, dan sturen we alleen het aantal dagen
 * `waarde()` geeft wat er naar de server moet, of een fout met een zin voor onder het formulier.
 */
export function periodeKeuze(plek, { periode, since, schat, gmail = false, eigen = true, label = "Hoe ver terug" }) {
  const opties = [...(PERIODEN.includes(periode) ? [] : [periode]), ...PERIODEN];
  plek.className = "periode";
  plek.innerHTML = `<label>${label}<select name="periode">${opties.map((p) => `<option value="${p}"${p === periode ? " selected" : ""}>${naam(p)}</option>`).join("")}<option value="zelf">Zelf een aantal kiezen</option><option value="datum">Vanaf een datum</option></select></label>
    <div class="row" data-bij="zelf" hidden><label>Aantal<input name="periodeAantal" type="number" inputmode="numeric" min="1" step="1" required placeholder="Bijv. 18"></label><label>Eenheid<select name="periodeEenheid"><option value="d">Dagen</option><option value="m" selected>Maanden</option><option value="j">Jaren</option></select></label></div>
    <label data-bij="datum" hidden>Vanaf welke dag<input name="periodeDatum" type="date" required max="${vandaag()}"></label>
    <p class="form-msg err" role="alert" data-fout hidden></p><small data-uitleg role="status"></small><small data-gevolg role="status" hidden></small>`;
  const $ = (s) => plek.querySelector(s), kies = $("[name=periode]"), aantal = $("[name=periodeAantal]"), datum = $("[name=periodeDatum]");
  let beurt = 0, wacht = null;
  luistert.get(plek)?.abort(); const weg = new AbortController(), { signal } = weg; luistert.set(plek, weg);

  const uitkomst = () => (kies.value === "datum" ? (datum.value ? lees(datum.value, vandaag()) : { fout: "datum" }) : lees(kies.value === "zelf" ? `${aantal.value}${$("[name=periodeEenheid]").value}` : kies.value, vandaag()));
  const zeg = (el, tekst, klasse) => { el.textContent = tekst; el.hidden = !tekst; if (klasse !== undefined) el.className = klasse; };
  const fout = (tekst = "") => zeg($("[data-fout]"), tekst);

  function uitleg(k) {
    if (since === undefined) return k.since === null ? "Al je mail, ook de oudste." : `Mail vanaf ${dag(k.since)}.`;
    if (k.periode === periode) return since === null ? "Al je mail, ook de oudste." : `Nu vanaf ${dag(since)}.`;
    if (k.since === null) return "Alle oudere mail komt erbij. Er komt niets dubbel.";
    if (since !== null && k.since < since) return `Mail vanaf ${dag(k.since)} komt erbij. Er komt niets dubbel.`;
    return `Wat al in je cloud staat, blijft staan. Ophalen gaat voortaan terug tot ${dag(k.since)}.`;
  }
  function toon(streng) {
    const k = uitkomst(), mijn = ++beurt, box = $("[data-gevolg]"); clearTimeout(wacht);
    for (const el of plek.querySelectorAll("[data-bij]")) { el.hidden = el.dataset.bij !== kies.value; el.querySelectorAll("input, select").forEach((x) => (x.disabled = el.hidden)); }
    for (const x of [aantal, datum]) x.setCustomValidity(k.fout ? FOUT[k.fout] : "");
    fout(k.fout && streng ? FOUT[k.fout] : ""); zeg($("[data-uitleg]"), k.fout ? "" : uitleg(k)); zeg(box, "", "");
    const langer = since === undefined || (since !== null && (k.since === null || k.since < since));
    if (k.fout || !langer || (k.days && k.days < LANG)) return;
    if (!schat) return zeg(box, ...klaar(null));
    zeg(box, "Even kijken hoeveel mail dit is…");
    wacht = setTimeout(async () => { const s = await schat(stuur(k)).catch(() => null); if (mijn === beurt && plek.isConnected) zeg(box, ...klaar(s)); }, 500);
  }
  const klaar = (s) => { const [tekst, erg] = gevolg(s, gmail); return [tekst, erg ? "note" : ""]; };
  const stuur = (k) => ({ days: k.days, ...(eigen ? { periode: k.periode } : {}) });

  kies.onchange = () => { toon(false); if (kies.value === "zelf") aantal.focus(); else if (kies.value === "datum") datum.focus(); };
  plek.addEventListener("input", (e) => { if (e.target !== kies) toon(false); }, { signal });
  plek.addEventListener("change", (e) => { if (e.target !== kies) toon(true); }, { signal });
  // De browser houdt een datum in de toekomst of een half getal zelf tegen, in zijn eigen woorden. Die van ons zijn duidelijker.
  plek.addEventListener("invalid", (e) => { e.preventDefault(); fout(FOUT[uitkomst().fout ?? (kies.value === "datum" ? "datum" : "getal")]); const blok = plek.closest("details"); if (blok) blok.open = true; e.target.focus(); }, { capture: true, signal });
  toon(false);

  const waarde = () => { const k = uitkomst(); if (k.fout) throw new Error(FOUT[k.fout]); return k; };
  return { /** Er is een andere map of een ander label gekozen: schat opnieuw. */ opnieuw: () => toon(false), waarde: () => stuur(waarde()), /** De begindag als JJJJ-MM-DD; null = alles. */ vanaf: () => { const k = waarde(); return k.since === null ? null : new Date(k.since).toISOString().slice(0, 10); } };
}
