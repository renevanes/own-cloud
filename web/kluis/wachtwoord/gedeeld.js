/** Wat de Wachtwoordkluis en de Authenticator samen gebruiken: je keuzes, kopiëren, en codes die meelopen met de klok. */
import { vast } from "../gezond/maand.js";
import { isNotitie, KEUZE, SOORT, STANDAARD } from "./login.js";
import { codeVan, leesbaar } from "./totp.js";

export const logins = (k) => k.items().filter((i) => i.soort === SOORT);

/** `id` = het adres van het scherm (#wachtwoorden of #authenticator). */
export function schil(k, id) {
  const { main, $, esc, knop, icoon } = k, opslag = vast(k, KEUZE, "Keuzes van je wachtwoorden", STANDAARD);
  const keus = () => opslag.lees(), naar = (h = "") => k.naar(`${id}${h ? `/${h}` : ""}`);
  const kop = (titel, rechts = "") => `<div class="kop">${knop("terug", "links", "Terug")}<h1>${esc(titel)}</h1>${rechts}</div>`;
  const chips = (l, aan, label, erbij = "") => `<div class="chips" role="tablist" data-geen-icoon aria-label="${label}">${l.map(([c, n]) => `<button type="button" role="tab" data-chip="${esc(c)}" aria-selected="${c === aan}">${esc(n)}</button>`).join("")}${erbij}</div>`;
  const klikChips = (doe) => main.querySelectorAll("[data-chip]").forEach((b) => (b.onclick = () => doe(b.dataset.chip)));
  const bladeren = (blad, bladen) => (bladen > 1 ? `<div class="bladen"><button type="button" id="vorige" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${bladen}</span><button type="button" id="volgende" ${blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : "");
  /** De eerste letter in een kleur die bij de naam hoort: zo vind je een login ook zonder te lezen. */
  const letter = (i) => (isNotitie(i) ? `<span class="tegel" aria-hidden="true">${icoon("notitie")}</span>` : `<span class="tegel ww-letter" style="--tint:${[...(i.naam ?? "")].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 360, 7)}" aria-hidden="true">${esc([...(i.naam || "?")][0].toUpperCase())}</span>`);
  const opties = (l, nu) => l.map(([w, n]) => `<option value="${esc(w)}" ${String(w) === String(nu) ? "selected" : ""}>${esc(n)}</option>`).join("");

  let zegWeg = 0;
  /** Kort onderin beeld, zonder dat er iets verschuift. Blijft staan als het scherm intussen opnieuw getekend wordt. */
  function zeg(t, lang = 3000) { clearTimeout(zegWeg); document.querySelector(".ww-zeg")?.remove(); if (!t) return; const p = document.createElement("p"); p.className = "ww-zeg"; p.setAttribute("role", "status"); p.textContent = t; document.body.append(p); zegWeg = setTimeout(() => p.remove(), lang); }
  /** `wat` begint met een hoofdletter: "Wachtwoord". */
  async function kopieer(tekst, wat) { const na = Number(keus().klembord); try { await k.kopieer(tekst, na); zeg(na ? `${wat} gekopieerd. Na ${na} seconden is het klembord weer leeg.` : `${wat} gekopieerd`); } catch { zeg("Kopiëren lukte niet"); } }
  async function kopieerCode(i) { const c = await codeVan(i.totp).catch(() => null); if (c) await kopieer(c.code, "Code"); else zeg("Deze inlogcode klopt niet"); }

  // ───────── Codes die meelopen ─────────
  let klok = 0, beurt = 0; const stop = () => { clearTimeout(klok); beurt++; };
  /** Een plek voor een code. `loop` vult hem en houdt hem bij. */
  const code = (i, groot = false) => `<span class="ww-code${groot ? " groot" : ""}" data-code="${i.id}"><b>${"•".repeat(6)}</b><i class="ww-klok" aria-hidden="true"></i></span>`;
  /** Elke seconde bijwerken wat er in beeld staat. `open(id)` = mag de code te zien zijn. */
  async function loop(open = () => true) {
    stop(); const mijn = beurt, volgende = keus().codeVolgende, ronde = async () => {
      for (const el of main.querySelectorAll("[data-code]")) {
        const i = k.item(el.dataset.code), c = i?.totp ? await codeVan(i.totp).catch(() => null) : null; if (mijn !== beurt) return;
        const b = el.querySelector("b"), t = !c ? "Klopt niet" : open(el.dataset.code) ? leesbaar(c.code) : "••• •••"; if (b.textContent !== t) b.textContent = t;
        if (!c) continue; el.classList.toggle("bijna", c.over <= 5); el.style.setProperty("--over", `${Math.round((c.over / c.periode) * 100)}%`);
        const vak = main.querySelector(`[data-straks="${el.dataset.code}"]`); if (!vak) continue;
        const toon = open(el.dataset.code) && (volgende === "altijd" || (volgende === "eind" && c.over <= 10)), s = toon ? leesbaar((await codeVan(i.totp, Date.now(), 1)).code) : ""; if (mijn !== beurt) return;
        vak.hidden = !toon; if (toon && vak.textContent !== s) vak.textContent = s;
      }
      if (mijn === beurt) klok = setTimeout(ronde, 1000 - (Date.now() % 1000));
    };
    await ronde();
  }
  return { keus, opslag, naar, kop, chips, klikChips, bladeren, letter, opties, zeg, kopieer, kopieerCode, code, loop, stop };
}
/** De namen die je gebruikt om in te loggen, de meest gebruikte eerst. */
export function namenVan(items) {
  const m = new Map(); for (const i of items) if (i.gebruiker) m.set(i.gebruiker, (m.get(i.gebruiker) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
}
