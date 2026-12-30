/**
 * Aanbod: een pakket zonder derde server. De opslag bevestigt dan bij een storing dat de reserve het mag overnemen, in plaats van een kleine derde
 * server (src/broker/scheids.ts). De Dienst rekent uit wat het scheelt en wat er dan nog mag uitvallen; de eigenaar kiest.
 */
import { $$, busy, confirmDlg, esc, euro, setMsg, toast } from "./basis.js";
import { rerender } from "./navigatie.js";
import { api } from "./sessie.js";

const scheelt = (z) => (z.scheelt ? ` Dat scheelt je ongeveer ${euro(z.scheelt)} per klant per maand (excl. btw).` : "");
function regel(b) {
  const z = b.zonderDerde;
  if (b.opslagBeslist) return "Zonder derde server: de opslag beslist mee bij een storing.";
  if (!z) return "";
  if (!z.kan) return "Dit pakket heeft zijn witness nodig. De opslag kan hier niet meebeslissen, want die staat bij dezelfde aanbieder als een van de servers.";
  return (z.opslag ? "De opslag kan meebeslissen in plaats van de witness." : "De servers met gegevens kunnen samen beslissen, zonder witness.") + scheelt(z);
}
/** Onder de servers van een pakket: wat er kan, wat het scheelt, en de knop. */
export function derdeVak(b) {
  const t = regel(b); if (!t) return "";
  return `<div><p class="hint" data-derde>${esc(t)}</p>${b.zonderDerde?.kan ? `<div class="row"><button type="button" class="btn small" data-zonder="${esc(b.id)}">Zonder derde server</button></div>` : ""}</div>`;
}

const DOOR = ["", "De cloud werkt dan door als er een server uitvalt.", "De cloud werkt dan door als er een server uitvalt, en ook als alles in één stad uitvalt.", "De cloud werkt dan door als er een server uitvalt, en ook als alles bij één aanbieder uitvalt."];
function vraag(b, z) {
  return [
    z.opslag ? "Nieuwe klanten krijgen geen witness meer. Valt er een server uit, dan bevestigt hun opslag dat de andere het mag overnemen." : "Nieuwe klanten krijgen geen witness meer. Hun servers met gegevens beslissen samen.",
    DOOR[z.straks], z.straks < z.nu ? "Dat is minder dan nu, met de witness erbij." : "", "Wie al klant is houdt zijn servers.",
    `De prijs blijft ${euro(b.monthly)} tot je hem zelf aanpast. Welke prijs erbij past, staat daarna bij Prijs en herziening.`,
  ].filter(Boolean).join(" ");
}
export function koppelDerde(bundles) {
  for (const knop of $$("[data-zonder]")) knop.onclick = async () => {
    const b = bundles.find((x) => x.id === knop.dataset.zonder);
    if (!(await confirmDlg("Zonder derde server?", vraag(b, b.zonderDerde), "Zonder derde server"))) return;
    await busy(knop, async () => {
      try {
        await api(`/v1/admin/bundles/${encodeURIComponent(b.id)}`, { method: "PUT", body: { placement: b.placement.filter((p) => p.kind === "data") } });
        toast("Bewaard voor nieuwe klanten"); rerender();
      } catch (err) { setMsg(knop.closest("form").querySelector(".msg"), err.message); }
    });
  };
}
