/** Oude back-ups weghalen waar je cloud dat zelf niet mag (src/console/opruimen.ts): eerst zien wat er weg gaat en wat er blijft, dan pas wissen. */
import { icoon } from "/shared/iconen.js";
import { $, api, busy, esc, FLAGS, formMsg, mbStr, root } from "./basis.js";
import { zetTimer } from "./stand.js";
import { koppelSleutel, sleutelUit, sleutelVak } from "./sterkesleutel.js";
import { goHash } from "./terug.js";

const dag = (t) => new Date(t).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
let anders = false;
const terug = `<button type="button" class="btn quiet" id="back">Terug</button>`;
const zet = (kop, lead, inhoud) => {
  root.innerHTML = `<section class="center" style="max-width:620px"><h1>${kop}</h1>${lead ? `<p class="lead" role="status">${lead}</p>` : ""}${inhoud}</section>`;
  if ($("#back")) $("#back").onclick = () => klaar(() => goHash("opslag"));
  if ($("#weer")) $("#weer").onclick = () => klaar(renderOpruimen);
};
const klaar = async (dan) => { await api("/api/opruimen/gezien", { method: "POST" }).catch(() => {}); dan(); };

export async function renderOpruimen() {
  let r = await api("/api/opruimen");
  if (!r.namen.length) return zet("Back-ups opruimen", "Al je back-ups kan je cloud zelf opruimen. Hier hoef je niets te doen.", `<div class="actions">${terug}</div>`);
  // Wat je een uur geleden zag kan al veranderd zijn.
  if (!r.nu || (r.nu.fase === "gekeken" && Date.now() - r.nu.at > 50 * 60_000)) { await api("/api/opruimen/kijk", { method: "POST" }); r = await api("/api/opruimen"); }
  teken(r);
}

function plek(p) {
  const weg = p.stand === "weg", zin = [];
  if (p.stand === "fout") zin.push(`<span class="msg err" role="alert">${esc(p.fout)}</span>`);
  if (p.stand === "niets") zin.push("Hier is nu niets om weg te halen.");
  if (p.stand === "kan" || weg) {
    const { back: b, bestanden: f } = p;
    if (b.aantal === 1) zin.push(weg ? `1 back-up is weg, samen met wat erbij hoort ${mbStr(b.bytes)}.` : `1 back-up kan weg, samen met wat erbij hoort ${mbStr(b.bytes)}.`);
    else if (b.aantal) zin.push(weg ? `${b.aantal} back-ups zijn weg, samen ${mbStr(b.bytes)}.` : `${b.aantal} back-ups kunnen weg, samen ${mbStr(b.bytes)}.`);
    else if (b.bytes) zin.push(weg ? `Oude wijzigingen zijn weg, samen ${mbStr(b.bytes)}.` : `Oude wijzigingen kunnen weg, samen ${mbStr(b.bytes)}.`);
    if (f.aantal === 1) zin.push(weg ? `1 weggegooid bestand is weg, ${mbStr(f.bytes)}.` : `1 weggegooid bestand kan weg, ${mbStr(f.bytes)}.`);
    else if (f.aantal) zin.push(weg ? `${f.aantal} weggegooide bestanden zijn weg, samen ${mbStr(f.bytes)}.` : `${f.aantal} weggegooide bestanden kunnen weg, samen ${mbStr(f.bytes)}.`);
  }
  if ((p.stand === "kan" || weg) && p.resten?.aantal) zin.push(weg ? `Resten van oefeningen zijn weg, samen ${mbStr(p.resten.bytes)}.` : `Resten van oefeningen kunnen weg, samen ${mbStr(p.resten.bytes)}.`);
  if (p.oudste && p.stand !== "fout") zin.push(p.blijft === 1 ? `1 back-up blijft, van ${dag(p.oudste)}.` : `${p.blijft} back-ups blijven. De oudste is van ${dag(p.oudste)}.`);
  return `<li><span class="flag">${FLAGS[p.land] ?? icoon("opslag")}</span><b>${esc(p.naam)}</b><span class="sub">${zin.join(" ")}</span></li>`;
}

