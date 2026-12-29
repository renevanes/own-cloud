/**
 * Een probleem doorgeven zonder zoeken. Dit onthoudt wat er in dit venster misging, zet "Probleem kopiëren" naast een foutmelding, en maakt er
 * één leesbare tekst van om bij Claude te plakken, of bij wie je helpt. Voor de webapp (features/probleem.js), Beheer (web-console/probleem.js)
 * en het startscherm van de app (android/app/src/main/www/doorgeven.js).
 *
 * Een foutmelding hoeft hier niets voor te doen: vragen aan de cloud lopen langs `misluktVerzoek`, en de zin die daarna op het scherm komt
 * wordt vanzelf herkend. De knop komt alleen bij iets waar je zelf niets aan kunt doen: een storing in de cloud, geen antwoord, een fout in een
 * scherm, of dezelfde weigering voor de tweede keer. Er wordt niets bewaard en niets verstuurd; alles gaat eerst door schoon.js.
 */
import { plek, schoon } from "./schoon.js";

const MAX = 10, OPNIEUW_MS = 120_000, ZOEK_MS = 5_000;
/** Wat er misging, het nieuwste vooraan. */
export const gebeurd = [];
/** De schermen waar je net was, het nieuwste vooraan. */
const schermen = [];

/** Alleen welk scherm het is: "#mail", "#instellingen/gezondheid". Wat je opende of zocht staat er nooit bij. */
export function scherm(adres = location) {
  const [, een = "", twee = ""] = /^#([a-z]+)(?:\/([a-z]+))?/.exec(adres.hash) ?? [];
  return `${adres.pathname === "/" ? "" : plek(adres.pathname)}${een ? `#${een}` : ""}${een === "instellingen" && twee ? `/${twee}` : ""}` || "/";
}
/** Aanroepen bij het begin: onthoudt langs welke schermen je kwam. */
export function volgSchermen() {
  const zet = () => { const s = scherm(); if (schermen[0] !== s) { schermen.unshift(s); schermen.length = Math.min(schermen.length, 6); } };
  zet(); addEventListener("hashchange", zet);
}

function noteer(p) {
  const vorige = gebeurd.find((x) => x.tekst === p.tekst && x.wat === p.wat && Date.now() - x.at < OPNIEUW_MS);
  const nieuw = { at: Date.now(), scherm: scherm(), ...p, keer: (vorige?.keer ?? 0) + 1 };
  if (vorige) gebeurd.splice(gebeurd.indexOf(vorige), 1);
  gebeurd.unshift(nieuw); gebeurd.length = Math.min(gebeurd.length, MAX);
  return nieuw;
}
/** Een vraag aan de cloud die niet lukte. `naast`: bij welke zin de knop hoort, als dat niet `message` is. `altijd`: ook een gewone weigering krijgt meteen de knop (Beheer). */
export function misluktVerzoek(methode, pad, { message, naast, status = 0, kenmerk, stappen, appUit }, altijd = false) {
  if (status === 401 || appUit || !message || plek(pad) === "/api/probleem") return; // een app die voor jou uit staat (src/rechten) is geen storing
  const p = noteer({ wat: `${methode} ${plek(pad)}`, status, tekst: String(message), naast: naast || undefined, kenmerk, stappen });
  if (navigator.onLine !== false && (altijd || status >= 500 || !status || p.keer > 1)) wijs(p);
}
/** Een fout in de code van een scherm. */
export function schermFout(e) {
  return noteer({ tekst: `${e.name}: ${e.message}`, code: String(e.stack ?? "").split("\n").filter((r) => /^\s*at |@/.test(r)).slice(0, 8).map((r) => r.trim().replaceAll(location.origin, "")).join("\n") });
}
/** Het scherm zegt het in eigen woorden: bij deze zin hoort dit probleem. */
export const inWoorden = (p, zin) => { if (p) { p.zin = zin; p.knop ||= !p.wat && !!bijKnop.doe; } return zin; };
/** Hoort deze zin bij iets wat net misging? Dan dat probleem (melding.js zet er dan de knop bij). */
export const bijZin = (zin) => gebeurd.find((p) => p.knop && Date.now() - p.at < ZOEK_MS && (p.zin === zin || zin.includes(p.tekst)));

