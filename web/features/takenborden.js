import { icoon } from "/shared/iconen.js";
import { dagTekst, dagVan, moment, over } from "./taakdag.js";

export const STANDEN = { "": "Te doen", bezig: "Bezig", wacht: "Wacht op iets" };

/**
 * De twee soorten borden voor Taken (bord.js): per stand, en een week met een kolom per dag. `check` vinkt af, `klaar` ververst de rest van de app na een
 * wijziging, `herlaad` haalt alleen het bord opnieuw op.
 */
export function maakBorden({ api, esc, melding, check, klaar, herlaad, stip, lijstNaam }) {
  const wijzig = (t, pad, method, body) => api(`/api/taken/${t.id}${pad}`, { method, body });
  const poging = async (doe) => { try { await doe(); } catch (err) { melding(err.message); } await klaar(); };
  const sub = (t, ...eerst) => [...eerst, t.voor ? `${icoon("persoon", "klein")}${esc(t.voor.naam)}` : "", t.reacties ? `${icoon("vraag", "klein")}${t.reacties}` : "", esc(lijstNaam(t))].filter(Boolean).join(" · ");
  const datum = (t) => (t.datum ? `<span${t.datum < over(0) && !t.klaar ? ' class="laat"' : ""}>${esc(dagTekst(t.datum))}</span>` : "");

  const stand = {
    id: "stand", begin: "", kolommen: () => [...Object.entries(STANDEN), ["klaar", "Klaar"]], stip,
    van: (t) => (t.klaar ? "klaar" : t.stand ?? ""), regel: (t) => sub(t, datum(t)),
    async haal(vraag) { const [doen, af] = await Promise.all([api(`/api/taken?${vraag}&aantal=200`), api(`/api/taken?${vraag}&klaar=1&aantal=20`)]); return [...doen.items, ...af.items]; },
    zet: (t, naar) => poging(async () => {
      if (naar === "klaar") { const r = await wijzig(t, "/klaar", "POST", { klaar: true, datum: t.datum }); if (!r.klaar) melding(`Afgevinkt. Volgende keer: ${dagTekst(r.datum)}.`); return; }
      if (t.klaar) await wijzig(t, "/klaar", "POST", { klaar: false }); await wijzig(t, "", "PATCH", { stand: naar });
    }),
  };

  /** Hoeveel weken vooruit je kijkt; vandaag is altijd de eerste dag. */
  let verder = 0;
  const dag = (n) => over(verder * 7 + n), lang = (d) => new Date(moment(d, 0, 12)).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric" });
  const kort = (d) => new Date(moment(d, 0, 12)).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric" }), klein = (d) => new Date(moment(d, 0, 12)).toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
  /** De herinnering schuift mee met de dag, op dezelfde tijd. Is dat moment al voorbij, dan vervalt hij. */
  function wekker(t, naar) {
    if (!t.herinnering) return {}; if (!t.datum || naar === null) return naar === null ? { herinnering: null } : {};
    const was = new Date(t.herinnering), dagen = Math.round((moment(naar, 0, 12) - moment(t.datum, 0, 12)) / 864e5), wordt = moment(dagVan(was), dagen, was.getHours(), was.getMinutes());
    return { herinnering: wordt > Date.now() ? wordt : null };
  }
  const week = {
    id: "week", get begin() { return dag(0); }, stip,
    kolommen: () => [["geen", "Zonder datum", "Geen dag"], ...Array.from({ length: 7 }, (_, n) => { const d = dag(n); return [d, d === over(0) ? "Vandaag" : d === over(1) ? "Morgen" : lang(d), kort(d)]; })],
    // Wat te laat is staat bij vandaag: daar moet het alsnog gebeuren.
    van: (t) => (!t.datum ? "geen" : t.datum < over(0) ? over(0) : t.datum), regel: (t) => sub(t, t.datum && t.datum < over(0) ? datum(t) : "", t.herhaal ? icoon("herhaal", "klein") : "", t.herinnering ? icoon("bel", "klein") : ""),
    async haal(vraag) { const [deze, los] = await Promise.all([api(`/api/taken?${vraag}${verder ? `&van=${dag(0)}` : ""}&tot=${dag(6)}&aantal=200`), api(`/api/taken?${vraag}&zonder=1&aantal=100`)]); return [...los.items, ...deze.items]; },
    vinkje: (t, i, dicht) => `<button type="button" class="vinkje" role="checkbox" aria-checked="false" data-check="${i}"${dicht ? " disabled" : ""} aria-label="${esc(t.titel)} afvinken">${icoon("vink")}</button>`,
    kop: () => `<div class="bord-week"><button type="button" class="ghost icoonknop" data-week="-1" aria-label="Een week terug" ${verder ? "" : "disabled"}>${icoon("links")}</button><b>${klein(dag(0))} – ${klein(dag(6))}</b><button type="button" class="ghost icoonknop" data-week="1" aria-label="Een week verder">${icoon("rechts")}</button>${verder ? '<button type="button" class="ghost" data-week="0">Vandaag</button>' : ""}</div>`,
    druk(b, items) {
      if (b.dataset.check) { b.disabled = true; b.setAttribute("aria-checked", "true"); return check(items[b.dataset.check]); }
      if (b.dataset.week === undefined) return; const n = Number(b.dataset.week); verder = n ? Math.max(0, verder + n) : 0; herlaad();
    },
    zet: (t, naar) => poging(async () => {
      if (naar === "geen" && t.herhaal) throw new Error("Een taak die terugkomt heeft een datum nodig.");
      const d = naar === "geen" ? null : naar, w = wekker(t, d); await wijzig(t, "", "PATCH", { datum: d, ...w });
      melding(!d ? "De taak heeft geen datum meer." : w.herinnering === null ? `Verplaatst naar ${dagTekst(d)}. De herinnering vervalt, want dat moment is al voorbij.` : `Verplaatst naar ${dagTekst(d)}.`, async () => { await wijzig(t, "", "PATCH", { datum: t.datum, herinnering: t.herinnering }); await klaar(); });
    }),
  };
  return { stand, week };
}
