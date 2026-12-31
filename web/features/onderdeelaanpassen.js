import { icoon } from "/shared/iconen.js";
import { bijHerstart } from "/shared/serverindeling.js";
import { melding } from "./melding.js";
import { eur } from "./profielschuiven.js";

/**
 * De knoppen op de pagina van een onderdeel (onderdelen.js): een eigen naam, opnieuw starten, groter maken en weghalen. Elk venster zegt eerst wat er
 * gebeurt en wat het kost. Wat er mag, beslist de server (src/cluster/onderdelen/aanpassen.ts).
 */
const nf = (n) => Number(n).toLocaleString("nl-NL"), KNOP = { naam: ["Andere naam", "schrijf"], herstart: ["Opnieuw starten", "ververs"], groter: ["Groter maken", "vergroot"], weg: ["Weghalen", "prullenbak"] };

export function maakAanpassen({ api, esc, klaar }) {
  const pad = (o) => `/api/cluster/onderdelen/${encodeURIComponent(o.id)}`;
  /** De knoppen die bij dit onderdeel horen. Weghalen staat apart, bij de zin die zegt dat niets het gebruikt. */
  const knop = (wat) => `<button type="button" class="ghost" data-doe="${wat}">${icoon(KNOP[wat][1])}${KNOP[wat][0]}</button>`;
  const knoppen = (o) => ["naam", "herstart", "groter"].filter((k) => o.kan?.[k]).map(knop).join("");
  const wegknop = (o) => (o.kan?.weg ? knop("weg") : "");

  function venster(html, doe) {
    document.querySelector("#onderdeelDlg")?.remove();
    const d = document.createElement("dialog"); d.id = "onderdeelDlg"; d.className = "dlg files-dlg clouds-dlg"; d.innerHTML = html; document.body.append(d);
    d.addEventListener("close", () => d.remove());
    d.querySelectorAll("[data-dicht]").forEach((b) => { b.onclick = () => d.close(); });
    const form = d.querySelector("form");
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      const b = form.querySelector("[type=submit]"), err = form.querySelector(".error"); b.disabled = true; err.textContent = "";
      try { const zin = await doe(form.elements); d.close(); melding(zin); await klaar(); } catch (x) { err.textContent = x.message; b.disabled = false; }
    };
    d.showModal(); return d;
  }
  const onder = (tekst, gevaar = false) => `<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button type="submit" class="primary${gevaar ? " danger" : ""}">${tekst}</button></div>`;
  /** Kan het nu niet, dan zegt het venster waarom. */
  const nuNiet = (kop, waarom) => venster(`<h3>${kop}</h3><p>${esc(waarom)}</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`);

  const DOE = {
    naam: (o) => venster(`<form class="form"><h3>Andere naam</h3><label>Naam<input name="naam" maxlength="40" autocomplete="off" value="${esc(o.kan.naam.eigen ?? "")}" placeholder="${esc(o.naam)}"></label>
      <p class="muted">${o.soort === "server" ? "Deze naam zie je overal in de app, ook in meldingen." : "Deze naam zie je alleen in je cloud."} Bij de aanbieder verandert er niets. Laat je het veld leeg, dan heet het weer zoals eerst.</p>${onder("Opslaan")}</form>`,
    async (f) => { const r = await api(`${pad(o)}/naam`, { method: "PUT", body: { naam: f.naam.value } }); return `Dit heet nu ${r.naam}.`; }),

    herstart: (o) => {
      const h = o.kan.herstart; if (h.niet) return nuNiet("Nu niet opnieuw starten", h.niet);
      return venster(`<form class="form"><h3>${esc(o.naam)} opnieuw starten?</h3><p>${bijHerstart(o.rol, h.data, h.beslist)}</p><p>Het duurt meestal een paar minuten. Er wordt niets gewist en het kost niets extra.</p>${onder("Opnieuw starten")}</form>`,
        async () => { await api(`${pad(o)}/herstart`, { method: "POST", body: {} }); return "De server start zo opnieuw. Je ziet hier wanneer het klaar is."; });
    },

    groter: async (o) => {
      const d = venster(`<h3>Groter maken</h3><p class="muted">Bezig met ophalen van de prijzen…</p>`);
      let g; try { g = await api(`${pad(o)}/groter`); } catch (e) { if (d.open) { d.close(); nuNiet("Nu niet groter maken", e.message); } return; }
      if (!d.open) return; d.close();
      if (!g.keuzes.length) return nuNiet("Groter maken", "Op deze plek is er geen grotere server. Bij Profiel kun je een andere plek kiezen.");
      if (g.hand && !g.domein) return nuNiet("Groter maken", "Je cloud heeft nog geen eigen domein. Gaat deze server weg, dan is je cloud niet te vinden. Stel eerst een domein in.");
      const maat = (k) => [`${nf(k.cpus)} vCPU`, `${nf(k.ram)} GB geheugen`, k.schijf ? `${nf(Math.round(k.schijf))} GB schijf` : ""].filter(Boolean).join(", ");
      const verschil = (k) => (g.nu.bedrag === null ? "" : k.bedrag === g.nu.bedrag ? ", evenveel als nu" : k.bedrag > g.nu.bedrag ? `, ${eur(k.bedrag - g.nu.bedrag)} meer dan nu` : `, ${eur(g.nu.bedrag - k.bedrag)} minder dan nu`);
      // Boven je grens mag het ook, want je kiest het zelf. Je ziet het wel vooraf.
      const l = g.grens, samen = (k) => { const t = l ? l.rest + k.bedrag * (l.keer ?? 1) : 0; return l && t > l.max ? `<small class="ond-over">Je hele cloud kost dan ongeveer ${eur(t)} per maand. Dat is meer dan je grens.</small>` : ""; };
      const grens = !l ? "" : `<p class="muted">Je grens is ${eur(l.max)} per maand voor je hele cloud.${g.nu.bedrag === null ? "" : ` Nu kost die ongeveer ${eur(l.rest + g.nu.bedrag * (l.keer ?? 1))}.`}${l.heel ? "" : " Niet van alles is de prijs bekend."}</p>`;
      venster(`<form class="form"><h3>Groter maken</h3><p class="ond-maat">Nu: ${esc(maat(g.nu))}${g.nu.bedrag === null ? "" : `<small>${eur(g.nu.bedrag)} per maand</small>`}</p>${grens}
        <fieldset class="ond-maten"><legend>Wat wil je hebben?</legend>${g.keuzes.map((k, i) => `<label class="check" data-geen-icoon><input type="radio" name="maat" value="${i}" required ${i ? "" : "checked"}><span>${esc(maat(k))}<small>${eur(k.bedrag)} per maand${verschil(k)}</small>${k.traag ? `<small>De schijf is langzamer. Openen en zoeken duurt iets langer.</small>` : ""}${samen(k)}</span></label>`).join("")}</fieldset>
        <details class="fold"><summary>Zo gaat het</summary><p>Je cloud maakt een grotere server op dezelfde plek en zet daar alles op. Pas als dat klopt en je back-up getest is, gaat de oude weg. Je cloud blijft werken. Zolang het duurt, betaal je voor allebei. Het IP-adres verandert.</p>
        <p>Dertig dagen lang kun je het terugdraaien bij Profiel, zolang alles nog op de oude maat past. Past je cloud zich vanzelf aan je profiel aan, dan gaat dat uit.</p></details>
        ${g.hand ? `<p class="note">Je houdt je DNS zelf bij. Je cloud zegt straks bij Profiel welk adres je moet aanpassen.</p>` : ""}${onder("Groter maken")}</form>`,
      async (f) => { const k = g.keuzes[Number(f.maat.value)]; await api(`${pad(o)}/groter`, { method: "POST", body: { size: k.size, schijf: k.schijf, bedrag: k.bedrag } }); return "Je cloud maakt de grotere server. Bij Profiel zie je hoe ver het is."; });
    },

    weg: (o) => {
      const w = o.kan.weg; if (w.niet) return nuNiet("Nu niet weghalen", w.niet);
      const wat = { schijf: "Alles wat op deze schijf staat is dan voorgoed weg.", kopie: "Deze kopie is dan voorgoed weg.", adres: "Je raakt dit adres kwijt en krijgt het niet meer terug.", server: "Alles wat op deze server staat is dan voorgoed weg. Wat in je back-up stond, heb je al." }[o.soort];
      venster(`<form class="form"><h3>${esc(o.naam)} weghalen?</h3><p><b>${wat}</b> ${o.hoort === "account" ? "Het hoort niet bij je cloud. Haal het alleen weg als je zeker weet dat je het nergens meer voor gebruikt." : "Je cloud gebruikt het niet meer."}</p>
        <p>${o.kosten.maand === null ? `Wat het kost, vertelt ${esc(o.van)} niet.` : `Dit scheelt ongeveer ${eur(o.kosten.maand)} per maand.`} Vlak voor het weghalen kijkt je cloud nog eens na of niets het gebruikt.</p>
        <label>Je wachtwoord van deze cloud<input name="wachtwoord" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode, als je die gebruikt<input name="code" inputmode="numeric" maxlength="100" autocomplete="one-time-code"></label>${onder("Voorgoed weghalen", true)}</form>`,
      async (f) => { const r = await api(`/api/security/onderdelen/${encodeURIComponent(o.id)}/weg`, { method: "POST", body: { password: f.wachtwoord.value, code: f.code.value } }); return `${r.naam} is weggehaald.`; });
    },
  };
  return { knoppen, wegknop, doe: (wat, o) => DOE[wat](o) };
}