function teken(r) {
  const s = r.nu, a = r.aanbieder, lijst = s.plekken.length ? `<ul class="items">${s.plekken.map(plek).join("")}</ul>` : "";
  if (s.fase === "kijken") { zet("Kijken wat er weg kan", "Dat kan een paar minuten duren. Er verandert nog niets. Houd Beheer open.", `<progress aria-label="Kijken wat er weg kan"></progress>`); return volg(); }
  if (s.fase === "wissen") { zet("Bezig met opruimen", "Dat kan een paar minuten duren. Houd Beheer open.", `<progress aria-label="Bezig met opruimen"></progress>`); return volg(); }
  if (s.fout) return zet("Opruimen kan nu niet", "", `<p class="msg err" role="alert">${esc(s.fout)}</p><div class="actions"><button type="button" class="btn primary" id="weer">Opnieuw kijken</button>${terug}</div>`);
  if (s.fase === "klaar") {
    const mis = s.plekken.some((p) => p.stand === "fout"), rest = s.plekken.some((p) => p.stand === "kan");
    if (rest && !mis) return zet("De eerste zijn opgeruimd", "De rest staat bij een andere aanbieder.", `${lijst}<div class="actions"><button type="button" class="btn primary" id="weer">Verder met de rest</button>${terug}</div>`);
    return zet(mis ? "Niet alles is opgeruimd" : "Je back-ups zijn opgeruimd", "", `${lijst}<div class="actions">${mis ? `<button type="button" class="btn primary" id="weer">Opnieuw kijken</button>` : ""}${terug}</div>`);
  }
  const keuzes = [s.schema === "uit" ? "Je cloud bewaart nu alle back-ups. Hoe lang ze blijven kies je in je cloud, bij Back-ups." : s.schema === "straks" ? "Je keuze bij Back-ups is van vandaag, en gaat morgen in." : "",
    s.dagen ? "" : "Weggegooide bestanden blijven nu altijd in je back-ups. Hoe lang ze blijven kies je in je cloud, bij Regels."].filter(Boolean).map((z) => `<p class="muted">${z}</p>`).join("");
  const lead = "Je cloud mag deze back-ups niet wissen. Zo kan een inbreker ze ook niet weggooien. Jij kunt het wel, met je sterke sleutel.";
  if (!s.plekken.some((p) => p.stand === "kan")) return zet("Back-ups opruimen", lead, `${lijst}${keuzes}<div class="actions"><button type="button" class="btn" id="weer">Opnieuw kijken</button>${terug}</div>`);
  const meer = new Set(s.plekken.filter((p) => p.stand === "kan").map((p) => p.bij)).size > 1 ? `<p class="muted">Dit gaat per aanbieder, met een eigen sleutel. We beginnen met ${esc(a.naam)}.</p>` : "";
  zet("Back-ups opruimen", lead, `${lijst}${keuzes}${meer}<form class="fields" id="f">${sleutelVak(a, r.kan, anders)}
      <p class="msg" role="status"></p><div class="actions" style="margin:0"><button class="btn primary">Voorgoed weghalen</button>${terug}</div></form>`);
  const f = $("#f"), opnieuw = () => void renderOpruimen().catch((e) => formMsg(f, e.message));
  koppelSleutel(f, a, () => { anders = true; opnieuw(); }, opnieuw);
  f.onsubmit = async (e) => {
    e.preventDefault(); formMsg(f, "", true);
    const body = sleutelUit(f, a, anders);
    if (!confirm("Dit voorgoed weghalen?\n\nJe kunt het daarna nergens meer terughalen. Klopt het aantal dat blijft?")) return;
    try { await busy($("button.primary", f), () => api("/api/opruimen", { method: "POST", body })); anders = false; opnieuw(); } catch (err) { formMsg(f, err.message); }
  };
}

function volg() {
  const klok = setInterval(async () => {
    if (location.hash !== "#opruimen") return clearInterval(klok);
    const r = await api("/api/opruimen").catch(() => null);
    if (r && !["kijken", "wissen"].includes(r.nu?.fase)) { clearInterval(klok); if (r.nu) teken(r); else void renderOpruimen(); }
  }, 1500);
  zetTimer(klok);
}
