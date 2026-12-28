import { naarBase64 } from "/shared/geluid.js";
import { icoon } from "/shared/iconen.js";
import { spreekIn } from "/shared/inspreken.js";
import { voorlezer } from "/shared/voorlezen.js";
import { bytes } from "/shared/weergave.js";
import { melding } from "./melding.js";

/** Wat de spraakmodellen uit spraak/modellen.json voor je betekenen. */
export const SPRAAK = {
  klein: ["Snel", "Goed genoeg voor een korte vraag."],
  midden: ["Nauwkeurig", "Beter Nederlands, en ongeveer drie keer zo langzaam."],
  groot: ["Zeer nauwkeurig", "Weinig fouten, maar traag. Vraagt veel geheugen."],
};
const DIRECT = "assistentSprekenDirect", TERUG = "assistentSprekenTerug", DOOR = "assistentDoorpraten", BALKJES = 24;
const loopt = (m) => ["ophalen", "controle", "wacht"].includes(m?.stand);
const klok = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const taal = () => (document.documentElement.lang === "en" ? "en" : "nl");
export const direct = () => localStorage.getItem(DIRECT) !== "uit", leestTerug = () => localStorage.getItem(TERUG) === "aan";
export const zetDirect = (aan) => (aan ? localStorage.removeItem(DIRECT) : localStorage.setItem(DIRECT, "uit"));
export const zetTerug = (aan) => (aan ? localStorage.setItem(TERUG, "aan") : localStorage.removeItem(TERUG));

