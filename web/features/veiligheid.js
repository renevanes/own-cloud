/**
 * Veiligheidscheck: wat er goed staat, wat beter kan, en wat er de laatste tijd gebeurde met je account.
 * Staat bovenaan Beveiliging (`veilig` in shared/menu.js): alleen wat aandacht vraagt staat open, tot je een ander blok opent.
 */
import { datumTijd } from "/shared/weergave.js";
import { foldSections, oneOpen, phoneScreen } from "./fold.js";

const PER_PAGINA = 8;
const SOORT = {
  login: "Ingelogd", nieuw: "Nieuw apparaat of nieuwe plek", onderhoud: "Onderhoud van je cloud", mislukt: "Inloggen mislukt", geblokkeerd: "Bezoeker geblokkeerd", wachtwoord: "Wachtwoord gewijzigd",
  "tweestap-aan": "Tweede inlogstap aangezet", "tweestap-uit": "Tweede inlogstap uitgezet", herstelcodes: "Nieuwe herstelcodes gemaakt", "passkey-bij": "Passkey toegevoegd", "passkey-weg": "Passkey verwijderd", "telefoon-bij": "Telefoon mag inloggen goedkeuren", "telefoon-weg": "Telefoon mag niet meer goedkeuren", "telefoon-nee": "Inloggen geweigerd op je telefoon",
  "app-bij": "App-wachtwoord gemaakt", "app-weg": "App-wachtwoord ingetrokken", "sleutel-bij": "Sleutel voor een programma gemaakt", "sleutel-weg": "Sleutel ingetrokken", uitgelogd: "Uitgelogd", "toestel-dicht": "Toestel afgesloten",
  "mail-open": "Mail naar buiten opengezet", "mail-dicht": "Mail naar buiten dichtgezet", "links-open": "Delen met een link aangezet", "links-dicht": "Delen met een link uitgezet",
  "cloud-bij": "Sleutel van een aanbieder ingevuld", "cloud-weg": "Sleutel van een aanbieder weggehaald", "sleutel-bekeken": "Herstelsleutel bekeken", "beheer-code": "Code gemaakt om je cloud in Beheer te zetten", "beheer-bij": "Je cloud opgehaald in Beheer", "server-bij": "Opdracht voor een eigen server gemaakt", "kastje-bij": "Kastje thuis aangemeld", "kastje-rol": "Kastje thuis kreeg een taak", "kastje-weg": "Kastje thuis weggehaald", "server-herstart": "Server opnieuw gestart", "server-groter": "Server groter gemaakt", "server-kleiner": "Server kleiner gemaakt", "resten-weg": "Iets ongebruikts weggehaald bij een aanbieder", "scheids-bij": "Telefoon beslist mee als een server uitvalt", "scheids-weg": "Telefoon beslist niet meer mee", "opslagstem-aan": "Je eigen opslag beslist mee als een server uitvalt", "opslagstem-uit": "Je eigen opslag beslist niet meer mee",
};
const LET_OP = new Set(["nieuw", "beheer-bij", "mislukt", "geblokkeerd", "tweestap-uit", "telefoon-nee"]);
const GLYPH = { ok: "✓", warn: "!", fail: "✕" };

/** Overal uitloggen, na een duidelijke vraag. Geeft false als je ervan afziet. */
export async function overalUit(api) {
  const { wachtwoord } = await api("/api/security");
  // Zonder wachtwoord blijven passkeys en telefoons staan: die zijn dan de enige manier om binnen te komen.
  if (!confirm(wachtwoord ? "Alle andere apparaten en apps worden uitgelogd, en een telefoon of computer wist daarbij wat hij van deze cloud bewaarde. Ook al je passkeys en goedgekeurde telefoons vervallen.\n\nJe logt daarna in met je wachtwoord. Zorg dus dat je dat weet. Dit apparaat blijft ingelogd.\n\nDoorgaan?"
    : "Alle andere apparaten en apps moeten opnieuw inloggen, en een telefoon of computer wist wat hij van deze cloud bewaarde. Dit apparaat blijft ingelogd. Doorgaan?")) return false;
  await api("/api/security/sessions/revoke-others", { method: "POST", body: { sleutels: !!wachtwoord, wissen: true } });
  return true;
}

