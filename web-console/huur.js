/**
 * Het overzicht voor wie zijn cloud bij een aanbieder heeft: openen, wat er nog moet, je abonnement en hulp. Servers en back-ups zijn het werk van
 * de aanbieder; dat staat bij elkaar onder Techniek. Wie alles zelf regelt ziet dashboard.js.
 */
import { europeMap } from "/shared/europe.js";
import { renderAbo } from "./abonnement.js";
import { $, api, busy, esc, NATIVE, root } from "./basis.js";
import { gebeurd, koppelKnoppen, naarAbo, onderhoud, openAlsKlaar, openKnop, opstarten, serverLijst, serversVan, TITEL, versies, wekKnop } from "./dashboard.js";
import { config, zetTimer } from "./stand.js";
import { keyReminder } from "./stappen.js";

const ZIN = {
  awake: "Je mail, agenda en foto's staan klaar.",
  starting: "Dit duurt meestal 5 tot 10 minuten. Je mag de app intussen sluiten.",
  asleep: "Al je gegevens zijn bewaard. Maak je cloud wakker om hem weer te gebruiken.",
  "falling-asleep": "Alles wordt bewaard. Daarna gaan de servers uit.",
  unreachable: "Vaak gaat dit vanzelf over. Duurt het langer dan een kwartier, vraag dan je aanbieder om hulp.",
  blocked: "Je cloud draait en openen kan gewoon. Alleen Beheer komt er via dit netwerk niet bij.",
  new: "",
};

/** Wijst een eigen domeinnaam bij een ander bedrijf nog niet naar deze cloud? Dan is hij ook nog niet te openen. */
let nogInstellen = false;
/** Die instelling is het enige wat een klant daar zelf voor doet. */
async function domeinVak() {
  nogInstellen = false;
  if (config.dienst.mode !== "own") return;
  const r = await api("/api/dns/check").catch(() => null), box = $("#domein");
  if (!r?.ns?.length || r.delegated || !box) return;
  nogInstellen = true;
  box.innerHTML = `<div class="panel"><b>Nog één ding: stel ${esc(config.domain)} in</b>
    <p style="margin:0">Tot dat gebeurd is, kun je je cloud niet openen en komt er geen mail aan.</p>
    <ol style="margin:0;padding-left:1.3em"><li>Log in bij het bedrijf waar je domeinnaam staat.</li><li>Zoek bij je domeinnaam naar <b>nameservers</b>.</li><li>Vervang wat er staat door deze twee:<br>${r.ns.map((n) => `<code>${esc(n)}</code>`).join("<br>")}</li></ol>
    <div class="actions" style="margin:0"><button class="btn" id="nsKopie">Kopiëren</button><button class="btn primary" id="nsKijk">Ik heb het gedaan</button></div><p class="msg" id="nsMsg" role="status"></p></div>`;
  const zeg = (tekst, soort) => { $("#nsMsg").textContent = tekst; $("#nsMsg").className = `msg ${soort}`; };
  $("#nsKopie").onclick = async () => { try { await navigator.clipboard.writeText(r.ns.join("\n")); zeg("Gekopieerd.", "ok"); } catch { zeg("Kopiëren lukt hier niet. Typ de twee namen over.", "err"); } };
  $("#nsKijk").onclick = async (e) => {
    const nu = await busy(e.target, () => api("/api/dns/check")).catch(() => null);
    if (nu?.delegated) { nogInstellen = false; box.innerHTML = `<p class="note">${esc(config.domain)} is goed ingesteld.</p>`; void teken(); }
    else zeg("Nog niet te zien. Dat kan een paar uur duren. Kijk later nog eens.", "err");
  };
}

export async function renderHuur() {
  root.innerHTML = `<div class="dash huur"><section>
    <div id="side"><p class="muted">Even kijken…</p></div><div id="domein"></div>${keyReminder()}<div id="abo"></div>
    <details class="fold kort"><summary>Op je computer</summary><p>Ga op je computer naar <b>cloud.${esc(config.domain)}</b> en vul je mailadres in: ${esc(config.mailFrom ?? "")}. ${NATIVE ? "Kies voor inloggen met je telefoon, dan keur je het hier goed. " : ""}Je wachtwoord staat bij <a href="#wachtwoorden">Wachtwoorden</a>.</p></details>
    <details class="fold kort" id="techniek"><summary>Techniek</summary><p class="muted">Dit houdt je aanbieder in de gaten. Je hoeft er niets mee.</p><div class="mapwrap alleen-pc" id="map"></div><div id="tech"></div></details>
  </section></div>`;
  void renderAbo().then(naarAbo);
  await domeinVak();
  await teken();
  if ($("#tech")) zetTimer(setInterval(teken, 5000));
}

async function teken() {
  const s = await api("/api/status").catch(() => null), nodes = s && serversVan(s);
  if (!s || !$("#tech")) return;
  // Zolang hij start is er nog niets te regelen, tenzij het misging: dan staat hulp vragen bij Abonnement.
  $(".dash.huur").classList.toggle("start", !!s.launch && !s.launch.done && !s.launch.steps.some((x) => x.state === "fail"));
  if (!nogInstellen) openAlsKlaar(s);
  $("#side").innerHTML = `<h1>${TITEL[s.state]}</h1><p class="state">${s.state === "awake" && nogInstellen ? "Je moet alleen je domeinnaam nog instellen." : ZIN[s.state]}</p>
    <div class="actions">${nogInstellen ? "" : openKnop(s)}${wekKnop(s)}${s.state === "unreachable" ? `<button class="btn" id="vraagHulp">Hulp vragen</button>` : ""}</div>${opstarten(s)}<p class="msg" id="dmsg" role="status"></p>`;
  $("#map").innerHTML = europeMap(nodes.map((n) => ({ ...n, status: s.state === "asleep" ? "ready" : n.status })));
  $("#tech").innerHTML = `${serverLijst(nodes)}${gebeurd(s, 4)}<h2>Back-up en versie</h2><div class="actions">${onderhoud(s)}</div>${versies(s)}`;
  $("#vraagHulp")?.addEventListener("click", () => { location.hash = "hulpvraag"; void naarAbo(); });
  koppelKnoppen(teken);
}