// ───────── De knop naast de foutmelding ─────────

/** Door het scherm zelf te zetten: wat er moet gebeuren als iemand op de knop tikt. Krijgt het probleem en de knop. */
export const bijKnop = { doe: null };
export function maakKnop(p) {
  const b = document.createElement("button"); b.type = "button"; b.className = "probleem-knop"; b.textContent = "Probleem kopiëren";
  b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); return bijKnop.doe?.(p, b); };
  return b;
}
/** De zin komt vaak pas even later op het scherm. Een paar seconden kijken, en dan niet meer. Er is nooit meer dan één kijker tegelijk. */
let zoekt = null, tot = 0, oog = null, straks = 0;
function wijs(p) {
  if (!bijKnop.doe) return;
  p.knop = true; zoekt = p; tot = Date.now() + ZOEK_MS;
  oog ??= new MutationObserver(() => { straks ||= requestAnimationFrame(kijk); });
  oog.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  straks ||= requestAnimationFrame(kijk); setTimeout(() => { if (Date.now() >= tot) oog.disconnect(); }, ZOEK_MS + 50);
}
function kijk() {
  straks = 0;
  const p = zoekt; if (!p) return;
  const loop = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.data.includes(p.naast ?? p.tekst) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
  for (let t; (t = loop.nextNode());) {
    const el = t.parentElement;
    if (el.closest("script, style, textarea, pre, button, select, #melding") || !el.checkVisibility()) continue;
    zoekt = null; oog.disconnect(); zetNaast(el, p, el.closest("ul.results") ?? el); return;
  }
}
/** Na de zin (of na de lijst waar hij in staat) en niet erin: een schermlezer leest de melding dan voor zonder de knop, en het scherm kan de zin gewoon vervangen. */
function zetNaast(el, p, na) {
  if (na.nextElementSibling?.classList.contains("probleem-knop")) na.nextElementSibling.remove();
  const b = maakKnop(p); na.matches("li") ? na.append(b) : na.after(b); // tussen twee regels van een lijst hoort geen knop
  const weg = new MutationObserver(() => { if (el.isConnected && el.textContent.includes(p.naast ?? p.tekst)) return; b.remove(); weg.disconnect(); });
  weg.observe(na, { childList: true, characterData: true, subtree: true }); weg.observe(na.parentElement, { childList: true });
}

// ───────── De tekst ─────────

const twee = (n) => String(n).padStart(2, "0");
/** "27-12-2026 23:41:12", in de tijd van dit toestel. */
export const wanneer = (ms) => { const d = new Date(ms); return `${twee(d.getDate())}-${twee(d.getMonth() + 1)}-${d.getFullYear()} ${twee(d.getHours())}:${twee(d.getMinutes())}:${twee(d.getSeconds())}`; };
const inspring = (t) => String(t).split("\n").map((r) => `  ${r.trim()}`).join("\n");

/**
 * Het hele rapport. Alles mag ontbreken, behalve `versies`.
 *   p         wat er misging (uit `gebeurd`), of { tekst, app } voor een regel uit het foutlogboek
 *   notitie   wat iemand er zelf bij typte: gaat ongewijzigd mee
 *   versies   [["Cloud", "1.259"], …]
 *   cloud     het antwoord van /api/probleem; cloudMis: waarom dat er niet is
 *   controles de punten van Gezondheid die aandacht vragen
 */
