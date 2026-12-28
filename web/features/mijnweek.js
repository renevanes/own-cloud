// Mijn week binnen Werk (src/werk/week.ts): je uren per dag, wat er nog mist en wat er aankomt.
import { icoon } from "/shared/iconen.js";
import { uurTekst } from "/shared/werkgetallen.js";
import { dagTekst, dagVan } from "./taken.js";

export function createMijnWeek({ api, esc, naam, rij, venster, dlg, ga, probeer, maandag, verder }) {
  const $ = (s, el = document) => el.querySelector(s);
  async function open(van = maandag(dagVan(new Date()))) {
    const nu = dagVan(new Date()), w = await api(`/api/werk/week?van=${van}&vandaag=${nu}`), deze = van === maandag(nu), top = Math.max(480, ...w.dagen.map((d) => d.minuten)), kort = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("nl-NL", { weekday: "short" });
    const a = w.antwoord ?? [], dagen = (ms) => { const n = Math.floor((Date.now() - ms) / 864e5); return n < 1 ? "sinds gisteren" : n === 1 ? "sinds een dag" : `sinds ${n} dagen`; };
    const verschil = w.minuten - w.vorige, regels = [
      a.length ? rij("data-antwoord", a.length === 1 ? `${esc(a[0].klant)} wacht op antwoord` : `${a.length} mails wachten op antwoord`, a.length === 1 ? esc(a[0].onderwerp) : esc([...new Set(a.map((x) => x.klant))].slice(0, 3).join(", ")), "", "mail") : "",
      w.leeg.length ? rij('data-naar="uren"', w.leeg.length === 1 ? "Eén dag zonder uren" : `${w.leeg.length} dagen zonder uren`, w.leeg.map(kort).join(", "), "", "let-op") : "",
      ...w.budget.map((p) => rij(`data-naar="klant/${p.klant}"`, esc(p.naam), p.minuten >= p.budget ? "Afgesproken uren op" : "Uren bijna op", `${uurTekst(p.minuten)} / ${uurTekst(p.budget)}`, "klok")),
      ...w.offertes.map((o) => rij(`data-naar="offerte/${o.id}"`, `Offerte ${esc(o.nummer)}`, `${esc(naam(o.klant))}, geldig tot en met ${dagTekst(o.tot)}`, "", "tekst")),
      w.open ? rij('data-naar="facturen"', "Nog op een factuur te zetten", "", uurTekst(w.open), "bon") : "",
      w.straks.betalen ? rij('data-naar="betalen"', w.straks.betalen === 1 ? "Eén factuur te betalen" : `${w.straks.betalen} facturen te betalen`, "Binnen een week", "", "betaal") : "",
      w.straks.afspraken ? rij("data-agenda", w.straks.afspraken === 1 ? "Eén afspraak met een klant" : `${w.straks.afspraken} afspraken met klanten`, "Binnen een week", "", "agenda") : "",
      w.straks.taken ? rij('data-taken', w.straks.taken === 1 ? "Eén taak" : `${w.straks.taken} taken`, "Binnen een week", "", "taken") : ""].filter(Boolean);
    venster(`<div class="werk-week"><button type="button" class="ghost icoonknop" data-w="-7" aria-label="Vorige week">${icoon("links")}</button><span class="grow"><b data-titel>${deze ? "Deze week" : `${dagTekst(w.van)} tot en met ${dagTekst(w.tot)}`}</b><small>${uurTekst(w.minuten)} uur, waarvan ${uurTekst(w.klant)} voor klanten</small></span><button type="button" class="ghost icoonknop" data-w="7" aria-label="Volgende week">${icoon("rechts")}</button></div>
      <ul class="werk-staven" id="weekStaven">${w.dagen.filter((d, i) => i < 5 || d.minuten).map((d) => `<li><small>${kort(d.dag)}</small><span><i style="width:${(d.klant / top) * 100}%"></i><i class="licht" style="width:${((d.minuten - d.klant) / top) * 100}%"></i></span><b>${d.minuten ? uurTekst(d.minuten) : ""}</b></li>`).join("")}</ul>
      ${w.vorige && !deze ? `<p class="muted">${verschil === 0 ? "Evenveel als de week ervoor." : verschil > 0 ? `${uurTekst(verschil)} uur meer dan de week ervoor.` : `${uurTekst(-verschil)} uur minder dan de week ervoor.`}</p>` : ""}
      ${regels.length ? `<ul class="file-list" id="weekLijst">${regels.slice(0, 7).join("")}</ul>` : ""}<div class="row-actions"><button type="button" class="ghost" data-naar="uren">Naar je uren</button></div>`);
    for (const b of dlg.querySelectorAll("[data-w]")) b.onclick = () => probeer(() => open(verder(van, Number(b.dataset.w))));
    for (const b of dlg.querySelectorAll("[data-naar]")) b.onclick = () => { dlg.close(); ga(b.dataset.naar); };
    const t = $("[data-taken]", dlg); if (t) t.onclick = () => { dlg.close(); location.hash = "taken"; };
    const ag = $("[data-agenda]", dlg); if (ag) ag.onclick = () => { dlg.close(); location.hash = "agenda"; };
    const lees = (id) => { dlg.close(); location.hash = `mail/${id}`; }, an = $("[data-antwoord]", dlg);
    if (an) an.onclick = () => {
      if (a.length === 1) return lees(a[0].id);
      venster(`<h3>Wacht op antwoord</h3><p class="muted">Mail van klanten in je inbox waar je nog niet op antwoordde. Klaar ermee? Archiveer hem dan.</p><ul class="file-list" id="weekAntwoord">${a.slice(0, 6).map((x) => rij(`data-mail="${x.id}"`, esc(x.klant), `${esc(x.onderwerp)}, ${dagen(x.sinds)}`, "", "mail")).join("")}</ul>`);
      for (const b of dlg.querySelectorAll("[data-mail]")) b.onclick = () => lees(b.dataset.mail);
    };
  }
  return { open };
}
