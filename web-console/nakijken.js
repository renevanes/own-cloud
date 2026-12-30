/** Je back-ups nakijken van buiten je servers (src/console/nakijken.ts): rechtstreeks bij de aanbieder, dus zonder dat een server ertussen zit. */
import { icoon } from "/shared/iconen.js";
import { $, api, busy, esc, FLAGS, root, time } from "./basis.js";
import { config, zetTimer } from "./stand.js";
import { goHash } from "./terug.js";
import { vanVoor } from "./verder.js";

const terug = `<button type="button" class="btn quiet" id="back">Terug</button>`;
const zet = (kop, lead, inhoud) => {
  root.innerHTML = `<section class="center" style="max-width:620px"><h1>${kop}</h1>${lead ? `<p class="lead" role="status">${lead}</p>` : ""}${inhoud}</section>`;
  if ($("#back")) $("#back").onclick = () => goHash("");
  if ($("#weer")) $("#weer").onclick = () => busy($("#weer"), begin).catch((e) => fout(e.message));
};
const fout = (tekst) => zet("Nakijken lukt nu niet", "", `<p class="msg err" role="alert">${esc(tekst)}</p><div class="actions"><button type="button" class="btn primary" id="weer">Opnieuw nakijken</button>${terug}</div>`);
const begin = async () => { await api("/api/nakijken", { method: "POST", body: {} }); await renderNakijken(); };
/** Een vaste datum, want "van voor gisteren" kan twee dingen betekenen. */
const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const getal = (n) => n.toLocaleString("nl-NL");

export async function renderNakijken() {
  const r = await api("/api/nakijken");
  if (r.bezig && !r.bezig.fout) return loopt();
  if (r.bezig?.fout) return fout(r.bezig.fout);
  if (!r.uitslag) return begin();
  toon(r);
}

function loopt() {
  zet("Je back-ups nakijken", "Dat duurt meestal minder dan een minuut. Er verandert niets.", `<progress aria-label="Je back-ups nakijken"></progress>`);
  const klok = setInterval(async () => {
    if (location.hash !== "#nakijken") return clearInterval(klok);
    const r = await api("/api/nakijken").catch(() => null);
    if (r && (!r.bezig || r.bezig.fout)) { clearInterval(klok); klaar(r); void renderNakijken(); }
  }, 1000);
  zetTimer(klok);
}
/** Het overzicht weet het dan ook meteen. */
const klaar = (r) => { if (config?.nagekeken && r.uitslag) Object.assign(config.nagekeken, { at: r.uitslag.at, mis: r.uitslag.mis, tijd: false }); };

function plek(p, r) {
  const mis = [], zin = [], heeft = (x) => p.punten.includes(x), al = (t) => mis.push(t);
  if (heeft("stil")) al("Gaf geen antwoord.");
  if (heeft("leeg")) al("Hier staat geen volledige back-up.");
  if (heeft("kapot")) al(p.kapot === 1 ? `Van de ${p.geopend} bestanden die Beheer opende is er 1 kapot, sinds ${moment(p.sinds)}.` : `Van de ${p.geopend} bestanden die Beheer opende zijn er ${p.kapot} kapot, sinds ${moment(p.sinds)}.`);
  if (heeft("gewist")) al(p.gewist === 1 ? "Er is 1 bestand gewist. Je cloud kan hier niets wissen, dus dat is bij de aanbieder zelf gedaan." : `Er zijn zeker ${getal(p.gewist)} bestanden gewist. Je cloud kan hier niets wissen, dus dat is bij de aanbieder zelf gedaan.`);
  if (heeft("oud")) al(p.nieuwste === p.vol ? `Sinds ${moment(p.nieuwste)} kwam er niets bij.` : `De laatste volledige back-up is van ${moment(p.vol)}.`);
  if (!heeft("stil")) {
    if (p.nieuwste && !heeft("oud")) zin.push(`Bijgewerkt tot ${time(p.nieuwste)}.`);
    if (!heeft("kapot") && p.geopend) zin.push(p.alles ? `Alle ${getal(p.bekeken)} bestanden staan er. Beheer opende er ${p.geopend}, en die zijn goed.` : `Beheer bekeek ${getal(p.bekeken)} bestanden en opende er ${p.geopend}. Die zijn goed.`);
    if (p.slot) zin.push(`Er staat een back-up op slot die niemand kan weghalen, tot ${new Date(p.slot).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" })}.`);
    if (heeft("los")) zin.push(r.opslot ? `Je cloud kan hier zelf nog wissen. <a href="#opslot">Zet hem op slot</a>.` : "Je cloud kan hier zelf nog wissen.");
  }
  return `<li><span class="flag">${FLAGS[p.land] ?? icoon("opslag")}</span><b>${esc(p.naam)}</b><span class="sub">${mis.map((t) => `<span class="msg err" role="alert">${esc(t)}</span>`).join(" ")} ${zin.join(" ")}</span></li>`;
}

