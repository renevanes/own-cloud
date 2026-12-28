/**
 * "Probleem kopiëren" in Beheer. Naast een foutmelding komt de knop vanzelf (web/shared/probleem.js); op een ander scherm is
 * <button type="button" class="probleem-knop" data-probleem>Probleem kopiëren</button> genoeg. Wat je invult en welke sleutels je hebt gaan nooit mee.
 */
import { bijKnop, kopieer, rapport, schermFout, volgSchermen } from "/shared/probleem.js";
import { api, NATIVE } from "./basis.js";
import { config, state } from "./stand.js";

/** Hoe het met de cloud staat, als dat nu te zien is. Langer dan drie seconden wachten mag niet: dan staat de browser kopiëren niet meer toe. */
const stand = () => (state?.unlocked && state.done ? Promise.race([api("/api/status"), new Promise((ok) => setTimeout(ok, 3000))]).catch(() => null) : null);
/** Hoe ver het opstarten kwam, van de lijst waar de knop onder staat. */
const lijst = (b) => (b.previousElementSibling?.matches("ol.progress") ? [...b.previousElementSibling.children].filter((li) => !li.classList.contains("wait")).map((li) => `${li.classList.contains("fail") ? "Mislukt" : li.classList.contains("done") ? "Gelukt" : "Bezig"}: ${[...li.querySelectorAll(".lbl, .det")].map((x) => x.textContent).join(", ")}`) : []);

async function geef(p, b) {
  const stappen = lijst(b); b.disabled = true; b.textContent = "Even wachten…";
  const s = await stand(), live = s?.live, mis = Object.entries(live?.health ?? {}).filter(([, x]) => x === "fail" || x === "warn").map(([id]) => id);
  let toestel = ""; try { toestel = NATIVE?.toestel?.() ?? ""; } catch { /* oude app */ }
  const tekst = rapport({ p: p ?? (stappen.length ? { at: Date.now(), tekst: "Het opstarten lukte niet", stappen } : null), versies: [
    ["Waar", NATIVE ? "Beheer op de telefoon" : "Beheer op de computer"], ["App", toestel], ["Browser", navigator.userAgent.replace(/^Mozilla\/5\.0 /, "")],
    ["Opzetten", state && (state.done ? "klaar" : `bij de stap ${state.step ?? "begin"}`)], ["Kluis alleen voor een Dienst", config?.alleenDienst && "ja"], ["Stand van de cloud", s?.state], ["Cloud", live?.update?.current && `versie ${live.update.current}`], ["Niet in orde", mis.join(", ")],
  ], cloud: live && { gebeurd: (live.events ?? []).filter((e) => e.level !== "info").slice(0, 8).map((e) => ({ at: e.ts, tekst: e.message })) } });
  const goed = await kopieer(tekst, NATIVE);
  b.disabled = false; b.textContent = goed ? "Gekopieerd, plak het bij Claude" : "Kopiëren lukt hier niet";
}

export function startProbleem() {
  volgSchermen();
  bijKnop.doe = geef;
  document.addEventListener("click", (e) => { const b = e.target.closest?.("[data-probleem]"); if (b) geef(null, b); });
  // Een fout in een scherm van Beheer zelf komt in het rapport als "Eerder in dit venster".
  for (const [soort, uit] of [["error", (e) => e.error], ["unhandledrejection", (e) => e.reason]]) addEventListener(soort, (e) => { const x = uit(e); if (x instanceof TypeError || x instanceof ReferenceError || x instanceof RangeError) schermFout(x); });
}
