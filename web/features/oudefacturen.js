// Facturen uit een ander programma overnemen (src/facturen/oud.ts): een lijst, de pdf's zelf, of allebei tegelijk.
import { euro } from "/shared/werkgetallen.js";
import { leesTekst } from "../shared/leestekst.js";
import { dagTekst } from "./taken.js";

export function createOudeFacturen({ api, esc, zeg, venster, dlg, ga, teken }) {
  const facturen = (n) => (n === 1 ? "Eén factuur" : `${n} facturen`), kaart = (kop, sub, rechts = "") => `<li class="file-row"><span class="grow"><b>${kop}</b><small>${sub}</small></span>${rechts ? `<span class="werk-getal">${rechts}</span>` : ""}</li>`;
  function open() {
    venster(`<h3>Oude facturen inlezen</h3><p>Kies de lijst uit je vorige programma (csv), de pdf's, of allebei tegelijk. Dan klopt je jaar en tellen de nummers door.</p><label>Bestanden<input type="file" name="bestanden" multiple required accept=".csv,.txt,.pdf,text/csv,application/pdf"></label>
      <p class="muted">Ze gaan niet naar je boekhouding, want daar staan ze al.</p>`, {
      knop: "Bekijken", bewaar: async (f) => {
        const alle = [...f.bestanden.files], pdfs = alle.filter((b) => /\.pdf$/i.test(b.name)), lijsten = alle.filter((b) => !/\.pdf$/i.test(b.name));
        if (lijsten.some((b) => /\.xlsx?$/i.test(b.name))) throw new Error("Dit is een Excel-bestand. Bewaar het in Excel eerst als csv.");
        if (lijsten.length > 1) throw new Error("Kies één lijst tegelijk.");
        if (!lijsten.length) return () => leesPdfs(pdfs);
        if (lijsten[0].size > 4e6) throw new Error("Dit bestand is te groot.");
        const tekst = await leesTekst(lijsten[0]), r = await api("/api/facturen-inlezen", { method: "POST", body: { tekst } });
        return () => bekijk(tekst, r, pdfs);
      },
    });
  }
  const mis = (l) => (l.length ? `<ul class="file-list">${l.slice(0, 5).map((f) => kaart(esc(f.nummer || f.naam || "Regel"), esc(f.reden))).join("")}</ul>` : "");
  function bekijk(tekst, r, pdfs) {
    const kort = [r.nieuw ? `Van ${dagTekst(r.van)} tot en met ${dagTekst(r.tot)}, samen ${euro(r.bedrag)}.` : "", r.klanten ? (r.klanten === 1 ? "Er komt één klant bij." : `Er komen ${r.klanten} klanten bij.`) : "", r.bekend ? (r.bekend === 1 ? "Eén factuur had je al." : `${r.bekend} facturen had je al.`) : ""].filter(Boolean).join(" ");
    venster(`<h3>${r.nieuw ? `${facturen(r.nieuw)} erbij` : "Geen nieuwe facturen"}</h3>${kort ? `<p>${kort}</p>` : ""}${r.nieuw ? `<p class="muted">Staat niet in de lijst of een factuur betaald is, dan telt hij als betaald zodra hij dertig dagen over zijn datum is.</p>` : ""}
      ${r.fouten ? `<p>${r.fouten === 1 ? "Eén regel nemen we niet mee." : `${r.fouten} regels nemen we niet mee.`}</p>${mis(r.fout)}` : ""}`, {
      ...(r.nieuw || pdfs.length ? { knop: r.nieuw ? "Toevoegen" : "Verder met de pdf's", bewaar: async () => {
        const u = r.nieuw ? await api("/api/facturen-inlezen", { method: "POST", body: { tekst, bewaar: true } }) : r;
        return () => { if (pdfs.length) return leesPdfs(pdfs); zeg(`Toegevoegd. Je volgende factuur krijgt nummer ${u.volgende}.`); ga("facturen"); };
      } } : {}),
    });
  }
  /** Eén voor één: zo zie je hoe ver hij is, en stopt een kapot bestand de rest niet. */
  async function leesPdfs(pdfs) {
    const uit = []; let stop = false;
    venster(`<h3>Pdf's lezen</h3><progress max="${pdfs.length}" value="0" aria-label="Gelezen"></progress><p class="muted" data-nu></p>`, { daarna: async () => {} });
    const balk = dlg.querySelector("progress"), dicht = () => { if (!dlg.open) stop = true; }; // het vorige venster meldt soms nu pas dat het dicht is
    dlg.addEventListener("close", dicht);
    for (const p of pdfs) {
      if (stop) { dlg.removeEventListener("close", dicht); return teken(); }
      dlg.querySelector("[data-nu]").textContent = p.name;
      try {
        const r = await fetch(`/api/facturen-inlezen/pdf?naam=${encodeURIComponent(p.name.slice(-300))}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: p }), u = await r.json().catch(() => ({}));
        uit.push(r.ok ? { ...u, naam: p.name } : { status: "nee", naam: p.name, reden: u.error ?? "Dit lukte niet" });
      } catch { uit.push({ status: "nee", naam: p.name, reden: "Geen verbinding" }); }
      balk.value = uit.length;
    }
    dlg.removeEventListener("close", dicht); if (stop) return teken(); // net gesloten bij de laatste
    klaar(uit);
  }
  function klaar(uit) {
    const nieuw = uit.filter((u) => u.status === "nieuw"), erbij = uit.filter((u) => u.status === "erbij").length, al = uit.filter((u) => u.status === "bekend").length, nee = uit.filter((u) => u.status === "nee").map((u) => ({ nummer: u.naam, reden: u.reden }));
    venster(`<h3>${facturen(uit.length)} bekeken</h3>${erbij ? `<p>${erbij === 1 ? "Eén pdf hoort bij een factuur uit je lijst." : `${erbij} pdf's horen bij facturen uit je lijst.`}</p>` : ""}${al ? `<p>${al === 1 ? "Eén had je al." : `${al} had je al.`}</p>` : ""}
      ${nieuw.length ? `<p>${nieuw.length === 1 ? "Eén is nieuw. Kijk of dit klopt." : `${nieuw.length} zijn nieuw. Kijk of dit klopt.`}</p><ul class="file-list">${nieuw.slice(0, 5).map((u) => kaart(esc(u.nummer), esc(u.klant), euro(u.incl))).join("")}</ul>` : ""}
      ${nee.length ? `<p>${nee.length === 1 ? "Eén lukte niet." : `${nee.length} lukten niet.`}</p>${mis(nee)}` : ""}`);
    dlg.addEventListener("close", () => teken(), { once: true });
  }
  return { open };
}