function toon(r) {
  const u = r.uitslag, lijst = `<ul class="items">${u.plekken.map((p) => plek(p, r)).join("")}</ul>`, weer = `<button type="button" class="btn" id="weer">Opnieuw nakijken</button>`;
  const lead = `Nagekeken: ${time(u.at)}. Beheer keek rechtstreeks in je opslag, buiten je servers om.`, gewist = u.plekken.some((p) => p.punten.includes("gewist"));
  if (!u.mis) return zet("Je back-ups zijn in orde", lead, `${lijst}<p class="muted">Als je Beheer opent, kijkt het elke week vanzelf.</p><div class="actions">${weer}${terug}</div>`);
  // Is er een moment bekend, dan is er iets veranderd wat niet hoort. Anders is het eerder een storing.
  const raad = u.sinds ? `<p class="note warn">Weet je niet hoe dit komt, ga dan uit van een inbraak. Zet je servers uit bij je aanbieder. Je cloud kan ergens anders verder met een back-up van voor ${moment(u.sinds)}.</p>`
    : `<p class="note warn">Kijk eerst of je cloud draait en of je aanbieder een storing meldt.</p>`;
  zet("Er klopt iets niet aan je back-ups", lead, `${lijst}${raad}<div class="actions">${u.sinds ? `<button type="button" class="btn primary" id="voor">Verder van voor dat moment</button>` : ""}${gewist ? `<button type="button" class="btn" id="zelf">Dit heb ik zelf gewist</button>` : ""}${weer}${terug}</div>`);
  if ($("#voor")) $("#voor").onclick = () => vanVoor(u.sinds);
  if ($("#zelf")) $("#zelf").onclick = async () => { await busy($("#zelf"), () => api("/api/nakijken/bekend", { method: "POST" })); const nu = await api("/api/nakijken"); klaar(nu); toon(nu); };
}

// ───────── Op het overzicht ─────────

/** Alleen als er iets mis is. */
export const nakijkNoot = () => (config?.nagekeken?.mis ? `<p class="note warn" role="alert">Er klopt iets niet aan je back-ups. <a href="#nakijken">Bekijken</a></p>` : "");
export const nakijkRegel = () => (config?.nagekeken ? `<p class="muted"><small>${config.nagekeken.at ? `Back-ups van buiten je servers nagekeken: ${time(config.nagekeken.at)}.` : "Beheer kan je back-ups ook van buiten je servers nakijken."} <a href="#nakijken">Nakijken</a></small></p>` : "");
/** Is het een week geleden, dan kijkt Beheer zelf, terwijl jij verdergaat. */
export async function kijkVanzelf() {
  if (!config?.nagekeken?.tijd) return;
  config.nagekeken.tijd = false;
  try {
    await api("/api/nakijken", { method: "POST", body: { vanzelf: true } });
    for (let i = 0; i < 60; i++) {
      await new Promise((ok) => setTimeout(ok, 3000));
      const r = await api("/api/nakijken"); if (!r.bezig || r.bezig.fout) return klaar(r);
    }
  } catch { /* de volgende keer weer */ }
}
