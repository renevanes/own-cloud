// Facturen naar het boekhoudpakket dat je al gebruikt (src/boekhouden). De sleutel stel je in bij Koppelingen; hier kies je vanaf wanneer.
import { zonderToetsenbord } from "./ruimte.js";

export function createBoekhouden({ api, esc, zeg, rij, venster, dlg, ga, teken, probeer }) {
  const $ = (s, el = document) => el.querySelector(s);
  const facturen = (n) => (n === 1 ? "Eén factuur" : `${n} facturen`);
  let s = null, bezig = false;
  const open_ = () => s.verkoop + s.inkoop;
  const pakket = () => esc(s.koppelingen.find((k) => k.id === s.keuze?.koppeling)?.naam ?? "Boekhoudpakket");

  /** De regel op het scherm Geld. */
  async function regel() {
    s = await api("/api/boekhouden");
    const sub = !s.koppelingen.length ? "Koppel Exact Online of Moneybird" : !s.keuze ? "Kies vanaf wanneer" : s.controle ? "Gepauzeerd wegens een afwijkend bedrag" : s.fouten.length ? (s.fouten.length === 1 ? "Eén factuur lukte niet" : `${s.fouten.length} facturen lukten niet`) : open_() ? `${facturen(open_())} om over te zetten` : "Alles staat erin";
    return rij('data-gdoe="boekhouden"', s.keuze ? pakket() : "Boekhoudpakket", sub, "", s.fouten?.length ? "let-op" : "stekker");
  }
  async function open() {
    s = await api("/api/boekhouden");
    if (!s.koppelingen.length) {
      venster(`<h3>Boekhoudpakket koppelen</h3><p>Gebruik je Exact Online of Moneybird? Dan komen je facturen, ook die van leveranciers, daar met de pdf in te staan. Boeken en aangifte doen blijf je daar.</p><div class="row-actions"><button type="button" class="ghost" data-koppel>Naar koppelingen</button></div>`);
      $("[data-koppel]", dlg).onclick = () => { dlg.close(); location.hash = "instellingen/koppelingen"; }; return;
    }
    if (s.keuze) toon(); else instellen();
  }
  function toon() {
    const stuk = (f, sub) => rij(`data-stuk="${f.soort === "inkoop" ? "inkoop" : "facturen"}/${esc(f.id)}"`, [esc(f.naam), esc(f.nummer)].filter(Boolean).join(" · "), sub, "", "let-op"), let_ = [...s.fouten.map((f) => stuk(f, esc(f.fout))), ...s.anders.map((f) => stuk(f, "Hier gewijzigd nadat hij was overgezet. Pas hem daar ook aan."))];
    const c = s.controle, bedrag = (n) => (n / 100).toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const check = c ? `<p role="alert">Overzetten gepauzeerd bij factuur ${esc(c.nummer)}. Hier ${bedrag(c.hier)} ${esc(c.valuta)}, in het pakket ${bedrag(c.daar)} ${esc(c.valuta)}. Controleer en corrigeer de boeking in je pakket voordat je verdergaat.</p><button type="button" class="primary" data-controle>Gecontroleerd en hervatten</button>` : "";
    venster(`<h3>${pakket()}</h3>${check}<p id="boekStand" role="status">${open_() ? `${facturen(open_())} om over te zetten. ` : "Alles staat erin. "}${s.over ? `Al overgezet: ${s.over}.` : ""}</p>
      ${let_.length ? `<ul class="file-list">${let_.slice(0, 5).join("")}</ul>${let_.length > 5 ? `<p class="muted">Nog ${let_.length - 5} meer. Die zie je als deze klaar zijn.</p>` : ""}` : ""}
      <div class="row-actions">${!c && open_() ? '<button type="button" class="primary" data-stuur>Nu overzetten</button>' : ""}<button type="button" class="ghost" data-instel>Instellen</button></div>`);
    if (c) $("[data-controle]", dlg).onclick = () => probeer(async () => {
      s = await api("/api/boekhouden/controle", { method: "POST", body: { id: c.id } });
      toon(); await teken();
    });
    $("[data-instel]", dlg).onclick = instellen;
    for (const b of dlg.querySelectorAll("[data-stuk]")) b.onclick = () => { dlg.close(); ga(b.dataset.stuk); };
    const k = $("[data-stuur]", dlg); if (k) k.onclick = () => { k.disabled = true; probeer(stuur).finally(() => { k.disabled = false; }); };
  }
  /** De server doet steeds een stukje; wij vragen door tot alles er is. */
  async function stuur() {
    if (bezig) return; bezig = true; let gedaan = 0, mis = 0, wacht = 0;
    try {
      for (;;) {
        const r = await api("/api/boekhouden/stuur", { method: "POST" }); s = r.stand; gedaan += r.gedaan; mis = r.mis; wacht = r.wacht;
        const el = $("#boekStand"); if (el) el.textContent = `Bezig. Nog ${open_()} te gaan.`;
        if (s.controle || wacht || !r.gedaan || !open_() || !dlg.open) break;
      }
    } finally { bezig = false; }
    if (dlg.open) toon(); await teken();
    if (s.controle) return;
    if (wacht) zeg("Je boekhoudpakket vraagt even te wachten. Ga over een paar minuten verder."); else if (mis) zeg("Niet alles lukte. Bij elke factuur staat waarom."); else if (gedaan) zeg(gedaan === 1 ? "Eén factuur overgezet." : `${gedaan} facturen overgezet.`);
  }
  /** Op welke rekening iets komt: alleen vragen als er iets te kiezen is. */
  const vragen = (l) => l.filter((v) => v.lijst.length > 1).map((v) => `<label>${esc(v.naam)}<select name="k_${esc(v.id)}">${v.lijst.map((x) => `<option value="${esc(x.id)}" ${x.id === v.nu ? "selected" : ""}>${esc(x.naam)}</option>`).join("")}</select></label>`).join("");
  function instellen() {
    const k = s.keuze ?? { koppeling: s.koppelingen[0].id, vanaf: s.begin, vanzelf: false };
    venster(`<h3>Facturen overzetten</h3>${s.koppelingen.length > 1 ? `<label>Naar<select name="koppeling">${s.koppelingen.map((x) => `<option value="${x.id}" ${x.id === k.koppeling ? "selected" : ""}>${esc(x.naam)}</option>`).join("")}</select></label>` : `<p>Naar ${esc(s.koppelingen[0].naam)}</p>`}
      <label>Facturen vanaf<input type="date" name="vanaf" required value="${k.vanaf}"><small>Staan er al facturen in je pakket? Kies dan de dag erna, anders komen ze er dubbel in.</small></label>
      <label class="check"><input type="checkbox" name="vanzelf" ${k.vanzelf ? "checked" : ""}>Nieuwe facturen vanzelf overzetten</label><div id="boekKeuzes" style="display:contents"></div>`, {
      bewaar: async (f) => { s = await api("/api/boekhouden", { method: "PUT", body: { koppeling: f.koppeling?.value ?? s.koppelingen[0].id, vanaf: f.vanaf.value, vanzelf: f.vanzelf.checked, keuzes: Object.fromEntries([...f].filter((x) => x.name.startsWith("k_")).map((x) => [x.name.slice(2), x.value])) } }); return toon; },
    });
    const kies = $("[name=koppeling]", dlg), plek = $("#boekKeuzes", dlg);
    const haal = async () => { plek.innerHTML = ""; const id = kies?.value ?? s.koppelingen[0].id; try { const r = await api(`/api/boekhouden/keuzes?koppeling=${encodeURIComponent(id)}`); if ((kies?.value ?? id) === id) plek.innerHTML = vragen(r.vragen); } catch (e) { plek.innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`; } };
    if (kies) kies.onchange = haal; haal();
    zonderToetsenbord(dlg);
  }
  return { regel, open };
}
