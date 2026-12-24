import { icoon } from "/shared/iconen.js";
const PER = 4;

/** Dubbele contacten: een regel boven de lijst als er iets te doen is, en een venster om ze samen te voegen (src/contacten/dubbel.ts). */
export function createDubbel({ api, esc, melding, changed, voor }) {
  const balk = document.createElement("p"); balk.className = "note contact-dubbel"; balk.hidden = true; voor.before(balk);
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "dubbelDlg"; document.body.append(dlg);
  let groepen = [];
  const keren = (n) => (n === 1 ? "1 contact staat er dubbel in." : `${n} contacten staan er dubbel in.`);
  async function kijk() {
    // Zonder verbinding of tijdens een update gewoon geen voorstel.
    groepen = (await api("/api/contact-dubbel").catch(() => null))?.groepen ?? [];
    balk.hidden = !groepen.length; balk.innerHTML = groepen.length ? `<span class="grow">${keren(groepen.length)}</span><button type="button" class="ghost">Bekijken</button>` : "";
    if (groepen.length) balk.querySelector("button").onclick = () => toon();
  }
  const samen = (g) => api("/api/contact-dubbel/samen", { method: "POST", body: { ids: g.map((c) => c.id) } });
  const terug = (lijst) => async () => { for (const t of lijst) await api("/api/contact-dubbel/terug", { method: "POST", body: t }); await changed(); };
  function toon(fout = "") {
    if (!groepen.length) { dlg.close(); return; }
    dlg.innerHTML = `<div class="row"><h3 class="grow">Dubbele contacten</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>
      <p class="muted">Bij samenvoegen blijven alle adressen, nummers en notities bewaard.</p>
      ${groepen.slice(0, PER).map((g, i) => `<div class="dubbel-groep" data-g="${i}"><ul>${g.map((c) => `<li><b>${esc(c.name)}</b> <small>${esc([...c.emails, ...c.phones].slice(0, 3).join(" · "))}</small></li>`).join("")}</ul><div class="row"><button type="button" class="ghost" data-apart>Niet dezelfde</button><button type="button" class="primary" data-samen>Samenvoegen</button></div></div>`).join("")}
      <p class="error" role="alert">${esc(fout)}</p>${groepen.length > 1 ? `<div class="row"><span class="grow muted">${groepen.length > PER ? `En nog ${groepen.length - PER}` : ""}</span><button type="button" class="ghost" data-alles>Alles samenvoegen</button></div>` : ""}`;
    if (!dlg.open) dlg.showModal();
  }
  dlg.onclick = async (e) => {
    if (e.target === dlg || e.target.closest("[data-dicht]")) return dlg.close();
    const b = e.target.closest("[data-samen],[data-apart],[data-alles]"); if (!b) return;
    const g = groepen[Number(b.closest("[data-g]")?.dataset.g)]; dlg.querySelectorAll("button").forEach((k) => (k.disabled = true));
    let fout = ""; const klaar = [];
    try {
      if ("apart" in b.dataset) await api("/api/contact-dubbel/apart", { method: "POST", body: { ids: g.map((c) => c.id) } });
      else for (const x of g ? [g] : groepen) klaar.push((await samen(x)).terug);
    } catch (err) { fout = err.message; }
    await changed(); await kijk(); toon(fout);
    if (klaar.length) melding(klaar.length === 1 ? "Contact samengevoegd." : `${klaar.length} contacten samengevoegd.`, terug(klaar));
  };
  return { kijk };
}
