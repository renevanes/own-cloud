// Kopie op deze telefoon (Instellingen, Telefoon): de app haalt zelf een versleutelde kopie op (Kopie.java), de cloud zegt wat erin gaat
// (src/zekerheid/telefoonkopie.ts). Hier kies je welke delen meegaan en hoeveel ruimte ze mogen nemen.
import { icoon } from "/shared/iconen.js";
const app = window.EigenPhone ?? null, GB = 1e9;
/** Zoveel laat de app altijd vrij (KopieRonde.OVER). */
const OVER = GB;
/** Hetzelfde rijtje als in de app en de cloud; `basis` zit er altijd bij. */
const DELEN = [["bijlagen", "Bijlagen bij je mail", ""], ["bestanden", "Bestanden", ""], ["klein", "Foto's, klein", "Om te bekijken"], ["fotos", "Foto's en video's, op ware grootte", ""], ["mail", "Originele mails", "Alleen nodig om je mail later weer in een cloud te zetten"]];
const MATEN = [1, 2, 5, 10, 25, 50, 100, 200, 400];
const groot = (b) => (b < 1e6 ? "minder dan 1 MB" : b < GB ? `${Math.round(b / 1e6)} MB` : `${(b / GB).toLocaleString("nl-NL", { maximumFractionDigits: b < 10 * GB ? 1 : 0 })} GB`), nf = (n) => Number(n).toLocaleString("nl-NL");

/** Wat er meegaat van wat je koos, en of dat past. `kan`: zoveel ruimte is er op de telefoon voor de kopie. */
export function past(maten, delen, max, kan) {
  const samen = maten.basis + delen.reduce((n, d) => n + (maten[d] ?? 0), 0), grens = max ? Math.min(max, kan) : kan;
  return { samen, grens, alles: samen <= grens, iets: maten.basis <= grens };
}
/** Voorstel voor hoeveel ruimte: de helft van wat er vrij is, zodat er genoeg overblijft voor de rest van je telefoon. */
export const voorstel = (kan) => (MATEN.filter((m) => m * GB <= kan / 2).at(-1) ?? 0) * GB;