export function rapport({ p = null, notitie = "", versies = [], cloud = null, cloudMis = "", controles = [], telefoon = [], nu = Date.now() }) {
  const uit = [`Probleem in Eigen Cloud${p?.kenmerk ? ` (kenmerk ${p.kenmerk})` : ""}`, "Dit rapport komt uit de app. Wachtwoorden, sleutels, mailadressen en namen van bestanden zijn eruit gehaald.", ""];
  const kop = (t) => uit.push("", t), regel = (naam, w) => { if (w) uit.push(`${naam}: ${w}`); };
  if (notitie.trim()) uit.push(`In mijn woorden: ${notitie.trim()}`, "");
  if (p) {
    regel("Foutmelding", schoon(p.tekst, 1500));
    regel("Wanneer", `${wanneer(p.at)}${p.keer > 1 ? `, ${p.keer} keer` : ""}`);
    regel("Scherm", p.scherm);
    regel("Toen op", p.toestel);
    if (p.wat) regel("Verzoek", `${p.wat}, ${p.status ? `antwoord ${p.status}` : "geen antwoord"}`);
    if (p.stappen?.length) { uit.push("Stappen:"); for (const s of p.stappen) uit.push(inspring(schoon(s, 400))); }
    if (p.code) uit.push("Plek in de code:", inspring(schoon(p.code, 2000)));
  }
  regel("Gemaakt", wanneer(nu));
  regel("Tijdzone", Intl.DateTimeFormat().resolvedOptions().timeZone);
  for (const [naam, w] of versies) regel(naam, w);
  if (schermen.length) regel("Laatste schermen", schermen.join(", "));

  const c = cloud?.probleem;
  if (c) { kop(`Wat er in de cloud misging (${c.kenmerk})`); uit.push(`${wanneer(c.at)}, ${c.wat}, antwoord ${c.status}, versie ${c.versie}${c.keer > 1 ? `, ${c.keer} keer` : ""}`, inspring(c.tekst)); }
  if (cloudMis) { kop("De cloud gaf geen uitleg"); uit.push(inspring(schoon(cloudMis, 400))); }
  if (controles.length) { kop("Gezondheid"); for (const x of controles) uit.push(`- ${x.status === "fail" ? "Probleem" : "Waarschuwing"}, ${x.title}: ${schoon(x.detail, 400)} [${x.id}]`); }
  if (telefoon.length) { kop("Op deze telefoon"); for (const [naam, w] of telefoon) uit.push(`- ${naam}: ${schoon(w, 1500).replace(/\n/g, "\n  ")}`); }
  const eerder = gebeurd.filter((x) => x !== p).slice(0, 6);
  if (eerder.length) { kop("Eerder in dit venster"); for (const x of eerder) uit.push(`- ${wanneer(x.at)} ${x.wat ? `${x.wat}, ${x.status || "geen antwoord"}: ` : ""}${schoon(x.tekst, 300)}${x.kenmerk ? ` (${x.kenmerk})` : ""}`); }
  if (cloud?.eerder?.length) { kop("Andere fouten in de cloud, laatste twee dagen"); for (const x of cloud.eerder) uit.push(`- ${wanneer(x.at)} ${x.wat}, ${x.status}${x.keer > 1 ? `, ${x.keer} keer` : ""} (${x.kenmerk})`, inspring(x.tekst)); }
  if (cloud?.gebeurd?.length) { kop("Wat de cloud meldde, laatste twee dagen"); for (const x of cloud.gebeurd) uit.push(`- ${wanneer(x.at)} ${x.tekst}`); }
  if (cloud?.app?.length) { kop("Foutlogboek van de app"); for (const x of cloud.app) uit.push(`- ${wanneer(x.at)} ${x.soort}, versie ${x.versie}`, inspring(x.tekst)); }
  if (cloud?.servers?.length) { kop("Servers"); for (const s of cloud.servers) uit.push(`- ${s.naam}${s.naam === cloud.server ? " (doet nu het werk)" : ""}: ${s.soort}, ${s.waar}, ${s.stand}${s.mis ? `, ${s.mis}` : ""}`); }
  return uit.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Op het klembord: via de app als dat kan, anders de browser, en anders op de oude manier. Geeft terug of het lukte. */
export async function kopieer(tekst, brug) {
  try { if (typeof brug?.kopieer === "function" && brug.kopieer(tekst)) return true; } catch { /* oude app */ }
  try { await navigator.clipboard.writeText(tekst); return true; } catch { /* mag niet, of niet via https */ }
  const v = document.createElement("textarea"); v.value = tekst; v.style.cssText = "position:fixed;inset:0;opacity:0"; v.setAttribute("aria-hidden", "true");
  (document.querySelector("dialog:modal") ?? document.body).append(v); v.select();
  try { return document.execCommand("copy"); } catch { return false; } finally { v.remove(); }
}
