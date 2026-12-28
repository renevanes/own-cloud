import { leeg } from "/shared/deelscherm.js";
import { icoon } from "/shared/iconen.js";
import { euro } from "/shared/werkgetallen.js";

/** Wat iedereen nog terugkrijgt. Overmaken doe je bij je bank; hier houd je bij wat er gedaan is. */
export function maakUitbetalen({ ds, zet, esc, melding, ga, teken, regel, dag }) {
  const bonnen = (n) => (n === 1 ? "Eén onkostenregel" : `${n} onkostenregels`);
  return {
    async lijst() {
      const r = await zet("/uitbetalen", "GET"), n = ds.past(66, 330), p = ds.bladen(r.items, n);
      return `${r.items.length ? `<ul class="file-list">${p.deze.map((i) => `<li><a class="file-row" href="#deel/onkosten/uitbetalen/${i.wie.id}"><span class="tegel">${icoon("persoon")}</span><span class="grow"><b>${esc(i.wie.naam)}</b><small>${[bonnen(i.aantal), i.rekening ? "" : "nog geen rekeningnummer"].filter(Boolean).join(" · ")}</small></span><span class="ok-geld">${euro(i.bedrag)}</span></a></li>`).join("")}</ul>${p.knoppen}` : leeg("goed", "Iedereen heeft het geld terug.")}
        ${r.eerder.length ? `<details class="fold" data-nofold><summary>Eerder uitbetaald</summary><ul class="ok-eerder">${r.eerder.slice(0, 6).map((e) => `<li><span class="grow"><b>${esc(e.wie.naam)}</b><small>${dag(e.betaald)}, ${euro(e.bedrag)}</small></span><button type="button" class="ghost" data-terugzetten="${e.wie.id}" data-dag="${e.betaald}" aria-label="${`Toch niet betaald: ${esc(e.wie.naam)}, ${dag(e.betaald)}`}">${icoon("terugdraai")}Toch niet</button></li>`).join("")}</ul></details>` : ""}`;
    },
    async persoon(id) {
      const p = await zet(`/uitbetalen/${id}`, "GET"); if (!p.items.length) return { titel: esc(p.wie.naam), html: leeg("goed", "Er staat niets meer open.") };
      const over = (label, tekst, kopie) => `<li><span class="grow"><small>${label}</small><b>${esc(tekst)}</b></span><button type="button" class="ghost icoonknop" data-kopie="${esc(kopie)}" aria-label="${label} kopiëren">${icoon("kopieer")}</button></li>`, b = ds.bladen(p.items, ds.past(66, 560, 12));
      return { titel: p.wie.naam, deze: p, html: `<div class="ok-over">${p.qr ? `<figure><img src="/api/onkosten/uitbetalen/${id}/qr.svg?${p.bedrag}" alt="QR-code om te betalen" width="150" height="150"><figcaption>Scan met je bankapp</figcaption></figure>` : ""}
          <ul class="ok-eerder">${over("Bedrag", euro(p.bedrag), euro(p.bedrag, false))}${p.rekening ? over("IBAN", p.rekening.iban.replace(/(.{4})(?=.)/g, "$1 "), p.rekening.iban) + (p.rekening.naam ? over("Op naam van", p.rekening.naam, p.rekening.naam) : "") : ""}${over("Omschrijving", p.kenmerk, p.kenmerk)}</ul></div>
        ${p.rekening ? "" : `<p class="ok-let">${icoon("let-op")}<span>${esc(p.wie.naam)} heeft nog geen rekeningnummer ingevuld. Dat kan bij Onkosten, achter het tandwiel.</span></p>`}
        <form class="ok-betaal" id="okBetaal"><label>Overgemaakt op<input type="date" name="dag" required max="${p.vandaag}" value="${p.vandaag}"></label><button class="primary">${icoon("vink")}Op betaald zetten</button><p class="error" role="alert"></p></form>
        <ul class="file-list">${b.deze.map((r) => regel(r)).join("")}</ul>${b.knoppen}` };
    },
    async betaald(form, p) {
      const k = form.querySelector("button"); k.disabled = true;
      try { const dag_ = form.dag.value, r = await zet("/uitbetaald", "POST", { wie: p.wie.id, ids: p.items.map((i) => i.id), dag: dag_ }); melding(`${euro(r.bedrag)} op betaald gezet.`, async () => { await zet("/uitbetaald/terug", "POST", { wie: p.wie.id, dag: dag_ }); await teken(); }); ga("uitbetalen"); }
      catch (e) { k.disabled = false; form.querySelector(".error").textContent = e.message; }
    },
    async terug(b) { await zet("/uitbetaald/terug", "POST", { wie: Number(b.dataset.terugzetten), dag: b.dataset.dag }); melding("Staat weer open."); await teken(); },
  };
}