export const praatDoor = () => localStorage.getItem(DOOR) === "aan";
export const zetDoor = (aan) => (aan ? localStorage.setItem(DOOR, "aan") : localStorage.removeItem(DOOR));
/** Hiermee sluit je een doorlopend gesprek af. */
const GENOEG = /^(?:(?:ok|oké|okay|nee|no),? )?(?:stop|klaar|dat was het|dank ?je(?: ?wel)?|bedankt|that'?s (?:all|it)|thanks|thank you)[.!]*$/i;

/**
 * Praten met de assistent (assistent.js): je vraag inspreken, en een antwoord laten voorlezen. Verstaan gebeurt op deze telefoon als daar een
 * spraakmodel staat (Assistent.java), en anders in je eigen cloud (src/assistent/spraak.ts). Het geluid wordt nergens bewaard.
 */
export function maakPraten({ form, veld, esc, telefoon, cloud, haal, vraag }) {
  const app = typeof window.EigenPhone?.aiVersta === "function" ? window.EigenPhone : null;
  const mic = document.createElement("button"), balk = document.createElement("div"), kaart = document.createElement("div");
  Object.assign(mic, { type: "button", id: "aiMic", className: "ghost icoonknop", innerHTML: icoon("microfoon") }); mic.setAttribute("aria-label", "Vraag inspreken");
  Object.assign(balk, { id: "aiLuister", hidden: true }); balk.setAttribute("role", "status"); kaart.id = "aiPraatkaart"; kaart.hidden = true;
  veld.after(balk, mic); form.before(kaart);
  let nu = null, nummer = Math.floor(Math.random() * 1e9), open = false; // nu: { fase: "start" | "luistert" | "verstaat", opname, stop }

  // ───────── Waar kan hij je verstaan? ─────────
  const telSpraak = () => (app && telefoon()?.spraak) || null;
  const telKlaar = () => !!telSpraak()?.modellen.some((m) => m.stand === "klaar"), cloudKlaar = () => cloud()?.spraak?.stand === "klaar";
  const plek = () => (telKlaar() ? "telefoon" : cloudKlaar() ? "cloud" : null);
  const ophalen = () => !!telSpraak()?.modellen.some(loopt) || cloud()?.spraak?.stand === "ophalen";

  // ───────── Tekenen ─────────
  function uitleg() {
    const t = telSpraak(), c = cloud()?.spraak, bezig = t?.modellen.find(loopt) ?? (c?.stand === "ophalen" ? c : null), m = t?.modellen.find((x) => x.id === t.aanrader && x.past), s = c?.modellen?.find((x) => x.id === c.aanrader);
    if (bezig) return `<p><b>Je assistent leert luisteren</b><br><small class="muted">${bezig.stand === "wacht" ? "Wacht op wifi" : `Het spraakmodel wordt opgehaald, ${Math.floor((bezig.deel || 0) * 100)}%`}</small></p><div class="ai-balk"><i style="width:${Math.round((bezig.deel || 0) * 100)}%"></i></div>`;
    const fout = t?.modellen.find((x) => x.stand === "fout")?.fout ?? c?.fout, knoppen = `${m ? `<button type="button" class="primary" data-spraak="telefoon" data-model="${esc(m.id)}">Op deze telefoon zetten (${bytes(m.grootte)})</button>` : ""}${s ? `<button type="button" class="${m ? "ghost" : "primary"}" data-spraak="cloudspraak" data-model="${esc(s.id)}">In je cloud zetten (${bytes(s.grootte)})</button>` : ""}`;
    return `<p><b>Praten met je assistent</b><br><small class="muted">${knoppen ? "Daarvoor haalt hij één keer een spraakmodel op. Wat je zegt blijft op je telefoon of je eigen server, en wordt niet bewaard." : c?.modellen ? "Deze server heeft te weinig geheugen om je te verstaan. Op je telefoon kan het wel, in de app." : "De eigenaar van deze cloud kan dit aanzetten bij Instellingen, Assistent."}</small></p>${fout ? `<p class="error" role="alert">${esc(fout)}</p>` : ""}<div class="row-actions">${knoppen}<button type="button" class="ghost" data-spraak="dicht">Sluiten</button></div>`;
  }
  function teken() {
    if (open && plek()) open = false;
    kaart.hidden = !open; kaart.className = open ? "ai-kaart" : ""; if (open) kaart.innerHTML = uitleg();
    form.classList.toggle("luistert", !!nu); balk.hidden = !nu; veld.hidden = !!nu;
    mic.innerHTML = icoon(nu ? "sluit" : "microfoon"); mic.setAttribute("aria-label", nu ? "Niet versturen" : "Vraag inspreken");
    if (nu) balk.innerHTML = nu.fase === "luistert" ? `<span class="ai-golf" role="img" aria-label="Ik luister">${"<i></i>".repeat(BALKJES)}</span><time>0:00</time>${voorlezer().kan ? `<button type="button" class="ghost icoonknop" data-door aria-pressed="${praatDoor()}" aria-label="Doorpraten: na het antwoord luister ik weer" title="Doorpraten">${icoon("herhaal")}</button>` : ""}` : `<span class="muted">${nu.fase === "start" ? "Microfoon aanzetten…" : "Even verstaan wat je zei…"}</span>`;
    knop();
  }
  /** Tijdens het luisteren is de verzendknop er om te zeggen dat je klaar bent. */
  let knop = () => {};
  const hoogtes = [];
  function golf({ niveau, ms }) {
    hoogtes.push(niveau); if (hoogtes.length > BALKJES) hoogtes.shift();
    balk.querySelectorAll(".ai-golf i").forEach((el, i) => { el.style.height = `${Math.round(10 + 90 * (hoogtes[i - BALKJES + hoogtes.length] ?? 0))}%`; });
    const t = balk.querySelector("time"); if (t) t.textContent = klok(ms);
  }

  // ───────── Luisteren en verstaan ─────────
  /** `vervolg`: hij luistert vanzelf weer, na een antwoord. Zeg je dan niets, dan is het gesprek klaar. */
  async function begin(vervolg = false) {
    if (nu) return;
    if (!plek()) { open = !open; teken(); return; }
    voorlezer().stop(); hoogtes.length = 0;
    const dit = nu = { fase: "start" }; teken();
    try {
      const opname = await spreekIn({ bij: (x) => { if (nu === dit && dit.fase === "luistert") golf(x); }, klaar: (gehoord) => { if (nu !== dit) return; if (gehoord || !vervolg) verstuur(); else weg(); } });
      if (nu !== dit) return void opname.weg();
      dit.opname = opname; dit.fase = "luistert"; teken();
    } catch (e) { if (nu === dit) { nu = null; teken(); } melding(e.message); }
  }
  function weg() { const dit = nu; if (!dit) return; nu = null; dit.opname?.weg(); dit.stop?.(); teken(); }
  async function verstuur() {
    const dit = nu; if (dit?.fase !== "luistert") return;
    dit.fase = "verstaat"; teken();
    try {
      const geluid = await dit.opname.stop(); dit.opname = null; if (nu !== dit) return;
      const tekst = (await (plek() === "telefoon" ? opTelefoon : inCloud)(dit, new Uint8Array(geluid.buffer))).trim(); if (nu !== dit) return;
      nu = null; teken();
      if (!tekst) return melding("Ik hoorde geen woorden. Praat iets dichter bij de microfoon.");
      if (praatDoor() && GENOEG.test(tekst)) return;
      const had = veld.value.trim(); veld.value = had ? `${had} ${tekst}` : tekst; veld.dispatchEvent(new Event("input"));
      if ((direct() || praatDoor()) && !had) vraag(tekst); else veld.focus();
    } catch (e) { if (nu !== dit) return; nu = null; teken(); melding(e.message); }
  }
  async function inCloud(dit, geluid) {
    const stop = new AbortController(); dit.stop = () => stop.abort();
    const r = await fetch("/api/assistent/spraak", { method: "POST", signal: stop.signal, headers: { "Content-Type": "application/octet-stream" }, body: geluid }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? "De assistent is nu niet bereikbaar."); return j.tekst;
  }
  const opTelefoon = (dit, geluid) => new Promise((klaar, mis) => {
    const nr = ++nummer, luister = ({ detail: d }) => { if (d?.type !== "spraak" || d.nr !== nr) return; window.removeEventListener("eigenphone", luister); if (d.fout) mis(new Error(d.fout)); else klaar(d.tekst); };
    dit.stop = () => window.removeEventListener("eigenphone", luister);
    window.addEventListener("eigenphone", luister); app.aiVersta(nr, naarBase64(geluid), taal());
  });

  mic.onclick = () => (nu ? weg() : begin());
  balk.onclick = (e) => { const b = e.target.closest("[data-door]"); if (!b) return; zetDoor(!praatDoor()); b.setAttribute("aria-pressed", String(praatDoor())); };
  kaart.onclick = async (e) => {
    const b = e.target.closest("[data-spraak]"); if (!b) return;
    if (b.dataset.spraak === "dicht") { open = false; return teken(); }
    b.disabled = true; try { await haal(b.dataset.spraak, b.dataset.model); } catch (err) { b.disabled = false; melding(err.message); }
  };
  // De microfoon gaat nooit door als je iets anders gaat doen.
  document.addEventListener("visibilitychange", () => { if (document.hidden) { if (nu?.fase !== "verstaat") weg(); } });
  window.addEventListener("hashchange", weg);

  // ───────── Voorlezen ─────────
  let leest = null;
  /** Leest een antwoord voor, of stopt daarmee. `bij` hoort wanneer het begint en eindigt, `uit` als het helemaal voorgelezen is. */
  function lees(beurt, bij, uit) {
    const lezer = voorlezer(), af = () => { if (leest === beurt) leest = null; bij(); };
    if (leest === beurt) { lezer.stop(); return; }
    const zinnen = (beurt.antwoord.replace(/^#+ +|\*\*|^ *[*-] +/gm, "").match(/[^.!?\n]+[.!?]*/g) ?? []).map((t) => ({ t: t.trim() })).filter((z) => /[\p{L}\p{N}]/u.test(z.t)); if (!zinnen.length) return;
    if (leest) lezer.stop();
    leest = beurt; bij(); lezer.start({ zinnen, taal: taal(), titel: "Assistent", klaar: () => { af(); uit?.(); }, gestopt: af, fout: (t) => { af(); melding(t); } });
  }
  return {
    teken, weg, verstuur, verder: () => { if (plek() && !nu) begin(true); }, ophalen, lees, leest: (b) => leest === b, stil: () => { if (leest) voorlezer().stop(); }, kanLezen: () => voorlezer().kan,
    luistert: () => nu?.fase === "luistert", bezig: () => !!nu, bijKnop(f) { knop = f; },
    /** De modellen voor het instelscherm: [waar, model, gekozen] per regel. */
    modellen() {
      const t = telSpraak(), c = cloud()?.spraak, naam = (m) => { const [n, u] = SPRAAK[m.id.replace("spraak-", "")] ?? [m.versie, ""]; return { ...m, naam: n, uitleg: u }; };
      return { telefoon: (t?.modellen ?? []).map((m) => [{ ...naam(m), aanrader: m.id === t.aanrader }, m.id === t.gekozen]), cloud: (c?.modellen ?? []).map((m) => [{ ...naam(m), aanrader: m.id === c.aanrader, ...(m.id === c.model ? { stand: c.stand, deel: c.deel, fout: c.fout } : { stand: "uit" }) }, m.id === c.model]) };
    },
    kan: () => !!plek(),
  };
}
