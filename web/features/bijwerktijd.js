import { lijst } from "./herkomst.js";
import { melding } from "./melding.js";
import { bijUpdate } from "./verloop.js";

/**
 * Wanneer je cloud zich bijwerkt (src/cluster/bijwerktijd.ts): dagen en uren, eerst even aankijken, een pauze, of één keer een eigen moment.
 * Ook: hoe lang de reserve met de nieuwe versie proefdraait voordat de hoofdserver aan de beurt is (src/cluster/proef.ts).
 * Een venster dat opent vanaf Bewaking en onderhoud en vanaf Waar draai ik. Of je cloud het eerst vraagt, kies je bij Wat je cloud zelf doet.
 */
const DAGEN = ["ma", "di", "wo", "do", "vr", "za", "zo"], VOLUIT = ["Maandag", "Dinsdag", "Woensdag", "Donderdag", "Vrijdag", "Zaterdag", "Zondag"];
const WACHT = { 0: "Niet, meteen als hij er is", 1: "1 dag", 3: "3 dagen", 7: "1 week", 14: "2 weken" };
const PAUZE = { 0: "Geen pauze", 7: "1 week", 14: "2 weken", 28: "4 weken" };
const PROEF = { 0: "Niet, meteen verder", 10: "10 minuten", 60: "1 uur", 1440: "1 dag" };
const RUST = { 1: "1 minuut", 5: "5 minuten", 15: "15 minuten" }, ALLEEN = { 30: "30 minuten", 120: "2 uur", 720: "12 uur", 1440: "1 dag" };
const ELKE = { 30: "Hooguit eens per maand", 7: "Hooguit eens per week", 3: "Hooguit eens per 3 dagen" };
const DAG = 86400_000;
/** De keuzes zoals herkomst.js ze noemt (alsKeuzes in src/cluster/bijwerktijd.ts). */
const alsKeuzes = (p, w) => ({ "update.tijd": `${p.dagen.join("")} ${w.join("-")}`, "update.wacht": p.wacht, "update.dringend": p.dringend, "update.extra": p.extra, "update.extraElke": p.extraElke, "update.proef": p.proef, "update.rust": p.rust, "update.alleen": p.alleen });
/** LEEG in src/cluster/bijwerktijd.ts. */
const STANDAARD = { dagen: [1, 2, 3, 4, 5, 6, 7], wacht: 0, dringend: true, extra: "", extraElke: 7, proef: 0, rust: 1, alleen: 30 };
const moment = (t) => new Date(t).toLocaleString("nl-NL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const twee = (n) => String(n).padStart(2, "0");
/** Voor een invulveld met datum en tijd, in de tijd van dit toestel. */
const lokaal = (t) => { const d = new Date(t); return `${d.getFullYear()}-${twee(d.getMonth() + 1)}-${twee(d.getDate())}T${twee(d.getHours())}:${twee(d.getMinutes())}`; };

function maak({ api, esc }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "bijwerktijdDlg"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });

  /** Eén regel die zegt wat er nu is gekozen. */
  function zegt(u) {
    const p = u?.plan; if (!p) return "";
    if (p.keer > Date.now()) return `Versie ${u.available ?? ""} komt ${moment(p.keer)}`.replace("  ", " ");
    if (p.pauze > Date.now()) return `Gepauzeerd tot ${moment(p.pauze)}`;
    const altijd = u.window[1] - u.window[0] >= 24, elke = p.dagen.length === 7;
    const wanneer = altijd && elke ? "Meteen, dag en nacht" : altijd ? `Op ${p.dagen.map((d) => DAGEN[d - 1]).join(", ")}` : elke ? `Elke dag tussen ${u.window[0]}:00 en ${u.window[1]}:00` : `Op ${p.dagen.map((d) => DAGEN[d - 1]).join(", ")} tussen ${u.window[0]}:00 en ${u.window[1]}:00`;
    return p.wacht ? `${wanneer}. Eerst aankijken: ${WACHT[p.wacht]}` : wanneer;
  }
  const opties = (o, nu) => Object.entries(o).map(([k, naam]) => `<option value="${k}" ${k === String(nu) ? "selected" : ""}>${naam}</option>`).join("");
  const uren = (van, tot, nu) => Array.from({ length: tot - van + 1 }, (_, i) => van + i).map((h) => `<option value="${h}" ${h === nu ? "selected" : ""}>${h}:00</option>`).join("");

  const zegtVangnet = (k) => [k.extra === "zelfde" ? "een extra server in hetzelfde datacenter" : k.extra === "ander" ? "een extra server bij een andere cloud" : "je eigen servers", k.proef ? `${PROEF[k.proef]} proefdraaien` : "niet proefdraaien"].join(", ");
  /** Waar de extra server kan komen, met wat het ongeveer kost. Wat hier niet kan, is niet te kiezen. */
  function extraOpties(u) {
    const x = u.extra ?? {}, kost = x.kost ? `, ongeveer ${Math.max(1, Math.ceil(x.kost * 100))} cent per keer` : "";
    const regel = (k, naam, plek) => `<option value="${k}" ${u.plan.extra === k ? "selected" : ""} ${k && !plek ? "disabled" : ""}>${naam}${plek ? ` (${esc(plek)}${kost})` : k ? " (kan nu niet)" : ""}</option>`;
    return regel("", "Geen, op je eigen servers") + regel("zelfde", "In hetzelfde datacenter", x.zelfde) + regel("ander", "Bij een andere cloud", x.ander);
  }

  async function open(klaar = () => {}) {
    let u, c;
    try { c = await api("/api/cluster/status"); u = c.update; } catch (e) { return melding(e.message); }
    if (!u?.plan) return melding("Dit kan zodra je cloud de nieuwste versie draait.");
    const p = u.plan, nu = Date.now(), altijd = u.window[1] - u.window[0] >= 24, pauze = p.pauze > nu, keer = p.keer > nu;
    const past = u.past && (u.past.proef !== p.proef || u.past.extra !== p.extra || u.past.wacht !== p.wacht || u.past.rust !== p.rust || u.past.alleen !== p.alleen) && (!u.past.extra || u.extra?.[u.past.extra]);
    const leidt = (c.nodes ?? []).find((n) => n.id === u.hoofd) ?? (c.nodes ?? []).find((n) => n.isLeader);
    const servers = (c.nodes ?? []).filter((n) => n.status === "ready").map((n) => ({ naam: n.place || n.id, soort: n.kind, hoofd: n === leidt }));
    dialog.innerHTML = `<form><h3>Wanneer bijwerken</h3>
      <label>Wanneer<select name="hoe"><option value="meteen">Meteen, dag en nacht</option><option value="tijd" ${altijd && p.dagen.length === 7 ? "" : "selected"}>Op vaste dagen en tijden</option></select></label>
      <div data-tijd><div class="dagkeuze" role="group" aria-label="Dagen">${DAGEN.map((d, i) => `<label title="${VOLUIT[i]}"><input type="checkbox" name="dag" value="${i + 1}" aria-label="${VOLUIT[i]}" ${p.dagen.includes(i + 1) ? "checked" : ""}><span>${d}</span></label>`).join("")}</div>
        <div class="tijdkeuze"><label>Van<select name="van">${uren(0, 23, altijd ? 3 : u.window[0])}</select></label><label>Tot<select name="tot">${uren(1, 24, altijd ? 5 : u.window[1] || 24)}</select></label></div></div>
      <label>Eerst even aankijken<select name="wacht">${opties(WACHT, p.wacht)}</select></label>
      ${p.proef === undefined ? "" : `<details class="fold" data-vangnet><summary>Vangnet</summary>
        ${past ? `<p class="muted">Bij je profiel past: ${zegtVangnet(u.past)}. De extra server gaat niet vanzelf aan. <button type="button" class="ghost" data-past>Neem over</button></p>` : ""}
        <label>Extra server tijdens het bijwerken<select name="extra">${extraOpties(u)}</select><small class="muted">Die krijgt de nieuwe versie, neemt het over en verdwijnt daarna weer.</small></label>
        ${p.extraElke === undefined ? "" : `<label data-elke>Hoe vaak<select name="extraElke">${opties(ELKE, p.extraElke)}</select><small class="muted">Andere updates gaan op je eigen servers.</small></label>`}
        <label>Eerst proefdraaien<select name="proef">${opties(PROEF, p.proef)}</select><small class="muted">De reserve of extra server leidt dan eerst een tijd met de nieuwe versie. Je hoofdserver wacht zo lang als vangnet.</small></label></details>`}
      ${p.rust === undefined ? "" : `<details class="fold"><summary>Wachttijden</summary><label>Na elke server kijken of alles goed gaat<select name="rust">${opties(RUST, p.rust)}</select></label>
        <label>Wachten op een server die niet antwoordt<select name="alleen">${opties(ALLEEN, p.alleen)}</select><small class="muted">Daarna gaat de update zonder hem verder, na een back-up.</small></label></details>`}
      <label>Pauze<select name="pauze">${pauze ? `<option value="blijft" selected>Tot ${esc(moment(p.pauze))}</option>` : ""}${opties(PAUZE, pauze ? "" : 0)}</select></label>
      <label class="check"><input type="checkbox" name="dringend" ${p.dringend ? "checked" : ""}><span>Dringende herstelversies meteen<small class="muted" style="display:block">Als er een lek of ernstige fout in jouw versie zit.</small></span></label>
      ${u.available ? `<details class="fold" ${keer ? "open" : ""}><summary>Versie ${esc(u.available)} op een eigen moment</summary><label>Datum en tijd<input type="datetime-local" name="keer" min="${lokaal(nu)}" max="${lokaal(nu + 30 * DAG)}" value="${keer ? lokaal(p.keer) : ""}"></label><p class="muted">Dit gaat één keer voor je andere keuzes. Laat leeg om het niet te gebruiken.</p></details>` : ""}
      ${p.rust === undefined ? "" : `${servers.length ? `<details class="fold"><summary>Zo gaat een update bij jou</summary><div data-verloop></div></details>` : ""}
      <details class="fold"><summary>Wie koos wat</summary>${lijst(esc, u.herkomst, alsKeuzes(p, u.window), alsKeuzes(STANDAARD, [0, 24]))}<button type="button" class="ghost" data-standaard>Alles naar standaard</button></details>`}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`;
    const form = dialog.querySelector("form"), f = form.elements, bij = () => { form.querySelector("[data-tijd]").hidden = f.hoe.value !== "tijd"; form.querySelector(".error").textContent = "";
      const elke = form.querySelector("[data-elke]"), verloop = form.querySelector("[data-verloop]"); if (elke) elke.hidden = !f.extra.value;
      if (verloop) verloop.innerHTML = bijUpdate(esc, servers, { extra: f.extra.value, proef: Number(f.proef.value), rust: Number(f.rust.value) }, !!u.hoofd); };
    form.onchange = bij; bij();
    form.querySelector("[data-past]")?.addEventListener("click", (e) => { f.wacht.value = String(u.past.wacht ?? f.wacht.value); f.proef.value = String(u.past.proef); if (f.rust) f.rust.value = String(u.past.rust ?? f.rust.value); if (f.alleen) f.alleen.value = String(u.past.alleen ?? f.alleen.value); f.extra.value = u.past.extra; e.target.closest("p").remove(); bij(); });
    // Alleen invullen: er verandert pas iets bij Opslaan.
    form.querySelector("[data-standaard]")?.addEventListener("click", () => {
      f.hoe.value = "meteen"; for (const x of form.querySelectorAll("[name=dag]")) x.checked = true;
      for (const k of ["wacht", "proef", "extra", "extraElke", "rust", "alleen"]) f[k].value = String(STANDAARD[k]);
      f.dringend.checked = true; bij(); melding("Alles staat op de standaard. Kies Opslaan om het te bewaren.");
    });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fout = form.querySelector(".error"), knop = form.querySelector("button.primary"), tijd = f.hoe.value === "tijd"; fout.textContent = "";
      const dagen = tijd ? [...form.querySelectorAll("[name=dag]:checked")].map((x) => Number(x.value)) : [1, 2, 3, 4, 5, 6, 7];
      if (!dagen.length) { fout.textContent = "Kies minstens één dag."; return; }
      if (tijd && f.van.value === f.tot.value) { fout.textContent = "Kies twee verschillende tijden."; return; }
      const plan = { dagen, wacht: Number(f.wacht.value), dringend: f.dringend.checked, ...(f.proef ? { proef: Number(f.proef.value), extra: f.extra.value } : {}), ...(f.rust ? { extraElke: Number(f.extraElke.value), rust: Number(f.rust.value), alleen: Number(f.alleen.value) } : {}) };
      if (f.pauze.value !== "blijft") plan.pauze = Number(f.pauze.value) ? Date.now() + Number(f.pauze.value) * DAG : 0;
      // Alleen meesturen wat veranderde: een moment dat net voorbij is, zou anders het opslaan tegenhouden.
      const was = keer ? lokaal(p.keer) : ""; if (f.keer && f.keer.value !== was) plan.keer = f.keer.value ? new Date(f.keer.value).getTime() : 0;
      knop.disabled = true;
      try { const r = await api("/api/cluster/update", { method: "POST", body: { window: tijd ? `${f.van.value}-${f.tot.value}` : "0-24", plan } }); dialog.close(); melding("Opgeslagen."); klaar(r.update); }
      catch (err) { fout.textContent = err.message; } finally { knop.disabled = false; }
    };
    dialog.showModal();
  }
  /** Wat er met de versie gebeurt die klaarstaat, voor de regel bij Software. */
  const komt = (u) => (u.komt ? (u.komt.om - Date.now() < 10 * 60_000 ? `Versie ${u.komt.version} wordt binnen een paar minuten geïnstalleerd.` : `Versie ${u.komt.version} komt vanzelf ${moment(u.komt.om)}.`) : "");
  /** Wat er bij Software staat als er een versie proefdraait of dat net misging, anders null. */
  function proef(u) {
    const p = u.running?.proef;
    if (p) return `Versie <b>${esc(u.running.version)}</b> draait proef op ${esc(p.op)}, tot ${esc(moment(p.tot))}. ${esc(p.van)} staat klaar met de vorige versie. <span class="row-actions"><button type="button" class="ghost" data-proef="door">Nu afronden</button><button type="button" class="ghost" data-proef="terug">Vorige versie terug</button></span>`;
    if (u.failed?.proef && !u.running) return `<span class="error">Het proefdraaien van versie ${esc(u.failed.version)} is gestopt: ${esc(u.failed.error)}.</span> Je cloud draait gewoon door op de vorige versie.`;
    return null;
  }
  document.addEventListener("click", async (e) => {
    const knop = e.target.closest?.("[data-proef]"); if (!knop) return;
    const terug = knop.dataset.proef === "terug";
    if (terug && !confirm("Terug naar de vorige versie?\n\nJe gegevens blijven staan. Je cloud is een paar tellen niet te gebruiken.")) return;
    knop.disabled = true;
    try { await api("/api/cluster/proef", { method: "POST", body: { keuze: knop.dataset.proef } }); melding(terug ? "Je cloud gaat terug naar de vorige versie." : "De hoofdserver wordt nu ook bijgewerkt."); }
    catch (err) { melding(err.message); knop.disabled = false; }
  });
  return { open, zegt, komt, proef };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
