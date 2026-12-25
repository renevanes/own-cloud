import { icoon } from "/shared/iconen.js";
import { keus, leeg } from "/shared/deelscherm.js";

// 21 december 2026 is een maandag.
const dagen7 = (weekday) => Array.from({ length: 7 }, (_, i) => new Date(2026, 11, 21 + i).toLocaleDateString(document.documentElement.lang || "nl", { weekday })), DAGEN = dagen7("long"), KORT = dagen7("short");

/** De radiowekker. Hij staat op de telefoon zelf (RadioWekker.java) en gaat ook zonder dat de app open is; in een browser kan dat niet. */
export function maakWekker(kit, ds, zenders) {
  const { esc, melding } = kit, app = typeof window.EigenPhone?.wekkers === "function" ? window.EigenPhone : null;
  const vraag = (doe = "") => JSON.parse(app.wekkers(doe)) ?? { lijst: [] }; let st = { lijst: [] };
  const tijd = (w) => `${String(w.uur).padStart(2, "0")}:${String(w.minuut).padStart(2, "0")}`;
  const wanneer = (d, namen = DAGEN) => ({ 0: "Eén keer", 31: "Op werkdagen", 96: "In het weekend", 127: "Elke dag" })[d] ?? namen.filter((_, i) => d >> i & 1).join(", ");
  const zet = (lijst) => { st = vraag(JSON.stringify({ lijst })); };
  /** Hoe lang nog tot hij gaat: zo zie je meteen of hij goed staat. */
  function straks(op) {
    const min = Math.max(1, Math.round((op - Date.now()) / 60_000)), u = Math.floor(min / 60), m = min % 60;
    if (min >= 48 * 60) return `Gaat over ${Math.floor(u / 24)} dagen`;
    return !u ? `Gaat over ${m} min` : m ? `Gaat over ${u} uur en ${m} min` : `Gaat over ${u} uur`;
  }

  function html() {
    if (!app) return leeg("wekker", "De radiowekker zet je in de app op je telefoon. Hij gaat dan ook als de app dicht is.");
    st = vraag();
    const waarschuw = !st.lijst.length ? "" : !st.meldingen ? "Meldingen staan uit voor Eigen Cloud. Zet ze aan in de instellingen van je telefoon, dan kun je de wekker stoppen vanaf het vergrendelscherm." : !st.precies ? "Eigen Cloud mag nog geen wekkers zetten. Sta dat toe in de instellingen van je telefoon, anders kan hij te laat gaan." : "";
    return `${st.gaat ? `<div class="row-actions"><button type="button" class="primary" data-wekker="stop">${icoon("wekker")}Wekker stoppen</button></div>` : ""}
      ${st.lijst.length ? `<ul class="file-list">${st.lijst.map((w, i) => `<li><button type="button" class="file-row" data-wekker="open" data-nr="${i}"><span class="wekker-tijd${w.aan ? "" : " uit"}">${tijd(w)}</span><span class="grow"><b>${wanneer(w.dagen, KORT)}</b><small>${esc(w.zender.naam)}</small></span></button><button type="button" class="${w.aan ? "" : "ghost "}wekker-aan" data-wekker="wissel" data-nr="${i}" data-geen-icoon role="switch" aria-checked="${w.aan}" aria-label="Wekker van ${tijd(w)}">${w.aan ? "Aan" : "Uit"}</button></li>`).join("")}</ul>
      <p class="muted">${st.volgende ? straks(st.volgende) : "Er staat geen wekker aan"}. ${waarschuw}</p>` : leeg("wekker", "Word wakker met je zender. Hij begint zacht en wordt in een minuut gewoon hard.")}
      ${st.lijst.length < 10 ? `<div class="row-actions"><button type="button" class="${st.lijst.length ? "ghost" : "primary"}" data-wekker="nieuw">${icoon("plus")}Wekker zetten</button></div>` : ""}`;
  }

  function venster(i) {
    const w = st.lijst[i] ?? { aan: true, uur: 7, minuut: 0, dagen: 31, zender: null }, lijst = zenders().slice(0, 40);
    if (w.zender && !lijst.some((z) => z.url === w.zender.url)) lijst.unshift(w.zender);
    if (!lijst.length) { melding("Kies eerst een zender bij Alle zenders, en tik op de ster."); return; }
    const form = ds.venster(`<h3>Radiowekker</h3><label>Tijd<input type="time" name="tijd" required value="${tijd(w)}"></label>
      <fieldset class="wekker-dagen" data-geen-icoon><legend>Dagen</legend>${KORT.map((k, d) => `<button type="button" data-dag="${d}" aria-pressed="${!!(w.dagen >> d & 1)}" aria-label="${DAGEN[d]}">${k}</button>`).join("")}</fieldset><p class="muted" data-uitleg></p>
      ${keus("zender", "Zender", lijst.map((z, n) => [n, esc(z.naam)]), Math.max(0, lijst.findIndex((z) => z.url === w.zender?.url)))}
      <p class="muted">Hij gaat op het wekkervolume van je telefoon. Doet de zender het niet, dan hoor je de wekkertoon.</p>
      ${st.lijst[i] ? `<div class="row-actions"><button type="button" class="ghost" data-proef>${icoon("speel")}Nu proberen</button><button type="button" class="ghost danger" data-weg>${icoon("prullenbak")}Weghalen</button></div>` : ""}`,
      (f) => {
        const [uur, minuut] = f.tijd.value.split(":").map(Number), z = lijst[Number(f.zender.value)], nieuw = { id: w.id ?? `w${Date.now()}`, aan: true, uur, minuut, dagen, zender: { naam: z.naam, url: z.url } };
        zet(st.lijst[i] ? st.lijst.map((x, n) => (n === i ? nieuw : x)) : [...st.lijst, nieuw]);
      }, { daarna: () => { ds.opnieuw?.(); if (st.volgende) melding(`${straks(st.volgende)}.`, null, 4000); } });
    let dagen = w.dagen; const uitleg = () => { form.querySelector("[data-uitleg]").textContent = dagen ? wanneer(dagen) : "Eén keer, de eerstvolgende keer dat het zo laat is"; }; uitleg();
    form.querySelector(".wekker-dagen").onclick = (e) => { const k = e.target.closest("[data-dag]"); if (!k) return; dagen ^= 1 << Number(k.dataset.dag); k.setAttribute("aria-pressed", String(!!(dagen >> Number(k.dataset.dag) & 1))); uitleg(); };
    form.querySelector("[data-weg]")?.addEventListener("click", () => { const oud = st.lijst; zet(oud.filter((_, n) => n !== i)); ds.dlg.close(); ds.opnieuw?.(); melding("De wekker is weg.", () => { zet(oud); ds.opnieuw?.(); }, 4000); });
    form.querySelector("[data-proef]")?.addEventListener("click", () => { vraag(["proef", w.id].join(":")); ds.dlg.close(); setTimeout(() => ds.opnieuw?.(), 800); melding("Zo klinkt hij. Stoppen kan hier of in de melding.", null, 4000); });
  }

  return {
    html,
    /** Waar als deze knop van de wekker was. */
    async tik(k) {
      const { wekker, nr } = k.dataset; if (!wekker) return false;
      if (wekker === "stop") vraag("stop");
      else if (wekker === "wissel") zet(st.lijst.map((w, n) => (n === Number(nr) ? { ...w, aan: !w.aan } : w)));
      else venster(wekker === "nieuw" ? -1 : Number(nr));
      return true;
    },
  };
}
