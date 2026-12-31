/**
 * Bij Kosten: je grens per maand (src/kostengrens.ts). Je cloud vraagt één keer of het bedrag klopt; pas na je ja geeft hij daarbinnen zelf geld uit.
 * Een voorstel vult hij hooguit in als jij erop tikt, en dan nog bevestig je het zelf.
 */

/** Een server met een oudere versie stuurt geen `grens` mee; dan valt er niets te bevestigen. */
const open = (k) => k.grens?.bedrag != null && !k.grens.bevestigd;

export const grensStand = (k, eur) => (k.budget == null ? "Geen" : open(k) ? "Nog niet bevestigd" : eur(k.budget));

/** Bovenaan, tot je ja zegt. */
export function grensVraag(k, eur) {
  if (!open(k)) return "";
  const { bedrag, botst, jij } = k.grens, boven = k.bedrag > bedrag ? ` Je cloud kost nu meer: ${eur(k.bedrag)}.` : "";
  const knop = (n, tekst, soort) => `<button type="button" class="${soort}" data-grens="${n}">${tekst}</button>`;
  return `<div class="note grens-vraag"><p><b>${botst ? "Welke grens per maand geldt?" : `Is ${eur(bedrag)} je grens per maand?`}</b></p>
    <p>${botst ? `Bij Kosten staat ${eur(botst.kosten)} en bij Profiel ${eur(botst.profiel)}. Tot je kiest, telt de laagste.` : "Hij geldt voor alles samen: servers, opslag, verkeer en vaste kosten."}${boven} Tot je ja zegt, past je cloud je servers niet zelf aan. De rest gaat gewoon door.</p>
    ${jij ? `<div class="row">${botst ? knop(botst.kosten, `Kies ${eur(botst.kosten)}`, "ghost") + knop(botst.profiel, `Kies ${eur(botst.profiel)}`, "ghost") : knop(bedrag, "Bevestigen", "primary")}<button type="button" class="ghost" data-grens-anders>Ander bedrag</button></div>` : "<p>Alleen de eigenaar kan dit bevestigen.</p>"}</div>`;
}

/** Bij het invoerveld: een voorstel, of waarom dat er niet is. */
export function grensUitleg(k, eur) {
  const g = k.grens;
  if (!g || g.bedrag !== null) return "";
  return g.voorstel ? `<p class="muted">Voorstel: ${eur(g.voorstel)}. Dat is wat je cloud nu kost, met ruimte om te groeien.</p><button type="button" class="ghost" data-grens-voorstel>Voorstel invullen</button>`
    : k.cluster && !g.bekend ? `<p class="muted">Je cloud kan geen bedrag voorstellen, want niet van alles is de prijs in euro's bekend.</p>` : "";
}

export function grensKnoppen(root, k, kies) {
  const veld = root.querySelector("#budgetForm input"), naarVeld = () => { veld.closest("details").open = true; veld.focus(); veld.select(); };
  root.querySelectorAll("[data-grens]").forEach((b) => { b.onclick = () => { b.disabled = true; kies(Number(b.dataset.grens)).finally(() => { b.disabled = false; }); }; });
  const anders = root.querySelector("[data-grens-anders]"); if (anders) anders.onclick = naarVeld;
  const stel = root.querySelector("[data-grens-voorstel]"); if (stel) stel.onclick = () => { veld.value = String(k.grens.voorstel); naarVeld(); };
}