function createTelefoonkopie({ api, esc, metTerugknop, melding }) {
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "kopieDlg"; document.body.append(dlg);
  const stand = () => { try { const i = JSON.parse(app.info()); return i?.kopie ? { ...i.kopie, naam: (i.device ?? "Telefoon").slice(0, 60) } : null; } catch { return null; } };

  /** Kiezen wat er meegaat. Staat hij nog uit, dan met je wachtwoord erbij. */
  async function kies() {
    const k = stand(); if (!k) return;
    const kan = Math.max(0, k.vrij + k.bytes - OVER), gekozen = k.aan ? k.delen.split(",") : ["bijlagen", "bestanden", "mail"], nu = k.aan ? k.max : voorstel(kan);
    const vink = ([id, naam, sub]) => `<li><label class="check"><input type="checkbox" name="deel" value="${id}" ${id === "basis" || gekozen.includes(id) ? "checked" : ""} ${id === "basis" ? "disabled" : ""}><span class="grow"><b>${naam}</b><small><span data-maat="${id}"></span>${sub}</small></span></label></li>`;
    const maten = [...new Set([...MATEN.map((m) => m * GB).filter((m) => m <= kan), nu])].filter(Boolean).sort((a, b) => a - b);
    dlg.innerHTML = `<div class="row"><h2 class="grow">Kopie op deze telefoon</h2><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>
      <form class="form"><p><b>Wat gaat er mee?</b></p>
      <ul class="bronnen" data-geen-icoon>${vink(["basis", "Al je mail als tekst, agenda, contacten, taken en notities", "Altijd erbij"])}${DELEN.map(vink).join("")}</ul>
      <label>Hoeveel ruimte mag dat nemen?<select name="max"><option value="0">Zoveel als er past</option>${maten.map((m) => `<option value="${m}" ${m === nu ? "selected" : ""}>Hooguit ${groot(m)}</option>`).join("")}</select></label>
      <p class="note" data-past role="status">Bezig met uitrekenen hoeveel het is…</p>
      <label>Hoe vaak bijwerken?<select name="week"><option value="">Elke nacht</option><option value="ja" ${k.week ? "selected" : ""}>Eén keer per week</option></select></label>
      ${k.aan ? "" : `<label>Je eigen wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label>
        <label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label>`}
      <details class="fold"><summary>Hoe werkt dit?</summary><ul class="feature-list">
        <li>Je telefoon werkt de kopie 's nachts bij, op wifi en aan de lader. De eerste keer begint hij meteen.</li>
        <li>Past niet alles, dan gaat het nieuwste voor: eerst je bestanden en bijlagen, dan je foto's. Er blijft altijd 1 GB vrij op je telefoon.</li>
        <li>De kopie is versleuteld. Hij gaat open met je vingerafdruk, je gezicht of de pincode van je telefoon, of met je herstelsleutel.</li>
        <li>Wat anderen in je cloud hebben, zit er ook in. Op deze telefoon zie je alleen wat van jou is.</li>
        <li>Een telefoon raakt sneller stuk of kwijt dan een server. Dit is dus een extra, naast je gewone back-up.</li>
        <li>Telefoon kwijt? Sluit hem af bij Toestellen. De app gooit de kopie dan weg zodra hij verbinding heeft.</li>
      </ul></details>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">${k.aan ? "Opslaan" : "Aanzetten"}</button></div></form>`;
    const f = dlg.querySelector("form"), delen = () => [...f.querySelectorAll("[name=deel]:checked")].map((v) => v.value).filter((v) => v !== "basis"), knop = f.querySelector("button.primary"), fout = f.querySelector(".error");
    let ruimte = null;
    const reken = () => {
      // Bij de grote foto's horen de kleine: zonder die is een overzicht niet te laden.
      const l = delen(), klein = f.querySelector("[value=klein]"); klein.disabled = l.includes("fotos"); if (klein.disabled) klein.checked = true;
      if (!ruimte) return;
      const p = past(ruimte, delen(), Number(f.elements.max.value), kan), zin = f.querySelector("[data-past]");
      zin.textContent = !p.iets ? `Er is te weinig ruimte. De kleinste kopie vraagt ${groot(ruimte.basis)}, en er is ${groot(p.grens)} voor.`
        : p.alles ? `Samen ${groot(p.samen)}. Er is ${groot(kan)} vrij voor de kopie.`
        : `Samen ${groot(p.samen)}, en er past ${groot(p.grens)}. Je nieuwste bestanden gaan dan voor. ${p.grens < kan ? "Wil je alles, kies dan minder delen of meer ruimte." : "Wil je alles, kies dan minder delen."}`;
      knop.disabled = !p.iets;
    };
    f.onchange = reken; reken();
    f.onsubmit = async (e) => {
      e.preventDefault(); knop.disabled = true; fout.textContent = "";
      const keuze = { delen: delen().join(","), max: Number(f.elements.max.value), week: f.elements.week.value === "ja" };
      try {
        if (k.aan) app.kopieKies(JSON.stringify(keuze));
        else {
          const r = await api("/api/security/telefoonkopie", { method: "POST", body: { password: f.elements.password.value, code: f.elements.code.value, id: k.id, naam: k.naam, delen: keuze.delen, max: keuze.max } });
          if (!app.kopieAan(JSON.stringify({ ...r, ...keuze }))) { await api(`/api/telefoonkopie/${k.id}`, { method: "DELETE" }); throw new Error("De telefoon kon de sleutel niet bewaren. Staat er een schermvergrendeling op? Probeer het dan nog eens."); }
        }
        dlg.close(); klaar(k.aan ? "Opgeslagen." : "Aangezet. Je telefoon begint met ophalen.");
      } catch (err) { fout.textContent = err.message; knop.disabled = false; }
    };
    if (!dlg.open) { dlg.showModal(); metTerugknop(dlg); }
    try {
      ruimte = await api("/api/telefoonkopie/ruimte");
      for (const el of f.querySelectorAll("[data-maat]")) { const m = ruimte[el.dataset.maat]; el.textContent = `${groot(m)}${el.nextSibling ? " · " : ""}`; }
      reken();
    } catch (err) { f.querySelector("[data-past]").textContent = err.message; }
  }
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-dicht]")) dlg.close(); });
  /** Laat het scherm Telefoon zich opnieuw tekenen (web/schermen/telefoon.js). */
  const klaar = (tekst) => { melding(tekst); window.dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "changed", flag: "kopie" } })); };

  async function stop() {
    if (!confirm("Stoppen met de kopie?\n\nWat ervan op deze telefoon staat, gaat weg. In je cloud verandert niets.")) return;
    const k = stand(); app.kopieUit();
    await api(`/api/telefoonkopie/${k.id}`, { method: "DELETE" }).catch(() => {}); // de telefoon meldt zich niet meer; dan ziet je cloud het ook zo
    klaar("De kopie is weg van deze telefoon.");
  }
  if (typeof app?.kopieKies === "function") document.addEventListener("click", (e) => {
    const b = e.target.closest?.("#phoneApp [data-kopie]"); if (!b) return;
    if (b.dataset.kopie === "kies") void kies();
    else if (b.dataset.kopie === "open") app.kopieOpen();
    else if (b.dataset.kopie === "stop") void stop();
    else { b.disabled = true; b.textContent = "Bezig…"; app.kopieNu(); }
  });

  /** Hoe het ermee gaat, in één zin. */
  function nu(k, when) {
    const maat = `${groot(k.bytes)}${k.max ? ` van hooguit ${groot(k.max)}` : ""}`, warn = (s) => `<p class="phone-state warn">${s}</p>`;
    if (!k.aan) return warn("Je cloud werkt deze kopie niet meer bij.");
    if (k.bezig && k.totaal) return `<p class="phone-state">Bezig met bijwerken: ${nf(k.bestanden)} van ${nf(k.totaal)} bestanden.</p>`;
    if (k.reden === "vol") return warn("Er is te weinig ruimte, zelfs voor de kleinste kopie. Maak ruimte vrij op je telefoon, of geef de kopie meer ruimte.");
    if (k.reden === "inlog") return warn("Log hier opnieuw in, dan gaat het bijwerken verder.");
    return `<p class="phone-state">${k.heel ? `Bijgewerkt tot ${when(k.heel)} · ${maat}` : k.reden ? "Je cloud was even niet bereikbaar. De app probeert het later weer." : "De eerste keer ophalen begint zodra je telefoon op wifi zit."}</p>
      ${k.heel && k.rest ? `<p class="phone-state">${k.rest === 1 ? `Niet alles past: 1 ouder bestand staat er niet in (${groot(k.restBytes)}).` : `Niet alles past: ${nf(k.rest)} oudere bestanden staan er niet in (${groot(k.restBytes)}).`}</p>` : ""}`;
  }
  return {
    /** `k` komt van de app; een oudere app kent het niet. */
    blok: (k, when) => !k || typeof app?.kopieKies !== "function" ? "" : `<div class="phone-block">
      <h3>Kopie op deze telefoon</h3>
      ${k.aan || k.er ? nu(k, when) : `<p>Een versleutelde kopie van je cloud, op je telefoon zelf. Is je cloud er even niet, dan kun je hier toch bij je mail, agenda, contacten en bestanden.</p>`}
      ${k.slot ? "" : `<p class="phone-state warn">Zet eerst een schermvergrendeling op je telefoon. Zonder die vergrendeling kan iedereen die hem vindt bij de kopie.</p>`}
      <div class="row-actions">${k.er ? `<button class="ghost" data-kopie="open">Kopie openen</button>` : ""}${k.aan ? `<button class="ghost" data-kopie="nu" ${k.bezig ? "disabled" : ""}>Nu bijwerken</button><button class="ghost" data-kopie="kies">Aanpassen</button>` : `<button class="ghost" data-kopie="kies" ${k.slot ? "" : "disabled"}>${k.er ? "Weer aanzetten" : "Kopie aanzetten"}</button>`}</div>
      ${k.aan || k.er ? `<p><button class="link danger" data-kopie="stop">Stoppen en weghalen</button></p>` : ""}
    </div>`,
    aan: (k) => !!k?.aan,
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createTelefoonkopie };
