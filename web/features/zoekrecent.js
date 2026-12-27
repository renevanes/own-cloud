import * as lade from "/shared/lade.js";
import { icoon } from "/shared/iconen.js";

/**
 * Wat je het laatst zocht en opende, voor het zoekscherm zonder zoekwoord (zoeken.js). Het staat alleen op dit apparaat, per
 * persoon, en is weg na uitloggen. Een regel uit een omgeving zie je alleen daar, of als alles open staat: werk en privé blijven uit elkaar.
 */
const VRAGEN = 3, GEOPEND = 5, BEWAAR = 20;
/** Hier vragen we eerst of het er nog is; de rest ziet dat zelf bij het openen. */
const NOG_ER = { mail: "/api/mail/messages/", agenda: "/api/events/", taken: "/api/taken/", notities: "/api/notities/", bestanden: "/api/bestanden/", fotos: "/api/photos/" };

export function createZoekrecent({ api, esc, me, omgeving }) {
  const sleutel = () => "eigen-zoek-" + me()?.id;
  const lees = () => ({ vragen: [], geopend: [], ...lade.lees(sleutel()) });
  let van = null;
  /** Wat er op dit apparaat staat erbij halen (shared/lade.js). Alles hieronder kijkt daarna in het geheugen. */
  const laad = () => { const k = sleutel(); return (van = { k, klaar: lade.haal(k) }).klaar; };
  /** Eerst weten wat er al stond, dan pas iets erbij zetten. */
  const wijzig = async (doe) => { await (van?.k === sleutel() ? van.klaar : laad()); const d = lees(), nieuw = doe(d); if (nieuw) lade.zet(sleutel(), nieuw); };
  const hier = (x) => { const o = omgeving(); return !o || x.omg === o || x.soort === "instellingen"; };
  const zelfde = (a, b) => a.soort === b.soort && (a.soort === "instellingen" ? a.r.naar === b.r.naar && a.r.titel === b.r.titel : a.r.id === b.r.id);
  const erbij = (lijst, x, gelijk) => [x, ...lijst.filter((y) => !gelijk(y))].slice(0, BEWAAR);
  /** Wat er nu te zien is; `i` is de plek in wat er bewaard is. */
  const zicht = (lijst, n) => lijst.map((x, i) => ({ x, i })).filter(({ x }) => hier(x)).slice(0, n);

  return {
    laad,
    vraag(q) {
      const omg = omgeving() ?? null; if (q.length < 2) return;
      return wijzig((d) => !d.uit && { ...d, vragen: erbij(d.vragen, { q, omg }, (y) => y.omg === omg && y.q.toLowerCase() === q.toLowerCase()) });
    },
    /** `overal`: gezocht buiten de open omgeving om, dan telt waar het zelf hoort. Het stukje tekst uit een bericht bewaren we niet. */
    geopend(soort, icoonNaam, r, overal) {
      const { tekst, ...rest } = r, x = { soort, icoon: icoonNaam, omg: (overal ? r.omgeving : omgeving() ?? r.omgeving) ?? null, r: rest };
      return wijzig((d) => !d.uit && { ...d, geopend: erbij(d.geopend, x, (y) => zelfde(x, y)) });
    },
    pak: (i) => lees().geopend[i],
    async nogEr({ soort, r }) {
      if (!NOG_ER[soort]) return true;
      try { await api(NOG_ER[soort] + r.id); return true; } catch (err) { return ![403, 404, 410].includes(err.status); }
    },
    haalWeg: (wat, i) => wijzig((d) => { d[wat].splice(i, 1); return d; }),
    wis: () => wijzig(({ uit }) => ({ uit, vragen: [], geopend: [] })),
    zet: (aan) => wijzig(() => ({ uit: !aan, vragen: [], geopend: [] })),
    /** Bij uitloggen. Alleen dat je niets wilde laten onthouden blijft staan; dat zegt niets over wat je zocht. */
    async vergeet() { const k = sleutel(), { uit } = await lade.haal(k, {}); await lade.zet(k, null); if (uit) try { localStorage.setItem(k, JSON.stringify({ uit })); } catch { /* er was geen opslag */ } },
    /** `rij` tekent een resultaat zoals in de gewone lijst. */
    html(rij) {
      const d = lees(), vragen = zicht(d.vragen, VRAGEN), geopend = zicht(d.geopend, GEOPEND);
      if (d.uit) return `<p class="muted zoek-onthoud">Wat je zoekt wordt niet onthouden. <button type="button" class="link" data-geen-icoon data-recent="aan">Wel onthouden</button></p>`;
      if (!vragen.length && !geopend.length) return "";
      const weg = (wat, i, naam) => `<button type="button" class="ghost icoonknop" data-recent="weg" data-wat="${wat}" data-nr="${i}" aria-label="${esc(`${naam} uit deze lijst halen`)}">${icoon("sluit")}</button>`;
      const blok = (kop, regels) => (regels.length ? `<div class="zoek-kop"><h3>${kop}</h3></div><ul class="file-list zoek-recent">${regels.join("")}</ul>` : "");
      return blok("Recent gezocht", vragen.map(({ x, i }) => `<li><button type="button" class="file-row" data-recent="vraag" data-q="${esc(x.q)}"><span class="tegel">${icoon("klok")}</span><span class="grow"><b>${esc(x.q)}</b></span></button>${weg("vragen", i, x.q)}</li>`))
        + blok("Laatst geopend", geopend.map(({ x, i }) => `<li>${rij(x, i)}${weg("geopend", i, x.r.titel)}</li>`))
        + `<p class="muted zoek-onthoud">Alleen op dit apparaat. <button type="button" class="link" data-geen-icoon data-recent="wis">Lijst wissen</button> <button type="button" class="link" data-geen-icoon data-recent="uit">Niet meer onthouden</button></p>`;
    },
  };
}
