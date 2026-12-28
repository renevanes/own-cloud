/**
 * Foutlogboek: wanneer de app op je telefoon vastliep, en waar. De app stuurt het zelf (Foutlogboek.java); dezelfde fout
 * staat er één keer, met hoe vaak hij voorkwam. Korte schermen: steeds een paar regels, de technische tekst zit dichtgeklapt.
 */
import { gebeurd, inWoorden, schermFout } from "/shared/probleem.js";
import { datumTijd } from "/shared/weergave.js";
import { melding } from "./melding.js";

const SOORT = { CRASH: "App liep vast", HANGT: "App reageerde niet", DRAAD: "Fout op de achtergrond", SCHERM: "Fout in een scherm" };
const PER_PAGINA = 5, GEEN_NET = /failed to fetch|networkerror|load failed/i;

/** De app is op je toestel één groot bestand. Je cloud weet bij welk los bestand en welke regel een plek hoort (src/webbundel.ts); antwoordt hij niet, dan blijft het zoals het was. */
async function echtePlek(stapel) {
  const waar = [...new Set([...stapel.matchAll(/\/app\.js:(\d+:\d+)/g)].map((m) => m[1]))].slice(0, 15), app = document.querySelector("meta[name=app]")?.content; if (!waar.length || !app) return stapel;
  try {
    const r = await fetch(`/api/probleem/plek?app=${app}&waar=${waar.join(",")}`, { signal: AbortSignal.timeout(3000) }), { plekken } = r.ok ? await r.json() : { plekken: [] };
    return stapel.replace(/\/app\.js:(\d+:\d+)/g, (heel, plek) => plekken[waar.indexOf(plek)] ?? heel);
  } catch { return stapel; }
}

