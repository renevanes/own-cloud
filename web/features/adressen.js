/**
 * Domeinen en adressen (Mijn cloud > Domein en mail): nog een domein bij deze cloud, en meer adressen voor een persoon of postvak
 * (src/domeinen). De app zet niets in de DNS; ze laat zien wat erin hoort en kijkt of het er staat.
 */
import { icoon } from "/shared/iconen.js";

function maak({ api, esc, section }) {
  const root = section("adressen", "Domeinen en adressen");
  let d = null;
  const UITLEG = { code: "Bewijs dat het domein van jou is", mx: "Mail ontvangen", spf: "Versturen mag vanaf jouw cloud", dkim: "Handtekening onder je mail", dmarc: "Beleid tegen vervalsing", outlook: "Outlook stelt zichzelf in", thunderbird: "Thunderbird stelt zichzelf in", sts: "Mail alleen over een veilige verbinding", "sts-web": "Waar het beleid daarvoor staat", tlsrpt: "Verslagen van andere mailservers" };

  function venster(titel, html) {
    const dialog = document.createElement("dialog"); dialog.className = "dlg groep-dlg"; document.body.append(dialog); dialog.onclose = () => dialog.remove();
    dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };
    dialog.innerHTML = `<div class="row"><h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>${html}`;
    dialog.showModal(); return dialog;
  }
  /** Voert iets uit, tekent het scherm opnieuw en zet een fout in het venster. */
  const doe = async (dialog, werk) => {
    const knoppen = [...dialog.querySelectorAll("button")]; knoppen.forEach((b) => { b.disabled = true; });
    try { d = await werk(); teken(); return d; } catch (err) { dialog.querySelector(".error").textContent = err.message; return null; } finally { knoppen.forEach((b) => { b.disabled = false; }); }
  };
  const fout = '<p class="error" role="alert"></p>';

  function teken() {
    const domein = (x) => `<li><button class="ghost grow" data-domein="${esc(x.domein)}">${esc(x.domein)}<small>${x.bewezen ? "Hoort bij je cloud" : "Nog niet bewezen, werkt nog niet"}</small></button></li>`;
    const adres = (a) => `<li><button class="ghost grow" data-adres="${esc(a.adres)}">${esc(a.adres)}<small>${esc(a.naam)}${a.werkt ? "" : " · werkt nu niet"}</small></button></li>`;
    root.innerHTML = `<h2>Domeinen en adressen</h2>${d.reden ? `<p>${esc(d.reden)}</p>` : ""}
      <h3>Adressen erbij</h3><p class="muted">Mail naar een extra adres komt in het gewone postvak. Je kunt er ook vanaf versturen.</p>
      <ul class="feature-list">${d.adressen.map(adres).join("")}</ul><button class="ghost" data-nieuw="adres" ${d.reden || !d.hoofd ? "disabled" : ""}>Adres toevoegen</button>
      <h3>Domeinen</h3><ul class="feature-list">${d.hoofd ? `<li><span class="grow">${esc(d.hoofd)}<small>Eerste domein</small></span></li>` : ""}${d.domeinen.map(domein).join("")}</ul>
      <button class="ghost" data-nieuw="domein" ${d.reden || !d.hoofd ? "disabled" : ""}>Domein toevoegen</button>`;
  }

  function nieuwAdres() {
    const domeinen = [d.hoofd, ...d.domeinen.filter((x) => x.bewezen).map((x) => x.domein)];
    const dialog = venster("Adres toevoegen", `<form><label>Adres<input name="local" required maxlength="64" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Bijv. info"></label>
      <label>Domein<select name="domein">${domeinen.map((x) => `<option value="${esc(x)}">@${esc(x)}</option>`).join("")}</select></label>
      <label>Voor wie?<select name="wie">${d.wie.map((w) => `<option value="${w.id}">${esc(w.naam || w.adres)}</option>`).join("")}</select></label>${fout}
      <div class="row"><span class="grow"></span><button class="primary">Toevoegen</button></div></form>`);
    dialog.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const f = e.target.elements; if (await doe(dialog, () => api("/api/adressen", { method: "POST", body: { adres: `${f.local.value.trim()}@${f.domein.value}`, id: Number(f.wie.value) } }))) dialog.close(); };
  }
  function nieuwDomein() {
    const dialog = venster("Domein toevoegen", `<form><label>Domein<input name="domein" required maxlength="253" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url" placeholder="Bijvoorbeeld jouwnaam.nl"></label>
      <p class="muted">Het domein moet al van jou zijn. Hierna zie je wat je bij de beheerder van je domein invult.</p>${fout}<div class="row"><span class="grow"></span><button class="primary">Verder</button></div></form>`);
    dialog.querySelector("form").onsubmit = async (e) => {
      e.preventDefault(); const had = new Set(d.domeinen.map((x) => x.domein));
      if (await doe(dialog, () => api("/api/domeinen", { method: "POST", body: { domein: e.target.elements.domein.value } }))) { dialog.close(); openDomein(d.domeinen.find((x) => !had.has(x.domein)).domein); }
    };
  }
  function openAdres(adres) {
    const a = d.adressen.find((x) => x.adres === adres);
    const dialog = venster(adres, `<p>Mail hiernaartoe komt binnen bij ${esc(a.naam)}.</p><p class="muted">Haal je het adres weg, dan blijft de mail die er al is gewoon staan.</p>${fout}<button class="ghost danger" data-weg>Adres weghalen</button>`);
    dialog.querySelector("[data-weg]").onclick = async () => { if (confirm("Dit adres weghalen?") && await doe(dialog, () => api(`/api/adressen/${encodeURIComponent(adres)}`, { method: "DELETE" }))) dialog.close(); };
  }
  function openDomein(naam) {
    const dialog = venster(naam, '<div data-body></div>'), body = dialog.querySelector("[data-body]"), pad = `/api/domeinen/${encodeURIComponent(naam)}`;
    const vul = (gezien) => {
      const x = d.domeinen.find((y) => y.domein === naam), regels = gezien ?? x.regels;
      const stand = (r) => (r.goed === undefined ? "" : r.goed === null ? " · geen antwoord" : r.goed ? " · staat goed" : " · nog niet gevonden");
      const rij = (r) => `<details ${r.id === "code" && !x.bewezen ? "open" : ""}><summary>${esc(UITLEG[r.id])}${stand(r)}</summary><p class="muted">Soort ${esc(r.type)}, naam ${esc(r.naam)}</p><div class="copyline"><input id="dom-${r.id}" readonly value="${esc(r.waarde)}" aria-label="${esc(UITLEG[r.id])}"><button type="button" class="ghost" data-copy="dom-${r.id}">Kopiëren</button></div></details>`;
      const code = regels.filter((r) => r.id === "code"), mail = regels.filter((r) => r.id !== "code" && !r.mag), mag = regels.filter((r) => r.mag);
      body.innerHTML = `<p>${x.bewezen ? "Dit domein hoort bij je cloud. Je kunt er adressen op maken." : "Zet deze regel bij de beheerder van je domein en kijk daarna of hij er staat. Dat kan een uur duren."}</p>${x.bewezen ? "" : code.map(rij).join("")}
        ${x.bewezen ? `<p class="muted">Voor mail horen deze regels in de DNS. Heb je daar nu mail bij een ander, dan stopt die zodra je de regel voor ontvangen verandert.</p>${mail.map(rij).join("")}<p class="muted">Deze mag je overslaan. Zonder vul je de servers in een mailprogramma één keer zelf in.</p>${mag.map(rij).join("")}` : ""}${fout}
        <div class="row"><button class="ghost danger" data-weg>Weghalen</button><span class="grow"></span><button class="primary" data-kijk>Controleren</button></div>`;
      body.querySelector("[data-kijk]").onclick = async () => { const r = await doe(dialog, () => api(`${pad}/controleren`, { method: "POST" })); if (!r) return; vul(r.gezien.regels); if (!d.domeinen.find((y) => y.domein === naam).bewezen) body.querySelector(".error").textContent = "De code staat er nog niet. Probeer het later opnieuw."; };
      body.querySelector("[data-weg]").onclick = async () => { if (confirm("Dit domein weghalen uit je cloud?") && await doe(dialog, () => api(pad, { method: "DELETE" }))) dialog.close(); };
    };
    vul();
  }
  root.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.nieuw === "adres") nieuwAdres(); else if (b.dataset.nieuw) nieuwDomein(); else if (b.dataset.domein) openDomein(b.dataset.domein); else if (b.dataset.adres) openAdres(b.dataset.adres);
  };
  return { show: async () => { try { d = await api("/api/domeinen"); teken(); } catch (err) { root.innerHTML = `<h2>Domeinen en adressen</h2><p class="error" role="alert">${esc(err.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "adressen") d.show(); } };
