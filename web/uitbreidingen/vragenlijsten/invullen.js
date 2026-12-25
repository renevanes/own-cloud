import { icoon } from "/shared/iconen.js";
import { staven } from "./uitslag.js";

const PER = 4; // zoveel vragen per blad, zodat je weinig hoeft te schuiven
/** Zelf antwoorden op wat een ander (of jijzelf) vroeg. */
export function maakInvullen({ api, esc, vak, HIER, dag, opnieuw }) {
  function veld(q, i, nu) {
    const kop = `${esc(q.tekst)}${q.verplicht ? "" : ` <small class="muted">mag leeg blijven</small>`}`, moet = q.verplicht ? "required" : "", heel = (n) => (Array.isArray(nu) ? nu.includes(n) : nu === n) ? "checked" : "";
    if (q.soort === "keuze" || q.soort === "meer") return `<fieldset class="vl-veld"><legend>${kop}${q.soort === "meer" ? ` <small class="muted">meer dan één mag</small>` : ""}</legend>${q.opties.map((o, n) => `<label class="check"><input type="${q.soort === "meer" ? "checkbox" : "radio"}" name="q${i}" value="${n}" ${heel(n)} ${q.soort === "keuze" ? moet : ""}><span>${esc(o)}</span></label>`).join("")}</fieldset>`;
    if (q.soort === "cijfer") return `<fieldset class="vl-veld"><legend>${kop}</legend><div class="vl-cijfers">${Array.from({ length: q.tot }, (_, n) => `<label><input type="radio" name="q${i}" value="${n + 1}" ${heel(n + 1)} ${moet}><span>${n + 1}</span></label>`).join("")}</div></fieldset>`;
    if (q.soort === "lang") return `<label class="vl-veld"><span>${kop}</span><textarea name="q${i}" rows="3" maxlength="4000" ${moet}>${esc(nu ?? "")}</textarea></label>`;
    return `<label class="vl-veld"><span>${kop}</span><input name="q${i}" ${q.soort === "datum" ? 'type="date"' : q.soort === "getal" ? 'inputmode="decimal" maxlength="20"' : 'maxlength="300"'} value="${esc(typeof nu === "number" ? String(nu).replace(".", ",") : nu ?? "")}" ${moet}></label>`;
  }
  function lees(form, q, i) {
    const aan = [...form.querySelectorAll(`[name="q${i}"]:checked`)].map((x) => Number(x.value));
    if (q.soort === "meer") return aan;
    if (q.soort === "keuze" || q.soort === "cijfer") return aan[0] ?? null;
    const s = form.elements[`q${i}`].value.trim(); if (!s) return null;
    if (q.soort !== "getal") return s;
    const n = Number(s.replace(",", ".")); if (Number.isNaN(n)) throw new Error(`Vul bij vraag ${i + 1} een getal in`);
    return n;
  }

  async function teken(id, nog) {
    const l = await api(`/api/vragenlijsten/${encodeURIComponent(id)}/invullen`); if (!nog()) return;
    const kop = `<p class="vl-terug"><a href="${HIER}/mij">${icoon("links", "klein")}Aan mij gevraagd</a></p><h2 class="vl-titel">${esc(l.titel)}</h2><p class="muted">Van ${esc(l.van)}${l.open && l.tot ? ` · tot ${dag(l.tot)}` : ""}</p>`;
    if (l.klaar || !l.open) {
      const u = l.uitslag?.filter((x) => x.opties || x.gemiddelde !== undefined);
      vak.innerHTML = `${kop}<p>${l.klaar ? `<b>${icoon("vink", "klein")} Je antwoord is binnen.</b>` : "Deze vragenlijst is gesloten."}</p>
        ${l.klaar && l.samen && !l.uitslag ? `<p class="muted">Dit is anoniem. Vanaf ${l.vanaf} antwoorden staat hier de uitslag.</p>` : ""}
        ${u?.length ? `<h3>Uitslag tot nu toe</h3>${u.map((x) => `<p class="vl-vraag">${esc(x.tekst)}${x.gemiddelde !== undefined ? ` <small class="muted">gemiddeld ${x.gemiddelde.toLocaleString("nl-NL")}</small>` : ""}</p>${x.opties ? staven(x, esc) : ""}`).join("")}` : ""}
        ${l.klaar && l.open && !l.anoniem ? `<button type="button" class="ghost" data-wijzig>${icoon("schrijf")}Antwoord wijzigen</button>` : ""}`;
      vak.querySelector("[data-wijzig]")?.addEventListener("click", () => formulier(l, kop));
      return;
    }
    formulier(l, kop);
  }
  function formulier(l, kop) {
    const antwoorden = l.mijn ?? l.vragen.map(() => null), bladen = Math.ceil(l.vragen.length / PER); let blad = 0;
    const toon = () => {
      const eerste = blad * PER, hier = l.vragen.slice(eerste, eerste + PER), laatste = blad === bladen - 1;
      vak.innerHTML = `${kop}${l.uitleg && !blad ? `<p class="vl-uitleg">${esc(l.uitleg)}</p>` : ""}<form class="form">${hier.map((q, n) => veld(q, eerste + n, antwoorden[eerste + n])).join("")}<p class="error" role="alert"></p>
        <div class="vl-blader">${blad ? `<button type="button" class="ghost" data-vorige>Vorige</button>` : "<span></span>"}${bladen > 1 ? `<span class="muted">${`Blad ${blad + 1} van ${bladen}`}</span>` : ""}<button class="primary">${laatste ? "Versturen" : "Volgende"}</button></div></form>
        ${laatste ? `<p class="muted">${l.anoniem ? "Dit is anoniem: we onthouden alleen dat je antwoordde, niet wat. Wijzigen kan daarna niet meer." : `${esc(l.van)} ziet je naam bij je antwoorden.`}</p>` : ""}`;
      const form = vak.querySelector("form"), neem = () => hier.forEach((q, n) => { antwoorden[eerste + n] = lees(form, q, eerste + n); });
      vak.querySelector("[data-vorige]")?.addEventListener("click", () => { try { neem(); } catch { /* straks opnieuw invullen */ } blad--; toon(); });
      form.onsubmit = async (e) => {
        e.preventDefault(); const knop = form.querySelector("button.primary"), fout = form.querySelector(".error"); if (knop.disabled) return; knop.disabled = true; fout.textContent = "";
        try {
          neem(); const mist = hier.findIndex((q, n) => q.soort === "meer" && q.verplicht && !antwoorden[eerste + n].length);
          if (mist >= 0) throw new Error(`Vraag ${eerste + mist + 1} is nog niet ingevuld`);
          if (!laatste) { blad++; toon(); vak.scrollIntoView({ block: "start" }); return; }
          await api(`/api/vragenlijsten/${l.id}/antwoord`, { method: "POST", body: { antwoorden, versie: l.versie } }); await opnieuw();
        } catch (err) { fout.textContent = err.message; } finally { knop.disabled = false; }
      };
    };
    toon();
  }
  return { teken };
}
