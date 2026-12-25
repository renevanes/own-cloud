// Werk en privé uit elkaar (src/werk/prive.ts): met één tik alleen je werk zien of juist alleen privé, en wanneer je werk je mag storen.
import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

const STANDEN = { alles: "Alles", werk: "Werk", prive: "Privé" }, DAGEN = [[1, "ma"], [2, "di"], [3, "wo"], [4, "do"], [5, "vr"], [6, "za"], [0, "zo"]];

function maak({ api, esc, me, section, reloadShared, reloadMail }, delen) {
  const root = section("werkprive", "Werk en privé"), sleutel = () => ["eigen-werkprive", me()?.id].join(":");
  let keuze = null, agendas = [];
  const balken = [document.querySelector("#tab-vandaag .dag-kop"), document.querySelector("#tab-agenda .cal-head")].map((kop) => {
    const el = document.createElement("div"); el.className = "werkprive"; el.hidden = true; el.setAttribute("role", "group"); el.setAttribute("aria-label", "Werk of privé"); kop.after(el);
    el.onclick = (e) => { const b = e.target.closest("[data-stand]"); if (b) void zet(b.dataset.stand).catch((err) => melding(err.message)); };
    return el;
  });
  /** Er valt pas iets te kiezen als een deel van je agenda's privé is, of als je werk een eigen postvak heeft. */
  const vak = () => (delen.postvakken.lijst().some((b) => b.id === keuze?.postvak) ? keuze.postvak : null);
  const kan = () => !!keuze?.aan && (keuze.agendas.length > 0 || vak() !== null);
  const stand = () => { const s = kan() ? localStorage.getItem(sleutel()) : null; return s === "werk" || s === "prive" ? s : "alles"; };
  const weg = (id) => { const s = stand(); return s !== "alles" && keuze.agendas.length > 0 && keuze.agendas.includes(id) !== (s === "prive"); };
  function teken() {
    const nu = stand(), html = kan() ? Object.entries(STANDEN).map(([k, n]) => `<button type="button" data-geen-icoon data-stand="${k}" aria-pressed="${k === nu}">${n}</button>`).join("") : "";
    for (const el of balken) { el.hidden = !html; if (el.dataset.html !== html) el.innerHTML = el.dataset.html = html; }
  }
  async function zet(s) {
    try { localStorage.setItem(sleutel(), s); } catch { /* dan onthoudt dit toestel het niet */ }
    teken();
    // Mail springt mee naar het postvak dat erbij hoort.
    if (vak()) { delen.postvakken.kies(s === "werk" ? vak() : s === "prive" ? delen.postvakken.eigen() : "alle"); reloadMail(); }
    await reloadShared(); void delen.vandaag.refresh();
  }
  async function laad() { if (!me()?.onderdelen?.includes("werk")) { keuze = null; teken(); return null; } keuze = await api("/api/werk-prive").catch(() => keuze); teken(); return keuze; }

  // ───────── Instellingen ─────────
  const bewaar = async (body) => { keuze = await api("/api/werk-prive", { method: "PUT", body }); teken(); };
  async function show() {
    root.innerHTML = '<h2>Werk en privé</h2><p class="muted">Laden</p>';
    try { [, agendas] = await Promise.all([laad(), api("/api/calendars")]); } catch (err) { root.innerHTML = `<h2>Werk en privé</h2><p class="error">${esc(err.message)}</p>`; return; }
    if (!keuze?.aan) { root.innerHTML = `<h2>Werk en privé</h2><p>Dit hoort bij Werk. Zet dat eerst aan bij Uitbreidingen.</p><div class="row-actions"><a class="btn ghost" href="#instellingen/uitbreidingen">${icoon("pakket")}Uitbreidingen</a></div>`; return; }
    tekenInstellingen();
  }
  function tekenInstellingen() {
    const u = keuze.uren, vakken = delen.postvakken.lijst();
    root.innerHTML = `<h2>Werk en privé</h2><p class="muted">Bovenaan Vandaag en Agenda kies je dan met één tik wat je ziet.</p>
      <h3>Deze agenda's zijn privé</h3><div class="werkprive-lijst">${agendas.map((c) => `<label class="check"><input type="checkbox" data-agenda="${c.id}" ${keuze.agendas.includes(c.id) ? "checked" : ""}> ${esc(c.name)}</label>`).join("")}</div>
      ${vakken.length ? `<label>Postvak van je werk<select name="postvak"><option value="">Geen apart postvak</option>${vakken.map((b) => `<option value="${b.id}" ${b.id === keuze.postvak ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select></label>`
      : '<p class="muted">Heb je een eigen adres voor je werk? Maak er een postvak van bij <a href="#instellingen/postvakken">Postvakken</a>. Dat krijgt ook een eigen handtekening.</p>'}
      <label class="switch"><input type="checkbox" name="uren" ${u.aan ? "checked" : ""}><span><b>Meldingen van werk alleen onder werktijd</b><small>De rest krijg je in één bericht als je weer begint.</small></span></label>
      <div class="stille-uren" ${u.aan ? "" : "hidden"}><div class="row"><label>Van<input type="time" name="van" value="${u.van}" required></label><label>Tot<input type="time" name="tot" value="${u.tot}" required></label></div>
        <div class="dagen" role="group" aria-label="Je werkdagen">${DAGEN.map(([d, n]) => `<button type="button" class="ghost" data-geen-icoon data-dag="${d}" aria-pressed="${u.dagen.includes(d)}">${n}</button>`).join("")}</div></div>`;
  }
  const probeer = async (werk) => { try { await werk(); } catch (err) { melding(err.message); if (keuze) tekenInstellingen(); } };
  root.onchange = (e) => {
    const el = e.target;
    if (el.dataset.agenda) void probeer(async () => { keuze = await api(`/api/werk-prive/${el.dataset.agenda}`, { method: "PUT", body: { prive: el.checked } }); teken(); await reloadShared(); });
    else if (el.name === "postvak") void probeer(() => bewaar({ postvak: el.value ? Number(el.value) : null }));
    else if (el.name === "uren") void probeer(async () => { await bewaar({ uren: { aan: el.checked } }); root.querySelector(".stille-uren").hidden = !el.checked; });
    else if (["van", "tot"].includes(el.name) && el.value) void probeer(() => bewaar({ uren: { [el.name]: el.value } }));
  };
  root.onclick = (e) => {
    const b = e.target.closest("[data-dag]"); if (!b) return; const n = Number(b.dataset.dag), d = keuze.uren.dagen;
    void probeer(async () => { await bewaar({ uren: { dagen: d.includes(n) ? d.filter((x) => x !== n) : [...d, n] } }); b.setAttribute("aria-pressed", String(keuze.uren.dagen.includes(n))); });
  };
  /** De agenda waar iets nieuws in komt: past hij bij wat je nu bekijkt, dan die. */
  const agendaVoor = (lijst) => { const eigen = lijst.filter((c) => c.role === "owner"), s = stand(); return (s === "alles" ? null : eigen.find((c) => !weg(c.id))) ?? eigen[0] ?? lijst[0]; };
  return { laad, zet, stand, weg, show, agendaVoor };
}
/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (deel, naam) => { if (naam === "werkprive") void deel.show(); } };
