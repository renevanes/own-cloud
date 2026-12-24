import { icoon } from "/shared/iconen.js";

const PER_KEER = 7;
/** Wegwerpadressen (src/mail/wegwerp.ts): per winkel of site een eigen adres, dat je uitzet zodra er rommel op binnenkomt. */
function createWegwerp({ api, esc, melding }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "wegwerpDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), kop = (titel, terug) => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-act="lijst" aria-label="Terug">${icoon("links")}</button>` : ""}<h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-act="sluit" aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const zet = (id, body) => api(`/api/mail/wegwerp/${encodeURIComponent(id)}`, { method: "PATCH", body });
  let data = null, tonen = PER_KEER, nu = null;

  const stand = (a) => (a.aan ? (a.aantal ? (a.aantal === 1 ? "1 bericht" : `${a.aantal} berichten`) : "nog geen mail") : "staat uit");
  function teken() {
    nu = null;
    dialog.innerHTML = `${kop("Wegwerpadressen")}<p class="muted">Geef een winkel of site een eigen adres. De mail komt in je gewone inbox, en komt er rommel op binnen, dan zet je het uit.${data.open ? "" : " Er komt nu nog geen mail van buiten op binnen: mail naar buiten staat nog dicht."}</p>
      <form class="row"><input name="doel" required maxlength="60" autocomplete="off" placeholder="Waarvoor? Bijvoorbeeld bol.com" aria-label="Waarvoor is het adres" class="grow"><button class="primary">Maken</button></form><p class="error" role="alert"></p>
      <ul class="files-acts">${data.adressen.slice(0, tonen).map((a, i) => `<li><button type="button" class="meer-row" data-rij="${i}"><span class="grow">${esc(a.doel)}<br><small class="muted">${stand(a)}</small></span>${icoon("rechts", "klein")}</button></li>`).join("")}</ul>${data.adressen.length > tonen ? `<button type="button" class="ghost" data-act="meer">Meer tonen</button>` : ""}`;
    $("form").onsubmit = async (e) => {
      e.preventDefault(); const b = $("form button"); b.disabled = true;
      try { const a = await api("/api/mail/wegwerp", { method: "POST", body: { doel: e.target.elements.doel.value } }); data.adressen.unshift(a); een(a); } catch (err) { $(".error").textContent = err.message; b.disabled = false; }
    };
  }
  function een(a) {
    nu = a;
    dialog.innerHTML = `${kop(a.doel, true)}<label>Adres<input readonly value="${esc(a.adres)}"></label><p class="muted">${a.aan ? "Vul dit adres in op de site. Antwoord je op een bericht, dan ziet de ander wel je gewone adres." : "Dit adres staat uit. Mail ernaartoe wordt geweigerd."}</p>
      <ul class="files-acts"><li><button type="button" class="meer-row" data-act="kopie">${icoon("link")}<span class="grow">Adres kopiëren</span></button></li>
      <li><button type="button" class="meer-row ${a.aan ? "danger" : ""}" data-act="aan">${icoon(a.aan ? "slot" : "vink")}<span class="grow">${a.aan ? "Adres uitzetten" : "Weer aanzetten"}</span></button></li></ul><p class="error" role="alert"></p>`;
  }
  dialog.onclick = async (e) => {
    if (e.target === dialog) return dialog.close();
    const b = e.target.closest("[data-act],[data-rij]"); if (!b) return;
    const a = b.dataset.act;
    if (b.dataset.rij) return een(data.adressen[Number(b.dataset.rij)]);
    if (a === "sluit") return dialog.close();
    if (a === "lijst") return teken();
    if (a === "meer") { tonen += 20; return teken(); }
    if (a === "kopie") { const i = $("input"); i.select(); navigator.clipboard.writeText(nu.adres).catch(() => document.execCommand("copy")); b.querySelector(".grow").textContent = "Gekopieerd"; }
    if (a === "aan") try { const nieuw = await zet(nu.id, { aan: !nu.aan }); data.adressen = data.adressen.map((x) => (x.id === nieuw.id ? nieuw : x)); een(nieuw); } catch (err) { $(".error").textContent = err.message; }
  };
  return {
    async open() {
      tonen = PER_KEER; dialog.innerHTML = `${kop("Wegwerpadressen")}<p class="muted">Laden…</p><p class="error" role="alert"></p>`; if (!dialog.open) dialog.showModal();
      try { data = await api("/api/mail/wegwerp"); teken(); } catch (err) { $(".error").textContent = err.message; }
    },
    /** Bij de gegevens van een geopend bericht dat op zo'n adres binnenkwam. */
    regel: (m) => (m.wegwerp ? `<br>Wegwerpadres voor ${esc(m.wegwerp.doel)}${m.wegwerp.aan ? ` <button type="button" class="link" data-wegwerp="${esc(m.wegwerp.id)}">Uitzetten</button>` : ", staat uit"}` : ""),
    async tik(e, opnieuw) {
      const b = e.target.closest("[data-wegwerp]"); if (!b) return false;
      const id = b.dataset.wegwerp; b.disabled = true;
      try { const a = await zet(id, { aan: false }); opnieuw(); melding(`${a.adres} staat uit. Nieuwe mail wordt geweigerd.`, async () => { await zet(id, { aan: true }); opnieuw(); }); } catch (err) { b.disabled = false; melding(err.message); }
      return true;
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createWegwerp };
