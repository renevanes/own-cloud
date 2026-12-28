import { CIJFERS, DAG, POST } from "/shared/bouwstenen.js";
import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";

/**
 * De bouwstenen die een stijl op de schermen kan zetten: je dag en je cijfers boven aan Vandaag, en je post boven de mail. Welke vorm ze hebben staat in
 * de stijl zelf (`vormen`, stijlen/LEESMIJ.md); het tekenen doet web/shared/bouwstenen.js. Een stijl zonder vormen laat alles zoals het altijd was.
 * Wat hier staat is steeds iets wat de app toch al ophaalde.
 */
const UUR = 3600e3, uurVan = (ms, begin) => Math.min(24, Math.max(0, (ms - begin) / UUR)), dagBegin = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Hoelang het nog duurt, in gewone woorden. */
export function nog(ms) {
  const m = Math.max(1, Math.round(ms / 60e3)), u = Math.floor(m / 60), rest = m % 60;
  if (!u) return m === 1 ? "Over 1 minuut" : `Over ${m} minuten`;
  return !rest ? `Over ${u} uur` : rest === 1 ? `Over ${u} uur en 1 minuut` : `Over ${u} uur en ${rest} minuten`;
}

function maak({ esc }, delen) {
  const $ = (s) => document.querySelector(s), held = $("#dagHeld"), cijfers = $("#dagCijfers"), post = $("#postHeld"), lijst = $(".list-pane");
  const vorm = (soort) => delen.thema.vormen()[soort];
  const breed = (el) => Math.round(el.clientWidth) || Math.min(innerWidth, 390);

  /**
   * Je dag: groot wat er nu is of zo komt, daaronder de tekening. `items` is wat Vandaag ook als lijst laat zien (nu, straks en morgen; de plek in die rij is
   * wat een tik opent), `heel` alles van vandaag, ook wat al geweest is. Geeft terug of hij er staat.
   */
  function dag({ items, heel, grens, fout }) {
    const soort = DAG[vorm("dag")]; held.hidden = !soort; if (!soort) return false;
    const nu = Date.now(), begin = dagBegin(), morgen = begin + 25 * UUR, plek = (e) => items.indexOf(e), tijden = items.filter((e) => !e.all_day), eerst = tijden.find((e) => grens(e)[0] < new Date(begin).setHours(24, 0, 0, 0));
    const lang = items.filter((e) => e.all_day && grens(e)[0] <= nu), rest = [...tijden.filter((e) => e !== eerst).map((e) => [e, `${grens(e)[0] >= new Date(begin).setHours(24, 0, 0, 0) ? "Morgen " : ""}${tijd(grens(e)[0])}`]), ...lang.map((e) => [e, "Hele dag"])];
    const [van, tot] = eerst ? grens(eerst) : [], groot = eerst ? `<button type="button" class="held-eerst" data-geen-icoon data-afspraak="${plek(eerst)}"><b class="num">${tijd(van)}</b><span>${esc(eerst.title)}</span><small>${van <= nu ? `Nu, tot ${tijd(tot)}` : nog(van - nu)}${eerst.location ? ` · ${esc(eerst.location)}` : ""}</small></button>`
      : `<div class="held-eerst"><b>${heel.length ? "Klaar" : "Vrij"}</b><span>${esc(fout ?? (heel.length ? "Vandaag niets meer." : "Geen afspraken vandaag."))}</span></div>`;
    const teken = () => soort({ nu: uurVan(nu, begin), breed: breed(held.lastElementChild), items: heel.filter((e) => !e.all_day).map((e) => { const [a, b] = grens(e); return { a: uurVan(a, begin), b: Math.max(uurVan(a, begin) + 0.25, uurVan(b, begin)), eerst: e === eerst, tijd: tijd(a) }; }).filter((x) => x.a < 24 && morgen) });
    held.dataset.vorm = vorm("dag");
    held.innerHTML = `<div class="held-tekst">${groot}${rest.length ? `<p class="held-rest">${rest.slice(0, 2).map(([e, wanneer]) => `<button type="button" data-geen-icoon data-afspraak="${plek(e)}"><span class="num">${wanneer}</span> ${esc(e.title)}</button>`).join("")}</p>` : ""}</div><a class="held-beeld" href="#agenda" aria-label="Alles in je agenda"></a>`;
    held.lastElementChild.innerHTML = teken(); // de tekening past zich aan de plaats aan die hij krijgt
    return true;
  }

  /** Een rijtje getallen met elk een kleine grafiek. Elk opent zijn eigen scherm. */
  function getallen(rij) {
    const soort = CIJFERS[vorm("cijfers")]; cijfers.hidden = !soort || !rij.length; if (cijfers.hidden) return false;
    cijfers.dataset.vorm = vorm("cijfers");
    cijfers.innerHTML = rij.map((c) => `<a class="cijfer" href="${c.naar}">${icoon(c.icoon)}<b class="num">${c.getal}</b><span>${c.naam}</span><small>${c.sub}</small>${soort(c)}</a>`).join("");
    return true;
  }
  /** Wat er op Vandaag te tellen valt, uit wat daar al is opgehaald. Wie een blok weghaalde, ziet zijn getal ook niet. */
  function vandaag({ post: berichten, taken, week, grens }) {
    const begin = dagBegin(), uit = [];
    if (berichten) {
      const nieuw = berichten.filter((m) => m.date >= begin), reeks = Array.from({ length: 12 }, (_, i) => nieuw.filter((m) => Math.floor(uurVan(m.date, begin) / 2) === i).length), open = berichten.filter((m) => !m.is_read).length;
      uit.push({ naar: "#mail", icoon: "mail", naam: "Mail vandaag", getal: nieuw.length, sub: `${open} ongelezen`, reeks, nu: Math.floor(new Date().getHours() / 2) });
    }
    if (taken) { const laat = taken.items.filter((t) => t.datum && t.datum < new Date().toLocaleDateString("sv")).length; uit.push({ naar: "#taken", icoon: "taken", naam: "Te doen", getal: taken.totaal ?? taken.items.length, sub: laat ? `${laat} te laat` : "Vandaag", aantal: taken.totaal ?? taken.items.length, laat }); }
    if (week) {
      const dagen = Array.from({ length: 7 }, (_, i) => { const d = new Date(begin); d.setDate(d.getDate() + i); return d.getTime(); }), reeks = dagen.map((d, i) => week.filter((e) => { const [a, b] = grens(e); return a < (dagen[i + 1] ?? d + 24 * UUR) && b > d; }).length);
      uit.push({ naar: "#agenda", icoon: "agenda", naam: "Afspraken", getal: week.length, sub: "Komende week", reeks, nu: 0, namen: dagen.map((d) => new Date(d).toLocaleDateString("nl-NL", { weekday: "short" })) });
    }
    return getallen(uit);
  }

  /** Hoeveel er vandaag binnenkwam en wanneer, boven de mail. Alleen bij de inbox zelf, niet als je zoekt of ergens anders kijkt. */
  let laatst = null;
  function berichten(b) {
    laatst = b; const soort = POST[vorm("post")], begin = dagBegin(), items = b?.inbox ? b.items : null; post.hidden = !soort || !items?.length; if (post.hidden) return;
    const nieuw = items.filter((m) => m.date >= begin), reeks = Array(24).fill(0), open = items.filter((m) => !m.is_read).length; for (const m of nieuw) reeks[Math.min(23, Math.floor(uurVan(m.date, begin)))]++;
    post.dataset.vorm = vorm("post"); post.innerHTML = `<p class="held-tekst"><b class="num">${nieuw.length}</b><span>vandaag<small>${open} ongelezen</small></span></p>${soort({ reeks, uur: new Date().getHours(), breed: breed(post) })}`;
  }
  // Wie naar beneden schuift wil lezen: dan maakt de tekening plaats. Alleen als er genoeg onder zit, anders springt de lijst heen en weer.
  lijst.addEventListener("scroll", () => {
    if (post.hidden) return; const ver = lijst.scrollHeight - lijst.clientHeight, weg = post.classList.contains("weg");
    if (!weg && lijst.scrollTop > 24 && ver > 260) post.classList.add("weg"); else if (weg && lijst.scrollTop < 2) post.classList.remove("weg");
  }, { passive: true });

  window.addEventListener("stijl", () => { berichten(laatst); if (!$("#tab-vandaag").hidden) delen.vandaag.teken(); });
  let rust; addEventListener("resize", () => { clearTimeout(rust); rust = setTimeout(() => berichten(laatst), 150); });
  return { dag, vandaag, berichten, /** Hoeveel punten hoogte dit van Vandaag vraagt, om de lijsten eronder passend te maken. */ hoogte: () => [held, cijfers].reduce((s, el) => s + (el.hidden ? 0 : el.offsetHeight), 0) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
