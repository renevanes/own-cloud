import { AANBIEDERS, vlag, zoekWoorden } from "/shared/soevereiniteit.js";
import { zoekLijst } from "/shared/zoeklijst.js";
import { eur } from "./profielschuiven.js";

const KEUZE = { alles: "Gebruiken", servers: "Alleen voor servers", opslag: "Alleen voor opslag", niet: "Niet gebruiken" };
const servers = (n) => (n === 1 ? "1 server" : `${n} servers`), backups = (n) => (n === 1 ? "1 opslagplek" : `${n} opslagplekken`);

/**
 * Welke aanbieders je cloud mag gebruiken, bij Profiel (src/cluster/aanbiederkeuze.ts). Kiezen verplaatst niets: het venster laat zien wat het
 * advies zou worden, en doorvoeren gaat met de knop bij Advies. `rekenen` vraagt de server om dat voorbeeld, `venster` opent een venster.
 */
export function createAanbieders({ esc, lijst, rekenen, venster }) {
  const naam = (a) => `${vlag(AANBIEDERS[a.id]?.bedrijf.land ?? a.land)} ${esc(a.naam)}`;
  const nu = (a) => [a.servers && servers(a.servers), a.opslag && backups(a.opslag)].filter(Boolean).join(", ") || (a.sleutel || !a.kanServers ? "Niet in gebruik" : "Nog geen sleutel");
  const nietGewenst = (a, k = a.keuze) => ((k === "niet" || k === "opslag") && a.servers > 0) || ((k === "niet" || k === "servers") && a.opslag > 0);
  const stand = (l) => (l.some((a) => a.keuze !== "alles") ? "Door jou gekozen" : "Alles mag");
  const nogDaar = (l) => (l.length ? `<p class="note">Bij ${esc(l.map((a) => a.naam).join(", "))} staat nog iets van je cloud. Dat blijft gewoon werken tot je het advies doorvoert.</p>` : "");

  /** Het stuk op het scherm: wat in gebruik is of waar je iets over koos. */
  const html = (l, dicht) => `<p class="muted">Kies bij welke aanbieders je cloud iets nieuws mag neerzetten.</p>
    <ul class="sv-lijst">${l.filter((a) => a.keuze !== "alles" || a.servers || a.opslag).map((a) => `<li><div><span class="sv-naam"><b>${naam(a)}</b><small>${nu(a)}</small>${a.geenNieuweData ? `<small>${esc(a.geenNieuweData)}</small>` : ""}${a.geenNieuwePlek ? `<small>${esc(a.geenNieuwePlek)}</small>` : ""}</span><span class="sv-merk ${a.keuze === "alles" ? "goed" : a.keuze === "niet" ? "slecht" : "matig"}">${KEUZE[a.keuze]}</span></div></li>`).join("")}</ul>
    ${nogDaar(l.filter((a) => nietGewenst(a)))}<button type="button" class="ghost" data-aanbieders ${dicht ? "disabled" : ""}>Aanbieders kiezen</button>`;

  /** Het venster met een keuze per aanbieder. Zonder gekozen profiel (`metAdvies` uit) is er nog geen advies om voor te rekenen. */
  function open(l, metAdvies, bewaar) {
    const keuze = Object.fromEntries(l.map((a) => [a.id, a.keuze]));
    const kan = (a) => ["alles", ...(a.kanServers && a.kanOpslag ? ["servers", "opslag"] : []), "niet"];
    const d = venster(`<form class="form"><h3>Aanbieders kiezen</h3><p class="muted">Dit geldt voor nieuwe servers en voor het advies. Er verhuist niets en er wordt niets gewist als je hier iets uitsluit. Valt een server uit die daar nog staat en kan hij nergens anders heen, dan komt de vervanger wel daar.</p>
      <div class="pa-lijst">${l.map((a) => `<label data-zoek="${esc(zoekWoorden(a.id))}"><span><b>${naam(a)}</b><small>${nu(a)}</small>${a.mist?.length ? "<small>Voldoet niet aan je eisen</small>" : ""}${a.geenNieuweData ? `<small>${esc(a.geenNieuweData)}</small>` : ""}${a.geenNieuwePlek ? `<small>${esc(a.geenNieuwePlek)}</small>` : ""}</span><select name="${esc(a.id)}">${kan(a).map((k) => `<option value="${k}" ${k === a.keuze ? "selected" : ""}>${KEUZE[k]}</option>`).join("")}</select></label>`).join("")}</div>
      <div data-uitkomst aria-live="polite"></div>
      <p class="muted">Een aanbieder zonder sleutel stel je in bij <a href="#instellingen/clouds">Aanbieders</a>.</p><p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button class="primary">Opslaan</button></div></form>`);
    const uit = d.querySelector("[data-uitkomst]"), err = d.querySelector(".error"), form = d.querySelector("form");
    zoekLijst(d.querySelector(".pa-lijst"), { per: 6 });
    form.querySelector("a").onclick = () => d.close();
    let beurt = 0;
    async function reken() {
      const mijn = ++beurt, daar = nogDaar(l.filter((a) => nietGewenst(a, keuze[a.id])));
      err.textContent = "";
      if (!metAdvies) { uit.innerHTML = daar; return; }
      uit.setAttribute("aria-busy", "true");
      try {
        const { plan } = await rekenen(keuze);
        if (mijn !== beurt) return;
        uit.innerHTML = `${daar}${plan ? `<p><b>Advies: ongeveer ${eur(plan.bedrag)} per maand</b>, nu ${eur(plan.nu)}</p>${plan.letOp.map((t) => `<p class="note">${esc(t)}</p>`).join("")}<details><summary>Wat er dan verhuist</summary>${lijst(plan)}<p>${plan.waarom.map(esc).join(" ")}</p></details>`
          : `<p class="note">Met deze aanbieders past er geen enkele server bij je profiel.</p>`}`;
      } catch (e) { if (mijn === beurt) { uit.innerHTML = daar; err.textContent = e.message; } }
      finally { if (mijn === beurt) uit.removeAttribute("aria-busy"); }
    }
    form.querySelectorAll("select").forEach((s) => { s.onchange = () => { keuze[s.name] = s.value; void reken(); }; });
    form.onsubmit = async (e) => {
      e.preventDefault(); const knop = form.querySelector(".primary"); knop.disabled = true;
      try { await bewaar(keuze); d.close(); } catch (x) { err.textContent = x.message; knop.disabled = false; }
    };
    void reken();
  }
  return { html, open, stand };
}
