/** Het menu en van de ene pagina naar de andere. Nieuwe pagina: zet hem in PAGES, KNOWN_PAGES en in route(). */
import { aanbod } from "./aanbod.js";
import { account } from "./account.js";
import { adressen } from "./adressen.js";
import { $, $$, busy, bytes, can, confirmDlg, dateStr, dt, errorBox, esc, euro, formDlg, formObj, loading, me, monthName, root, setMsg, toast, token, zetMe } from "./basis.js";
import { berichten } from "./berichten.js";
import { clouds } from "./clouds.js";
import { datalek, datalekken } from "./datalekken.js";
import { eigen, eigenAandeel, eigenBerichten, eigenKlant, eigenUitnodigingen, eigenVraag, eigenVragen } from "./eigen.js";
import { geld, kosten } from "./geld.js";
import { gereed } from "./gereed.js";
import { huisstijl, lijst } from "./huisstijl.js";
import { antwoorden, hulpvraag, hulpvragen } from "./hulp.js";
import { icoon } from "./iconen.js";
import { applyBrand, renderLogin, shell } from "./inloggen.js";
import { herroepingen, klant, klanten } from "./klanten.js";
import { kort } from "./kort.js";
import { logboek, medewerkers, uitnodigingen } from "./mensen.js";
import { overzicht } from "./overzicht.js";
import { prijs } from "./prijs.js";
import { regels } from "./regels.js";
import { collectief, klus, klussen } from "./samen.js";
import { api } from "./sessie.js";
import { voorwaarden } from "./voorwaarden.js";
import { wachtlijst } from "./wachtlijst.js";
import { wederverkoper, wederverkopers } from "./wederverkopers.js";

/**
 * De pagina uit een adres: "#/klanten", "#klanten" en "#/klant/ord_1" (ook met ?zoekterm) → ["klanten", arg]. Alleen
 * bekende pagina's; anders null. Zo kan de console van de aanbieder het beheer meteen op de goede plek openen.
 */
