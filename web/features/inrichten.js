/**
 * Je werkomgeving instellen (src/inrichten): de belangrijkste keuzes op een rij, met wat er nu geldt. Een keuze met een paar
 * mogelijkheden maak je hier; de rest opent het gewone scherm. Wat een laag hierboven vastzette staat er alleen om te weten.
 */
import { icoon } from "/shared/iconen.js";
import { foldSections, phoneScreen } from "./fold.js";
import { melding } from "./melding.js";

const DEEL = { mij: "Voor jezelf", cloud: "Voor iedereen in je cloud", groep: "Voor je groep" };
const DOOR = { dienst: "Bepaald door je aanbieder", cloud: "Bepaald door de eigenaar van de cloud", groep: "Bepaald door een groep waar je in zit" };

function maak({ api, esc, section }, delen) {
  const root = section("inrichten", "Werkomgeving"), pad = "/api/inrichten", fold = { open: DEEL.mij };
  let stappen = null;

  const zin = (s) => [s.groep, s.nu ?? (s.stand === "open" ? s.uitleg : "Bekeken")].filter(Boolean).join(": ");
  /** Een scherm van Instellingen, of je apps bij Meer. */
  const adres = (naar) => esc(naar === "meer" ? "#meer" : `#instellingen/${naar}`);
  const af = (s) => s.stand === "klaar" && !s.uit;
  function rij(s) {
    const vast = s.stand === "vast", in_ = `<span class="tegel${af(s) ? " klaar" : ""}">${icoon(af(s) ? "vink" : vast ? "slot" : s.icoon)}</span><span class="grow">${esc(s.titel)}<small>${esc(zin(s))}</small>${vast ? `<small>${DOOR[s.door]}</small>` : ""}</span>`;
    return `<li data-stap="${esc(s.id)}" data-stand="${s.stand}">${vast ? `<div class="meer-row">${in_}</div>` : s.keuzes ? `<button type="button" class="meer-row" data-kies>${in_}${icoon("rechts", "chev")}</button>` : `<a class="meer-row" href="${adres(s.naar)}" data-naar>${in_}${icoon("rechts", "chev")}</a>`}</li>`;
  }
  function teken() {
    const vast = stappen.filter((s) => s.stand === "vast"), kan = stappen.filter((s) => s.stand !== "vast"), klaar = kan.filter((s) => s.stand === "klaar").length;
    const stand = (l) => { const n = l.filter((s) => s.stand === "open").length; return n ? `${n} open` : ""; };
    const lijst = (kop, l) => (l.length ? `<h3 data-state="${stand(l)}">${kop}</h3><ul class="meer-group">${l.map(rij).join("")}</ul>` : "");
    root.innerHTML = `<h2>Werkomgeving</h2>
      <p class="muted">${klaar === kan.length ? "Alles is ingesteld. Aanpassen kan altijd." : "Alles is al ingevuld. Pas aan wat je anders wilt."}</p>
      ${kan.length ? `<div class="stel-stand"><progress max="${kan.length}" value="${klaar}" aria-label="Hoe ver je bent"></progress><span>${klaar} van ${kan.length}</span></div>` : ""}
      ${Object.entries(DEEL).map(([waar, kop]) => lijst(kop, kan.filter((s) => s.waar === waar))).join("")}
      ${lijst("Voor je geregeld", vast)}
      ${klaar < kan.length ? `<p class="row-actions" data-nofold><button type="button" class="ghost" data-goed>De rest is goed zo</button></p>` : ""}`;
    // Een korte lijst past op één scherm; een lange klapt op de telefoon in.
    if (phoneScreen() && stappen.length > 6) foldSections(root, fold);
  }
  async function zet(body) {
    const r = await api(pad, { method: "PUT", body });
    stappen = r.stappen; delen.indeling.zet(r.indeling); delen.thema.zet(r.thema); teken();
    if (body.id === "rust") window.EigenPhone?.meldingenChanged?.();
  }

  function kies(s) {
    const d = document.createElement("dialog"); d.className = "dlg"; document.body.append(d); d.onclose = () => d.remove();
    d.innerHTML = `<form><h3>${esc(s.titel)}</h3><p class="muted">${esc(s.uitleg)}</p>
      ${s.keuzes.map((k, i) => `<label class="check"><input type="radio" name="keuze" value="${i}" ${k.id === s.gekozen ? "checked" : ""} required><span>${esc(k.naam)}</span></label>`).join("")}
      ${s.naar ? `<p><a class="stel-meer" href="${adres(s.naar)}" data-meer>Meer hierover instellen</a></p>` : ""}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button class="primary">Opslaan</button></div></form>`;
    const form = d.querySelector("form"), knop = d.querySelector(".primary");
    d.querySelector("[data-dicht]").onclick = () => d.close();
    d.querySelector("[data-meer]")?.addEventListener("click", () => d.close());
    form.onsubmit = async (e) => {
      e.preventDefault(); knop.disabled = true;
      try { await zet({ id: s.id, waarde: s.keuzes[Number(form.elements.keuze.value)].id }); d.close(); } catch (err) { knop.disabled = false; d.querySelector(".error").textContent = err.message; }
    };
    d.showModal();
  }

  root.addEventListener("click", async (e) => {
    const s = stappen?.find((x) => x.id === e.target.closest("[data-stap]")?.dataset.stap);
    if (s && e.target.closest("[data-kies]")) return kies(s);
    // Wie een scherm bekeek, heeft die keuze gezien. Lukt het bewaren niet, dan blijft hij gewoon open staan.
    if (s && e.target.closest("[data-naar]")) { if (s.stand === "open") api(pad, { method: "PUT", body: { id: s.id } }).catch(() => {}); return; }
    const goed = e.target.closest("[data-goed]"); if (!goed) return;
    goed.disabled = true;
    try { await zet({}); } catch (err) { goed.disabled = false; melding(err.message); }
  });
  return { async show() {
    if (!stappen) root.innerHTML = "<h2>Werkomgeving</h2><p>Bezig met laden…</p>";
    try { stappen = (await api(pad)).stappen; teken(); } catch (err) { root.innerHTML = `<h2>Werkomgeving</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "inrichten") d.show(); } };
