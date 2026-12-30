/** Een back-up die er al staat op slot zetten (src/console/opslot.ts): je cloud kan er dan alleen iets aan toevoegen, en je servers kunnen niet meer bij je opslag. */
import { $, api, busy, esc, formMsg, root } from "./basis.js";
import { zetTimer } from "./stand.js";
import { koppelSleutel, sleutelUit, sleutelVak } from "./sterkesleutel.js";
import { goHash } from "./terug.js";

let anders = false;
const terug = `<button type="button" class="btn quiet" id="back">Terug</button>`;
const zet = (kop, lead, inhoud) => {
  root.innerHTML = `<section class="center" style="max-width:620px"><h1>${kop}</h1>${lead ? `<p class="lead" role="status">${lead}</p>` : ""}${inhoud}</section>`;
  if ($("#back")) $("#back").onclick = () => gezien(() => goHash("opslag"));
  if ($("#weer")) $("#weer").onclick = () => gezien(renderOpslot);
};
const gezien = async (dan) => { await api("/api/opslot/gezien", { method: "POST" }).catch(() => {}); dan(); };

export async function renderOpslot() {
  const r = await api("/api/opslot"), b = r.bezig;
  if (b) return loopt(r);
  const x = r.open[0]; if (!x) return zet("Je back-ups staan op slot", "Je cloud kan er alleen iets aan toevoegen. Wie op een server inbreekt, kan ze niet wissen.", `<div class="actions">${terug}</div>`);
  const a = x.aanbieder, punten = [
    ...x.namen.map((n) => `<b>${esc(n)}</b> krijgt een sleutel waarmee je cloud alleen iets kan toevoegen. Oude versies blijven staan.`),
    ...(x.servers ? [`Je servers bij ${esc(a.naam)} krijgen een eigen account, dat niet bij je opslag kan. Je krijgt daar misschien een mail over.`] : []),
  ];
  zet("Back-up op slot zetten", "Dan kan niemand die op een server inbreekt je back-up wissen. Je cloud werkt gewoon door.", `
    <ul class="guide">${punten.map((p) => `<li>${p}</li>`).join("")}</ul>
    <form class="fields" id="f">${sleutelVak(a, r.kan, anders)}
      <p class="muted" style="margin:0"><small>Er verandert pas iets als Beheer heeft geprobeerd of het klopt.</small></p>
      <p class="msg" role="status"></p><div class="actions" style="margin:0"><button class="btn primary">Op slot zetten</button>${terug}</div></form>`);
  const f = $("#f"), opnieuw = () => void renderOpslot().catch((e) => formMsg(f, e.message));
  koppelSleutel(f, a, () => { anders = true; opnieuw(); }, opnieuw);
  f.onsubmit = async (e) => {
    e.preventDefault(); formMsg(f, "", true);
    try { await busy($("button.primary", f), () => api("/api/opslot", { method: "POST", body: { id: a.id, ...sleutelUit(f, a, anders) } })); anders = false; opnieuw(); } catch (err) { formMsg(f, err.message); }
  };
}

function loopt(r) {
  const b = r.bezig;
  if (b.fout) return zet("Op slot zetten lukte niet", "", `<p class="msg err" role="alert">${esc(b.fout)}</p><div class="actions"><button type="button" class="btn primary" id="weer">Opnieuw proberen</button>${terug}</div>`);
  if (b.klaar) return zet("Je back-up staat op slot", r.open.length ? "Er is er nog een, bij een andere aanbieder." : "Je cloud kan er alleen iets aan toevoegen. Wie op een server inbreekt, kan hem niet wissen.",
    `${b.account ? `<p class="muted">Je servers gebruiken het token van je account bij ${esc(b.naam)} niet meer. Het stond wel op je servers. Maak daarom voor jezelf een nieuw, en trek het oude in.</p>` : ""}
    <div class="actions">${r.open.length ? `<button type="button" class="btn primary" id="weer">Verder met de rest</button>` : ""}${terug}</div>`);
  zet("Bezig met op slot zetten", "Dat duurt meestal een paar minuten. Houd Beheer open.", `<progress aria-label="Bezig met op slot zetten"></progress>`);
  const klok = setInterval(async () => {
    if (location.hash !== "#opslot") return clearInterval(klok);
    const nu = await api("/api/opslot").catch(() => null);
    if (nu?.bezig?.fout || nu?.bezig?.klaar) { clearInterval(klok); loopt(nu); }
  }, 1500);
  zetTimer(klok);
}