export function pageOf(hash) {
  const [page = "", arg] = String(hash ?? "").replace(/^#\/?/, "").split("?")[0].split("/");
  return KNOWN_PAGES.includes(page) ? [page, arg] : null;
}
const KNOWN_PAGES = ["overzicht", "clouds", "klanten", "klant", "hulpvragen", "hulpvraag", "antwoorden", "klussen", "klus", "collectief", "wederverkopers", "wederverkoper", "eigen", "eigen-klant", "eigen-vragen", "eigen-vraag", "eigen-uitnodigingen", "eigen-berichten", "eigen-aandeel", "herroepingen", "berichten", "geld", "kosten", "aanbod", "prijs", "regels", "uitnodigingen", "wachtlijst", "huisstijl", "voorwaarden", "medewerkers", "logboek", "gereed", "datalekken", "datalek", "account", "lijst", "adressen"];

const PAGES = [
  { id: "overzicht", label: "Overzicht", icon: "overzicht", perm: "announcements.read" },
  { id: "clouds", label: "Alle clouds", icon: "server", perm: "health" },
  { id: "klanten", label: "Klanten", icon: "persoon", perm: "customers.read" },
  { id: "wachtlijst", label: "Wachtlijst", icon: "klok", perm: "invites", count: "wachtlijst" },
  { id: "wederverkopers", label: "Wederverkopers", icon: "personen", perm: "wederverkoop" },
  { id: "hulpvragen", label: "Hulpvragen", icon: "vraag", perm: "tickets", count: "openTickets" },
  { id: "klussen", label: "Klussen", icon: "lijst", perm: "tickets" },
  { id: "herroepingen", label: "Herroepingen", icon: "terug", perm: "customers.read", count: "herroepingen" },
  { id: "datalekken", label: "Datalekken", icon: "vraag", perm: "announcements", count: "incidenten" },
  { id: "berichten", label: "Berichten", icon: "bericht", perm: "announcements.read" },
  { id: "geld", label: "Geld", icon: "euro", perm: "money" },
  { id: "kosten", label: "Kosten", icon: "kosten", perm: "costs" },
  { id: "aanbod", label: "Aanbod", icon: "pakket", perm: "offering" },
  { id: "prijs", label: "Prijs en herziening", icon: "euro", perm: "offering" },
  { id: "regels", label: "Regels en pakketten", icon: "slot", perm: "offering" },
  { id: "collectief", label: "Collectief", icon: "personen", perm: "offering" },
  { id: "uitnodigingen", label: "Uitnodigingen", icon: "kaartje", perm: "invites" },
  { id: "huisstijl", label: "Huisstijl", icon: "palet", perm: "brand" },
  { id: "voorwaarden", label: "Voorwaarden en privacy", icon: "recht", perm: "brand" },
  { id: "medewerkers", label: "Medewerkers", icon: "personen", perm: "staff" },
  { id: "logboek", label: "Logboek", icon: "logboek", perm: "audit" },
  { id: "gereed", label: "Klaar voor klanten", icon: "lijst", perm: "staff" },
  { id: "lijst", label: "Op de lijst", icon: "lijst", perm: "brand" },
  { id: "adressen", label: "Adressendienst", icon: "wereld", perm: "adressen", when: () => !!me?.adressendienst },
  { id: "eigen", label: "Mijn klanten", icon: "persoon", perm: "eigen" },
  { id: "eigen-vragen", label: "Hulpvragen", icon: "vraag", perm: "eigen" },
  { id: "eigen-uitnodigingen", label: "Uitnodigingen", icon: "kaartje", perm: "eigen" },
  { id: "eigen-berichten", label: "Berichten", icon: "bericht", perm: "eigen" },
  { id: "eigen-aandeel", label: "Mijn aandeel", icon: "euro", perm: "eigen" },
];
export let counts = {};
export function renderNav(current) {
  const parent = { klant: "klanten", hulpvraag: "hulpvragen", antwoorden: "hulpvragen", klus: "klussen", wederverkoper: "wederverkopers", "eigen-klant": "eigen", "eigen-vraag": "eigen-vragen", datalek: "datalekken" }[current] ?? current;
  $("#nav").innerHTML = PAGES.filter((p) => can(p.perm) && (!p.when || p.when())).map((p) =>
    `<a href="#/${p.id}"${p.id === parent ? ' aria-current="page"' : ""}>${icoon(p.icon)}<span class="grow">${esc(p.label)}</span>${p.count && counts[p.count] ? `<span class="count">${counts[p.count]}</span>` : ""}</a>`).join("");
}

export async function start() {
  if (!token) return renderLogin();
  try { zetMe(await api("/v1/admin/me")); }
  catch (e) { if (token) root.innerHTML = `<div class="login">${errorBox(e)}<button class="btn" id="again">Opnieuw proberen</button></div>`, $("#again").onclick = start; return; }
  shell(true);
  applyBrand(me.brand);
  $("#meLink").textContent = me.staff.name || me.staff.email;
  route();
}

async function route() {
  // "#klanten" (zonder schuine streep) werkt ook: dat maakt de console in de app.
  if (/^#[a-z]/.test(location.hash)) { history.replaceState(null, "", `#/${location.hash.slice(1)}`); }
  let [page = "overzicht", arg] = pageOf(location.hash) ?? [];
  if (page === "overzicht" && can("eigen")) page = "eigen"; // een wederverkoper begint bij zijn eigen klanten
  const known = { overzicht, clouds: () => clouds(gereedschap), regels: () => regels(gereedschap), prijs: () => prijs(gereedschap), klanten, klant, hulpvragen: () => hulpvragen(gereedschap), hulpvraag: (id) => hulpvraag(gereedschap, id), antwoorden: () => antwoorden(gereedschap), klussen: () => klussen(gereedschap), klus: (id) => klus(gereedschap, id), collectief: () => collectief(gereedschap), wederverkopers: () => wederverkopers(gereedschap), wederverkoper: (id) => wederverkoper(gereedschap, id), ...EIGEN, herroepingen, berichten, geld, kosten, aanbod, uitnodigingen, wachtlijst, huisstijl, voorwaarden, medewerkers, logboek, gereed, datalekken, datalek, account, lijst, adressen };
  const fn = known[page] ?? overzicht;
  renderNav(page);
  loading();
  try { await fn(decodeURIComponent(arg ?? "")); kort(root); }
  catch (e) { if (me) root.innerHTML = errorBox(e); }
  root.focus({ preventScroll: true });
}
export const rerender = () => route();
/** De pagina's van een wederverkoper. */
const EIGEN = Object.fromEntries(Object.entries({ eigen, "eigen-klant": eigenKlant, "eigen-vragen": eigenVragen, "eigen-vraag": eigenVraag, "eigen-uitnodigingen": eigenUitnodigingen, "eigen-berichten": eigenBerichten, "eigen-aandeel": eigenAandeel }).map(([id, f]) => [id, (arg) => f(gereedschap, arg)]));
/** Voor de pagina's in een eigen bestand. */
export const gereedschap = { $, $$, esc, root, api, can, busy, toast, confirmDlg, formDlg, formObj, setMsg, euro, dt, dateStr, bytes, icoon, monthName, rerender, me: () => me };

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startNavigatie() {
  window.addEventListener("hashchange", () => { if (me) route(); });
  /** De terugveeg in de app sluit eerst een open venster; anders gaat hij gewoon een pagina terug. */
  window.__eigenBack = () => { const d = $("dialog[open]"); if (!d) return null; d.close(); return true; };
}
