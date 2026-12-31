/**
 * Het profiel zelf bijstellen met schuiven (profiel.js): bovenaan staat steeds wat het kost en hoeveel servers het zijn,
 * daaronder per groep een paar schuiven, en uitgeklapt alles wat erbij hoort. Schuiven bewaart niets; dat doet pas de knop Opslaan. Het rekenen doet de server.
 */
import { toonWas, wasRegel } from "./profielterug.js";

export const eur = (n) => `€ ${Number(n).toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const GROEPEN = [["zeker", "Zekerheid", ["uitval", "beslist", "eigendom"]], ["backup", "Back-ups", ["kopie", "backup", "opslag"]], ["kosten", "Kosten", ["max", "prijs", "rust"]], ["servers", "Servers", ["kracht", "ruimte", "kleiner"]]];
/** De vakjes van de schuif voor de grens, in euro per maand; helemaal rechts is geen grens. */
const GRENZEN = [10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200, 300];

/** `lijst` maakt de lijst met servers, `gevolgen` de regels eronder; `rekenen` vraagt de server wat een keuze betekent; `venster` opent een venster. */
export function createSchuiven({ esc, lijst, gevolgen, rekenen, venster }) {
  let vak = null, start = null, keuze = null, treden = [], profiel = null, groep = "zeker", beurt = 0, wacht = 0;

  const grenzen = () => [...new Set([...GRENZEN, ...(start.max == null ? [] : [start.max])])].sort((a, b) => a - b);
  const anders = () => treden.some((t) => keuze[t.id] !== profiel.v[t.id]);
  function schuif(id) {
    if (id === "max") { const g = grenzen(); return { naam: "Grens per maand", tot: g.length, nu: keuze.max == null ? g.length : g.indexOf(keuze.max), tekst: (i) => (i === g.length ? "Geen grens" : `Hooguit ${eur(g[i])}`), waarde: (i) => g[i] ?? null }; }
    const t = treden.find((x) => x.id === id);
    return { naam: t.naam, tot: t.opties.length - 1, nu: keuze[id], tekst: (i) => t.opties[i], waarde: (i) => i };
  }

  function teken() {
    vak.querySelector("[data-schuiven]").innerHTML = GROEPEN.find(([g]) => g === groep)[2].filter((id) => id === "max" || treden.some((t) => t.id === id)).map((id) => {
      const s = schuif(id);
      return `<label class="pf-schuif">${esc(s.naam)}<b>${esc(s.tekst(s.nu))}</b><input type="range" name="${id}" min="0" max="${s.tot}" step="1" value="${s.nu}" aria-valuetext="${esc(s.tekst(s.nu))}" style="--vol:${(s.nu / s.tot) * 100}%"></label>${id === "max" ? "" : wasRegel({ esc, id, naam: s.naam })}`;
    }).join("");
    // Wanneer iets ingaat hangt af van wat je bijstelt; zo blijft het venster kort.
    vak.querySelector("[data-wanneer]").textContent = groep === "kosten" && keuze.max !== null ? "Met Opslaan bevestig je een andere grens. Hij geldt ook bij Kosten." : groep !== "backup" ? (start.zelf ? "Wat er met je servers gebeurt, hoor je een dag van tevoren." : "Je servers veranderen pas als je het advies doorvoert.")
      : start.zelf ? "Oude bestanden en het testen van de back-up gaan meteen in. Wat er met je servers gebeurt, hoor je een dag van tevoren." : "Oude bestanden en het testen van de back-up gaan meteen in. Je servers en je aantal back-ups veranderen pas als je het advies doorvoert.";
    vak.querySelectorAll("input[type=range]").forEach((inp) => {
      const s = schuif(inp.name);
      inp.oninput = () => {
        const i = Number(inp.value), tekst = s.tekst(i);
        keuze[inp.name] = s.waarde(i); inp.style.setProperty("--vol", `${(i / s.tot) * 100}%`);
        inp.setAttribute("aria-valuetext", tekst); inp.parentElement.querySelector("b").textContent = tekst;
        terug(); reken();
      };
    });
    vak.querySelectorAll("[data-terugnaar]").forEach((b) => { b.onclick = () => { const { terugnaar: id } = b.dataset; keuze[id] = profiel.v[id]; teken(); reken(0); vak.querySelector(`input[name=${id}]`).focus(); }; });
    terug();
  }
  const terug = () => { vak.querySelector("[data-standaard]").hidden = !anders(); for (const t of treden) toonWas(vak, t.id, keuze[t.id] !== profiel.v[t.id], `${profiel.naam}: ${t.opties[profiel.v[t.id]]}`); };

  /** De twee regels bovenaan blijven even hoog, en wat langer of korter wordt staat onder de schuiven: zo verspringt er niets onder je vinger. */
  function toon({ plan, gevolgen: wat, kort }) {
    const open = [...vak.querySelectorAll("[data-uitkomst] details")].map((d) => d.open);
    vak.querySelector("[data-prijs]").innerHTML = plan ? `<b>Ongeveer ${eur(plan.bedrag)} per maand</b><small>Nu ${eur(plan.nu)}. ${kort.map(esc).join(", ")}</small>` : "<b>Dit past niet</b><small>Er is geen enkele server die hieraan voldoet.</small>";
    vak.querySelector("[data-uitkomst]").innerHTML = plan ? `${plan.letOp.map((t) => `<p class="note">${esc(t)}</p>`).join("")}<details><summary>Wat dit betekent</summary>${gevolgen(wat)}</details><details><summary>Welke servers</summary>${lijst(plan)}</details>`
      : `<p class="note">Verhoog je grens, of kies ruimer.</p>`;
    vak.querySelectorAll("[data-uitkomst] details").forEach((d, i) => { d.open = !!open[i]; });
  }

  /** Even wachten tot de vinger stilstaat; een antwoord op een oudere stand telt niet meer. */
  function reken(na = 200) {
    const mijn = ++beurt, uit = vak.querySelector("[data-prijs]"), err = vak.querySelector(".error"), dit = vak;
    clearTimeout(wacht); uit.setAttribute("aria-busy", "true"); err.textContent = "";
    wacht = setTimeout(async () => {
      try { const r = await rekenen(keuze); if (mijn === beurt && dit === vak) toon(r); }
      catch (e) { if (mijn === beurt && dit === vak) { uit.innerHTML = "<b>Uitrekenen lukte niet</b>"; err.textContent = e.message; } }
      finally { if (mijn === beurt) uit.removeAttribute("aria-busy"); }
    }, na);
  }

  /** Open de schuiven, met `o.keuze` als begin. `o.bewaar` bewaart; lukt dat, dan gaat het venster dicht. */
  return function open(o) {
    start = o.keuze; keuze = { ...o.keuze }; treden = o.treden; profiel = o.profiel;
    const d = venster(`<form id="profielTreden" class="form pf-schuiven"><h3>Zelf bijstellen</h3><p class="pf-prijs" data-prijs aria-live="polite"><b>Bezig met uitrekenen…</b><small>&nbsp;</small></p>
      <div class="seg" role="group" aria-label="Wat je wilt bijstellen">${GROEPEN.map(([g, naam]) => `<label><input type="radio" name="groep" value="${g}" ${g === groep ? "checked" : ""}>${esc(naam)}</label>`).join("")}</div>
      <div data-schuiven></div><div data-uitkomst></div><button type="button" class="ghost" data-standaard hidden>Alle schuiven terugzetten</button>
      <p class="muted" data-wanneer></p><p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button class="primary">Opslaan</button></div></form>`);
    vak = d.querySelector("form"); teken(); reken(0);
    vak.querySelectorAll("[name=groep]").forEach((r) => { r.onchange = () => { groep = r.value; teken(); }; });
    vak.querySelector("[data-standaard]").onclick = () => { for (const t of treden) keuze[t.id] = profiel.v[t.id]; teken(); reken(0); };
    vak.onsubmit = async (e) => {
      e.preventDefault(); const knop = vak.querySelector(".primary"); knop.disabled = true;
      try { await o.bewaar({ ...keuze, ...(keuze.max !== start.max ? { bevestig: true } : {}) }); d.close(); } catch (x) { vak.querySelector(".error").textContent = x.message; knop.disabled = false; }
    };
  };
}