/** Fouten in de code van een scherm naar het foutlogboek van de app. Geen verbinding of een geweigerd wachtwoord is geen fout in de code. */
export function vangSchermfouten() {
  // Net uitgelogd terwijl er nog iets werd opgehaald: het inlogscherm staat er al, er valt niets te melden.
  window.addEventListener("unhandledrejection", (ev) => {
    const e = ev.reason; if (e?.status === 401) return ev.preventDefault();
    // Je tikte net ergens op en je cloud kon het niet doen: zeg dat, anders lijkt het of de tik niet telde. Wat vanzelf op de achtergrond misgaat komt later weer.
    if (!navigator.userActivation?.isActive) return;
    if (e?.status) melding(e.message); else if (e instanceof TypeError && GEEN_NET.test(e.message)) melding(inWoorden(gebeurd[0], "Geen verbinding met je cloud. Probeer het zo nog eens."));
  });
  const phone = window.EigenPhone, gehad = new Set();
  const meld = async (e) => {
    if (!(e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError)) return;
    if (GEEN_NET.test(e.message) || /dynamically imported/i.test(e.message)) return;
    const p = schermFout(e);
    // Je tikte ergens op en er gebeurde niets: zeg dat het misging, met de knop om het door te geven.
    if (navigator.userActivation?.isActive) melding(inWoorden(p, "Er ging iets mis in dit scherm. Probeer het nog eens."));
    if (p) p.code = await echtePlek(p.code);
    if (typeof phone?.fout !== "function") return;
    const scherm = (location.hash.match(/^#[a-z]+(?:\/[a-z]+)?/) ?? [""])[0];
    // V8 zet naam en bericht al boven de stapel; "at" ingesprongen, zoals in Java.
    const stapel = String(e.stack ?? "").split("\n").filter((r) => /^\s*at /.test(r)).slice(0, 15).map((r) => `\t${r.trim()}`).join("\n");
    const tekst = `${e.name}: ${e.message}${scherm ? `\nScherm: ${scherm}` : ""}\n${stapel}`;
    if (gehad.has(tekst)) return;
    gehad.add(tekst);
    phone.fout(await echtePlek(tekst));
  };
  window.addEventListener("error", (ev) => meld(ev.error));
  window.addEventListener("unhandledrejection", (ev) => meld(ev.reason));
}

export function createFouten({ api, esc, section }, delen) {
  const root = section("fouten", "Foutlogboek");
  let data = null, tonen = PER_PAGINA;

  const info = () => { try { return JSON.parse(window.EigenPhone?.info?.() ?? "null")?.fouten ?? null; } catch { return null; } };
  /** Zoals probleem.js het wil: de eerste regel zegt wat er was, de rest is de plek in de code. */
  const probleem = (f) => ({ at: f.laatst, keer: f.aantal, tekst: `${SOORT[f.soort] ?? f.soort}: ${f.titel}`, code: f.tekst, toestel: `versie ${f.versie}, ${f.toestel}, Android ${f.android}` });

  function teken(melding = "") {
    const app = info(), fouten = data?.fouten ?? [];
    root.innerHTML = `<h2>Foutlogboek</h2>
      <p class="muted">Loopt de app vast, dan zie je hier wanneer en waarom. Alleen jij ziet dit. Adressen, nummers en bestandsnamen haalt de app eruit.</p>
      ${app ? `<label class="switch"><input type="checkbox" id="foutenAan" ${app.on ? "checked" : ""}><span><b>Fouten naar je cloud sturen</b></span></label>
        ${app.on && app.wacht ? `<p class="phone-state">${app.wacht === 1 ? "Eén melding wacht" : `${app.wacht} meldingen wachten`} nog op versturen.</p>` : ""}` : ""}
      ${fouten.length ? `<div id="foutenLijst">${fouten.slice(0, tonen).map((f) => `<details class="fold" data-id="${esc(f.id)}">
        <summary><span class="fout-kop"><b>${esc(SOORT[f.soort] ?? f.soort)}${f.nieuw ? ' <span class="fout-nieuw">nieuw</span>' : ""}</b><small>${esc(datumTijd(f.laatst))}${f.aantal > 1 ? ` · ${f.aantal} keer` : ""} · versie ${esc(f.versie)}</small></span></summary>
        <p class="fout-titel">${esc(f.titel)}</p><p class="muted"><small>${esc(f.toestel)}${f.android ? ` · Android ${esc(f.android)}` : ""}</small></p>
        <pre class="fout-tekst" tabindex="0">${esc(f.tekst)}</pre>
        <div class="row-actions"><button type="button" class="ghost" data-kopie>Kopiëren</button><button type="button" class="ghost" data-weg>Weghalen</button></div></details>`).join("")}</div>
        <div class="row-actions">${fouten.length > tonen ? `<button type="button" class="ghost" id="foutenMeer">Oudere fouten</button>` : ""}<button type="button" class="ghost" id="foutenLeeg">Alles weghalen</button></div>`
        : `<p>${data ? "Er ging nog niets mis." : "Bezig met laden…"}</p>`}
      <p class="form-msg" role="status">${esc(melding)}</p>`;
  }

  const doe = async (werk) => { try { data = await werk(); teken(); } catch (err) { teken(err.message); } };
  root.addEventListener("change", (e) => { if (e.target.id === "foutenAan") window.EigenPhone.set("fouten", e.target.checked); });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const f = data?.fouten.find((x) => x.id === b.closest("[data-id]")?.dataset.id);
    if (b.id === "foutenMeer") { tonen += PER_PAGINA; teken(); }
    else if (b.id === "foutenLeeg") { if (confirm("Alle fouten weghalen uit je foutlogboek?")) await doe(() => api("/api/fouten", { method: "DELETE" })); }
    else if (f && "weg" in b.dataset) await doe(() => api(`/api/fouten/${f.id}`, { method: "DELETE" }));
    else if (f && "kopie" in b.dataset) await delen.probleem.kopieer(probleem(f), b);
  });

  return {
    /** Hoeveel nieuwe fouten er zijn (voor de regel bij Instellingen). */
    count: async () => (await api("/api/fouten")).nieuw,
    show: async (name) => {
      if (name !== "fouten") return;
      tonen = PER_PAGINA; teken();
      await doe(() => api("/api/fouten"));
      if (data?.nieuw) await api("/api/fouten/gezien", { method: "POST" }).catch(() => {});
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createFouten, instellingen: (d, naam) => d.show(naam) };