export function createVeiligheid({ api, esc, section }) {
  const root = section("veiligheid", "Veiligheidscheck"), BETER = "Wat beter kan", keep = {};
  let check = null, regels = [], tonen = PER_PAGINA, laatste = 0;

  const aanmelding = (a) => `<li>${esc([a.apparaat, a.keer > 1 && `${a.keer} keer`, a.plekken > 1 ? `${a.plekken} plekken` : a.ip && `adres ${a.ip}`, datumTijd(a.at)].filter(Boolean).join(" · "))}</li>`;
  const wie = (p) => p.wie?.length ? `<ul class="detail">${p.wie.slice(0, 3).map(aanmelding).join("")}</ul>${p.wie.length > 3 ? `<span class="detail">Alles staat bij Wat er gebeurde.</span>` : ""}` : "";
  const punt = (p) => `<li class="${p.status}"><span class="glyph" aria-hidden="true">${GLYPH[p.status]}</span><span class="title">${esc(p.titel)}</span>${p.uitleg ? `<span class="detail">${esc(p.uitleg)}</span>` : ""}${wie(p)}${p.actie === "bekend" ? `<span class="act"><button type="button" class="ghost" data-gezien="${Number(p.tot)}">Dat was ik</button><button type="button" class="ghost danger" id="veiligUit">Overal uitloggen</button></span>` : ""}${p.naar ? `<span class="act"><a class="ghost" href="#instellingen/${esc(p.naar)}" aria-label="${esc(p.titel)}: bekijken">Bekijken</a></span>` : ""}</li>`;
  const regel = (r) => `<li><span class="grow">${LET_OP.has(r.soort) ? `<b>${esc(SOORT[r.soort])}</b>` : esc(SOORT[r.soort] ?? r.soort)}${r.aantal > 1 ? ` (${r.aantal} keer)` : ""}<small>${esc([datumTijd(r.at), r.apparaat, r.ip && `adres ${r.ip}`, r.detail].filter(Boolean).join(" · "))}</small></span></li>`;

  function teken(melding = "") {
    const alle = check?.punten ?? [], open = alle.filter((p) => p.status !== "ok"), goed = alle.filter((p) => p.status === "ok"), dicht = check?.geblokkeerd ?? [];
    root.innerHTML = `<h2>Veiligheidscheck</h2>
      ${open.length ? `<h3 data-state="${open.length}">${BETER}</h3><ul class="checks">${open.map(punt).join("")}</ul>` : "<p data-nofold>Alles staat goed.</p>"}
      <details class="fold" data-fold="goed" data-nofold><summary>Wat goed staat<span class="fold-state">${goed.length}</span></summary><ul class="checks">${goed.map(punt).join("")}</ul></details>
      <details class="fold" data-fold="log"><summary>Wat er gebeurde</summary>${regels.length ? `<ul class="feature-list">${regels.slice(0, tonen).map(regel).join("")}</ul>${regels.length > tonen ? '<button type="button" class="ghost" id="veiligMeer">Meer laten zien</button>' : ""}` : "<p>Er is nog niets gebeurd sinds deze lijst bestaat.</p>"}</details>
      ${dicht.length ? `<details class="fold" data-fold="dicht"><summary>Geblokkeerde bezoekers<span class="fold-state">${dicht.length}</span></summary><p>Deze adressen deden te veel verkeerde pogingen. De blokkade gaat vanzelf weer weg.</p><ul class="feature-list">${dicht.slice(0, 20).map((b) => `<li><span class="grow">${esc(b.ip)}<small>Tot ${esc(datumTijd(b.tot))}</small></span></li>`).join("")}</ul><button type="button" class="ghost" id="veiligVrij">Iedereen weer toelaten</button></details>` : ""}
      <p class="form-msg" role="status">${esc(melding)}</p>`;
    if (phoneScreen()) foldSections(root, keep); else oneOpen([...root.querySelectorAll("details.fold")], keep);
    const doe = (id, f) => { const b = root.querySelector(id); if (b) b.onclick = async () => { b.disabled = true; try { await f(); } catch (e) { teken(e.message); } }; };
    doe("#veiligMeer", async () => { tonen += 20; teken(); });
    doe("[data-gezien]", async () => { await api("/api/security/gezien", { method: "POST", body: { tot: Number(root.querySelector("[data-gezien]").dataset.gezien) } }); await laad("Genoteerd. Bij iets nieuws hoor je het weer."); });
    doe("#veiligVrij", async () => { await api("/api/security/deblokkeer", { method: "POST", body: {} }); await laad("Iedereen mag weer inloggen."); });
    doe("#veiligUit", async () => {
      if (!(await overalUit(api))) return teken();
      await laad("Alle andere apparaten zijn uitgelogd."); dispatchEvent(new CustomEvent("beveiliging", { detail: "veiligheid" }));
    });
  }
  async function laad(melding) {
    const deze = ++laatste;
    try {
      const [c, l] = await Promise.all([api("/api/security/check"), api("/api/security/log")]);
      if (deze !== laatste) return;
      check = c; regels = l.regels; teken(melding);
    } catch (e) { if (deze === laatste) root.innerHTML = `<h2>Veiligheidscheck</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  addEventListener("beveiliging", (e) => { if (e.detail !== "veiligheid" && check) { keep.open = null; void laad(); } });
  return { show: (name) => { if (name === "veiligheid") { tonen = PER_PAGINA; keep.open = /\/veilig(heid)?$/.test(location.hash) ? BETER : null; if (!check) root.innerHTML = "<h2>Veiligheidscheck</h2><p>Bezig met laden…</p>"; return laad(); } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createVeiligheid, instellingen: (d, naam) => d.show(naam) };
