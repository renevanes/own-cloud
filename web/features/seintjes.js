import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";

/** Per onderdeel één vinkje; het programma krijgt dan alles wat daar verandert. */
const DELEN = [["event", "Agenda"], ["task", "Taken"], ["note", "Notities"], ["contact", "Contacten"], ["file", "Bestanden"], ["photo", "Foto's"], ["client+time_entry+invoice+supplier_invoice", "Klanten, uren en facturen"], ["message", "Nieuwe mail"]];
const hoort = (soorten) => DELEN.filter(([d]) => soorten.some((s) => d.split("+").includes(s.split(".")[0]))).map(([, naam]) => naam).join(", ");

/** Seintjes: een ander programma hoort het als er iets verandert (src/platform/seintjes.ts). */
export function createSeintjes({ api, esc, section }) {
  const root = section("seintjes", "Seintjes"), dialog = document.createElement("dialog");
  dialog.className = "dlg"; dialog.id = "seintjeDlg"; document.body.append(dialog);
  let data = null;
  const $ = (s) => dialog.querySelector(s), stand = (s) => (!s.aan ? "Gestopt: het adres antwoordde niet meer" : s.fout ? `Lukt nu niet: ${s.fout}` : hoort(s.soorten));

  function teken(tekst = "") {
    root.innerHTML = `<h2>Seintjes</h2><p class="muted">Een ander programma hoort het meteen als er iets verandert. Het hoort alleen wát er veranderde; om het te lezen heeft het een sleutel nodig.</p><p class="form-msg ok" role="status">${esc(tekst)}</p>
      ${data.reden ? `<p class="note">${esc(data.reden)}</p>` : ""}
      ${data.seintjes.length ? `<ul class="meer-group">${data.seintjes.map((s) => `<li><button type="button" class="meer-row" data-open="${esc(s.id)}">${icoon(s.aan && !s.fout ? "wissel" : "let-op")}<span class="grow">${esc(s.naam)}<small${s.aan && !s.fout ? "" : ' class="error"'}>${esc(stand(s))}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>` : '<p class="muted">Er zijn nog geen seintjes ingesteld.</p>'}
      <div class="row-actions"><button type="button" class="primary" data-nieuw ${data.reden ? "disabled" : ""}>Seintje toevoegen</button></div>`;
  }
  root.onclick = (e) => { const b = e.target.closest("button"); if (!b || !data) return; if ("nieuw" in b.dataset) maak(); else if (b.dataset.open) toon(data.seintjes.find((s) => s.id === b.dataset.open)); };

  const kop = (titel) => `<div class="row"><h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-act="sluit" aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const open = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); };
  dialog.addEventListener("click", (e) => { if (e.target.closest('[data-act="sluit"]')) dialog.close(); });
  dialog.addEventListener("close", () => { if (!dialog.open) dialog.innerHTML = ""; }); // het seintje komt iets later: dan kan hij alweer open zijn
  const ververs = async (tekst) => { data = await api("/api/seintjes"); teken(tekst); };
  async function doe(knop, werk) { knop.disabled = true; $(".error").textContent = ""; try { await werk(); } catch (err) { knop.disabled = false; $(".error").textContent = err.message; } }

  function maak() {
    open(`${kop("Seintje toevoegen")}<form class="form"><label>Voor welk programma?<input name="naam" maxlength="80" required></label>
      <label>Adres dat het programma je geeft<input name="adres" inputmode="url" maxlength="2000" autocomplete="off" spellcheck="false" placeholder="https://" required></label>
      <fieldset class="vink-keuze"><legend>Als er iets verandert bij</legend>${DELEN.map(([d, naam]) => `<label class="check"><input type="checkbox" value="${d}"> ${esc(naam)}</label>`).join("")}</fieldset>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Proberen en opslaan</button></div></form>`);
    $("form").onsubmit = (e) => {
      e.preventDefault(); const f = e.target.elements, kies = [...dialog.querySelectorAll("[type=checkbox]:checked")].flatMap((x) => x.value.split("+"));
      if (!kies.length) { $(".error").textContent = "Kies waarvoor het programma een seintje krijgt."; return; }
      doe($("button.primary"), async () => {
        const r = await api("/api/seintjes", { method: "POST", body: { naam: f.naam.value, adres: f.adres.value, soorten: data.soorten.filter((s) => kies.includes(s.split(".")[0])) } });
        await ververs(); klaar(r.geheim);
      });
    };
  }
  function klaar(geheim) {
    open(`${kop("Het seintje werkt")}<p>Vraagt het programma om een geheim? Daarmee controleert het dat een seintje echt van jouw cloud komt. Hierna is het niet meer te zien.</p>
      <p class="row"><input class="grow" readonly aria-label="Geheim" value="${esc(geheim)}"><button type="button" class="primary" data-kopie>Kopiëren</button></p>`);
    $("[data-kopie]").onclick = async (e) => { const i = $("input"); i.select(); try { await navigator.clipboard.writeText(geheim); } catch { document.execCommand("copy"); } e.target.textContent = "Gekopieerd"; };
  }
  function toon(s) {
    open(`${kop(s.naam)}<p class="muted" style="overflow-wrap:anywhere">${esc(s.adres)}</p><p>${esc(hoort(s.soorten))}</p>
      <p class="muted">${s.gelukt ? esc(`Laatst gelukt op ${datumTijd(s.gelukt)}.`) : ""} ${s.wacht ? esc(`Er wachten nog ${s.wacht} seintjes.`) : ""}</p><p class="error" role="alert">${s.aan && !s.fout ? "" : esc(stand(s))}</p>
      <div class="row"><button type="button" class="ghost danger" data-act="weg">Verwijderen</button><span class="grow"></span>${s.aan ? "" : '<button type="button" class="primary" data-act="aan">Weer aanzetten</button>'}</div>`);
    $('[data-act="weg"]').onclick = (e) => { if (confirm("Dit seintje verwijderen?")) doe(e.target, async () => { await api(`/api/seintjes/${s.id}`, { method: "DELETE" }); await ververs("Verwijderd."); dialog.close(); }); };
    const aan = $('[data-act="aan"]'); if (aan) aan.onclick = () => doe(aan, async () => { await api(`/api/seintjes/${s.id}`, { method: "PATCH", body: { aan: true } }); await ververs("Het seintje staat weer aan."); dialog.close(); });
  }

  return { async show(naam) {
    if (naam !== "seintjes") return;
    if (!data) root.innerHTML = '<h2>Seintjes</h2><p class="muted">Laden…</p>';
    try { await ververs(); } catch (err) { root.innerHTML = `<h2>Seintjes</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createSeintjes, instellingen: (k, naam) => k.show(naam) };
