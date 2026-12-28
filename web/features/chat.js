import { haal, zet } from "/shared/lade.js";
import { icoon } from "/shared/iconen.js";

/**
 * Chat buiten zijn eigen scherm (web/uitbreidingen/chat.js): hoeveel er nieuw is, berichten die nog weg moeten, en "Praat hierover" bij een
 * bestand, klant, project of groep. Wat je schrijft staat meteen in het gesprek en op dit toestel. Is er geen verbinding, dan gaat het later vanzelf
 * weg, met hetzelfde kenmerk: zo komt een bericht nooit dubbel aan.
 */
const WACHT = "chat-wacht", OPNIEUW = 20_000, ONDERDEEL = "deel-chat";

export function createChat({ api, me, melding }, delen) {
  const kan = () => !!me()?.onderdelen?.includes("chat"), luisteraars = new Set(), zeg = (g, b) => { for (const f of luisteraars) f(g, b); };

  // ───────── Hoeveel er nieuw is ─────────
  let nieuw = 0, straks;
  function zetAantal(el, n) {
    let i = el?.querySelector("[data-chat-nieuw]"); if (!el || !n) return i?.remove();
    if (!i) { i = document.createElement("i"); i.className = "bel-aantal"; i.dataset.chatNieuw = ""; el.append(i); }
    i.textContent = n > 99 ? "99+" : n;
  }
  /** Op de knop van Chat, en staat die niet in je balk dan op Meer: zo zie je het ook zonder meldingen. */
  function toon(n) {
    if (n !== undefined) { clearTimeout(straks); nieuw = n; } n = nieuw; const knop = document.querySelector(`.tabs [data-tab="${ONDERDEEL}"]`), inBalk = knop && !knop.classList.contains("uit-balk");
    zetAantal(knop, n); zetAantal(document.querySelector('.tabs [data-tab="meer"]'), inBalk ? 0 : n);
    for (const el of document.querySelectorAll(`[data-tegel="${ONDERDEEL}"]`)) zetAantal(el, n);
  }
  async function tel() { if (!kan() || document.hidden) return; try { toon((await api("/api/chat/aantal")).nieuw); } catch { /* straks weer */ } }
  const telZo = () => { clearTimeout(straks); straks = setTimeout(tel, 700); }; // staat Chat open, dan telt dat scherm al

  // ───────── Wat nog weg moet ─────────
  let rij = [], bezig = null, klok;
  const bewaar = () => zet(WACHT, rij.length ? rij : null), vanCloud = (err) => err.status >= 400 && err.status < 500 && ![401, 408, 425, 429].includes(err.status);
  function verstuur() {
    clearTimeout(klok);
    return bezig ??= (async () => {
      for (let b; (b = rij.find((x) => !x.fout));) {
        try {
          const bericht = await api(`/api/chat/${b.g}/berichten`, { method: "POST", body: { tekst: b.tekst, sleutel: b.sleutel, ...(b.antwoord ? { antwoord: b.antwoord.nr } : {}), ...(b.bijlagen?.length ? { bijlagen: b.bijlagen.map(({ soort, id }) => ({ soort, id })) } : {}) } });
          rij = rij.filter((x) => x !== b); zeg(b.g, bericht);
        } catch (err) {
          if (!vanCloud(err)) { b.wacht = true; zeg(b.g); klok = setTimeout(verstuur, OPNIEUW); break; }
          b.fout = err.message; zeg(b.g);
        } finally { void bewaar(); }
      }
    })().finally(() => { bezig = null; });
  }
  function stuur(g, bericht) { rij.push({ g, van: me().id, sleutel: crypto.randomUUID(), op: Date.now(), ...bericht }); void bewaar(); zeg(g); void verstuur(); }
  function opnieuw(sleutel) { const b = rij.find((x) => x.sleutel === sleutel); if (b) { delete b.fout; zeg(b.g); void verstuur(); } }
  function vergeet(sleutel) { const b = rij.find((x) => x.sleutel === sleutel); rij = rij.filter((x) => x !== b); void bewaar(); if (b) zeg(b.g); return b; }

  /** Een gesprek met iemand of over iets openen. `wat` = { mens } of { over: "groep" | "klant" | "project" | "bestand", ding }. */
  async function open(wat) {
    try { const { id } = await api("/api/chat/gesprekken", { method: "POST", body: { ...wat, ...(wat.ding ? { ding: String(wat.ding) } : {}) } }); location.hash = `#deel/chat/${id}`; return id; }
    catch (err) { melding(err.status ? err.message : "Geen verbinding met je cloud. Probeer het zo opnieuw."); }
  }

  delen.lijn.bij("chat", (o) => { if (!o.typt) telZo(); }); delen.lijn.bijBegin(() => { if (rij.length) void verstuur(); });
  addEventListener("online", () => { if (rij.length) void verstuur(); }); document.addEventListener("visibilitychange", telZo);

  return {
    kan, toon, nieuw: () => nieuw, tel: telZo, stuur, opnieuw, vergeet, open,
    /** Als je bent ingelogd: wat er de vorige keer niet meer weg kon, gaat nu alsnog. */
    async begin() { if (!kan()) return; rij = [...(await haal(WACHT, [])).filter((b) => b.van === me().id), ...rij]; if (rij.length) void verstuur(); await tel(); },
    wacht: (g) => rij.filter((b) => b.g === g),
    /** `f(gesprek, bericht)`: er ging een bericht weg, of er veranderde iets aan wat wacht. */
    bij(f) { luisteraars.add(f); return () => luisteraars.delete(f); },
    /** De regel "Praat hierover" in een menu; `act` maakt hem zoals de andere regels daar. */
    actie: (act) => (kan() ? act("chat", "gesprek", "Praat hierover") : ""),
    /** Dezelfde als knop. */
    knop: (attr) => (kan() ? `<button type="button" class="ghost" ${attr}>${icoon("gesprek")}Praat hierover</button>` : ""),
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createChat };
