import { icoon } from "/shared/iconen.js";
import { begin, dag, geld, hoelang, merk, moment, nf, toenZin, WAAROM } from "./backupdoelen.js";

/**
 * De vijfde vraag bij Back-uptests (src/zekerheid/overstap.ts): de oefening met een kleine proefcloud die van aanbieder wisselt. De stand komt met het
 * scherm mee; de rest haalt het venster zelf op.
 */
const VRAAG = "Ook bij een andere aanbieder?";
const NIET = {
  ...WAAROM,
  aanbieder: "Hiervoor moet je cloud op twee plekken zelf een server kunnen huren. Koppel nog een aanbieder bij Mijn clouds, dan kan het wel.",
};
const klaarMerk = `<span class="sv-merk goed">Klaar</span>`, bezigMerk = `<span class="sv-merk">Bezig</span>`;

export function overstapRij(o, esc) {
  const kort = o.bezig ? "Nu bezig" : o.stand === "nooit" ? "Nog niet geoefend" : o.stand === "mis" ? "De laatste oefening mislukte" : begin(moment(o.at));
  return `<li><button type="button" class="meer-row" data-overstap><span class="grow">${VRAAG}<small>${esc(kort)}</small></span>${merk(o.stand)}${icoon("rechts", "chev")}</button></li>`;
}

export function maakOverstapvenster({ api, esc, kijkMee }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "overstapDlg"; document.body.append(dialog);
  let d = null;

  /** Alle stappen, en bij welke hij nu is. */
  function stappen({ fase, nr, plekken, opslag }) {
    const l = [opslag ? `Opslag maken bij ${opslag}` : "Een tijdelijke map in je opslag", ...plekken.flatMap((p, i) => (i ? [`Verdergaan bij ${p}`, `De oude bij ${plekken[i - 1]} weer aan, en op slot`] : [`Beginnen bij ${p}`])), "Alles opruimen"];
    const nu = { opslag: 0, begin: nr ? 2 * nr : 1, wacht: nr ? 2 * nr : 1, slot: 2 * nr + 1, uit: 2 * nr + 2, opruimen: l.length - 1 }[fase];
    return `<ul class="feature-list" data-stappen>${l.map((t, i) => `<li><span class="grow">${esc(t)}</span>${i < nu ? klaarMerk : i === nu ? bezigMerk : ""}</li>`).join("")}</ul>`;
  }
  /** Wat er de laatste keer uitkwam, per plek. */
  function uitslag(u) {
    const o = u.opslag, plek = (p, i) => {
      const er = p.klaar === undefined ? "Hier kwam hij niet op gang." : !i ? `Hier begon de proefcloud, na ${hoelang(p.klaar)}.` : p.er < p.hoort ? `Hier ging hij verder, maar er ontbrak iets: ${nf(p.er)} van de ${nf(p.hoort)} dingen waren er.` : `Hier ging hij verder na ${hoelang(p.klaar)}. Alles was er.`;
      return `<li><span class="grow"><b>${esc(p.plek)}</b><small>${er}</small>${p.slot ? `<small>${p.uit ? `Toen deze weer aanging, was hij na ${hoelang(p.slot.na)} op slot.` : `Deze was na ${hoelang(p.slot.na)} op slot.`}</small>` : ""}</span></li>`;
    };
    return `<p>${u.ok ? "Gelukt" : "Mislukt"}, ${esc(moment(u.at))}.${u.ok ? "" : ` ${esc(begin(u.detail))}.`}</p><ul class="feature-list">
      <li><span class="grow"><b>${o.aanbieder ? "Opslag maken" : "Opslag"}</b><small>${o.fout ? `Dit lukte niet bij ${esc(o.plek)}.` : o.ms ? `Gemaakt bij ${esc(o.plek)}, in ${hoelang(o.ms)}.` : o.aanbieder ? `Bij ${esc(o.plek)} kwam dit niet af.` : `Een tijdelijke map in ${esc(o.plek)}.`}</small></span></li>${u.plekken.map(plek).join("")}</ul>
      <p class="muted">${esc(toenZin(u.toen))} ${u.kosten ? `Het kostte ongeveer ${geld(u.kosten)}.` : ""}</p>`;
  }
  function straks() {
    if (d.waarom) return d.waarom === "grens" ? `Een oefening kost nu ongeveer ${geld(d.prijs)}. Samen met de vraag hierboven is dat meer dan je grens.` : NIET[d.waarom];
    return `Een oefening kost nu ongeveer ${geld(d.prijs)}. Hij gaat langs ${esc(d.plekken.join(", "))}.${d.opslag ? ` De opslag laat hij zelf maken bij ${esc(d.opslag)}.` : ""}`;
  }
  function teken(melding = "", fout = false) {
    const b = d?.bezig;
    dialog.innerHTML = `<h3>${VRAAG}</h3><p class="muted">Je cloud maakt een kleine proefcloud met verzonnen gegevens. Die gaat uit, en gaat daarna verder bij een andere aanbieder. Gaat de oude weer aan, dan hoort hij op slot te gaan. Van je eigen gegevens gaat niets mee, en na afloop gaat alles weg.</p>
      ${!d ? `<p class="muted">Bezig met laden…</p>` : b ? `<p>Begonnen ${esc(moment(b.begin))}. Hij stopt uiterlijk ${esc(moment(b.tot))}.</p>${stappen(b)}` : `${d.laatst ? uitslag(d.laatst) : ""}<p>${straks()}</p>
        ${d.volgende === null ? "" : `<p>${d.volgende > Date.now() ? `De volgende oefening is rond ${esc(dag(d.volgende))}.` : "Je cloud begint er zelf aan zodra het kan."}</p>`}
        <p class="muted">Hoe vaak en wat het hooguit mag kosten, kies je bij de vraag hierboven: Ook zonder mijn servers?</p>`}
      <p class="form-msg ${fout ? "error" : "ok"}" role="status">${esc(melding)}</p>
      <div class="row"><span class="grow"></span>${!d || b?.fase === "opruimen" ? "" : b ? `<button type="button" class="ghost" data-stop>Stoppen</button>` : `<button type="button" class="ghost" data-nu ${d.waarom ? "disabled" : ""}>Nu oefenen</button>`}<button type="button" class="primary" data-close>Sluiten</button></div>`;
  }
  const haal = async (melding) => { d = await api("/api/backuptests/overstap"); teken(melding); };
  dialog.addEventListener("click", async (e) => {
    if (e.target === dialog || e.target.closest("[data-close]")) return dialog.close();
    const b = e.target.closest("[data-nu], [data-stop]"); if (!b) return;
    b.disabled = true;
    try {
      const nu = "nu" in b.dataset; await api(`/api/backuptests/overstap/${nu ? "nu" : "stop"}`, { method: "POST" });
      await haal(nu ? "De oefening begint zo. Je cloud werkt gewoon door; je hoeft dit scherm niet open te houden." : "De oefening stopt. De tijdelijke servers gaan weg."); kijkMee();
    } catch (err) { teken(err.message, true); }
  });
  return {
    open() { d = null; teken(); dialog.showModal(); haal().catch((err) => teken(err.message, true)); },
    /** De stand liep verder terwijl het venster open is. */
    async bij() { if (!dialog.open || !d) return; const liep = !!d.bezig, was = JSON.stringify(d); d = await api("/api/backuptests/overstap"); if (JSON.stringify(d) !== was) teken(liep && !d.bezig ? "De oefening is klaar." : ""); },
  };
}
