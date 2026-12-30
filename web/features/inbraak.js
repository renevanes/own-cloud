/**
 * Bij een inbraak: wat je dan doet. Begon je cloud daarna opnieuw met nieuwe sleutels (src/nainbraak), dan staat hier wat je zelf nog vervangt: alles wat
 * ook buiten je cloud geldt. Wat de cloud zelf kan zien, verdwijnt vanzelf van de lijst.
 */
import { oneOpen } from "./fold.js";

/** Het icoon bij elk punt (src/nainbraak/index.ts). */
const TEKEN = { mensen: "personen", tweestap: "vingerafdruk", aanbieder: "sleutel", domein: "wereld", handtekening: "handtekening", postvakken: "mail", koppelingen: "stekker", apps: "pakket", seintjes: "bel", webtaken: "extern", inloggen: "inloggen", clouds: "wolk", kluis: "slot", links: "link", datalek: "let-op" };

export function createInbraak({ api, esc, section, houdBij }) {
  const root = section("inbraak", "Bij een inbraak"), keep = {};
  let was = "";

  const plan = () => `<p>Denk je dat er iemand in je cloud zit? Doe dan dit.</p>
    <ol class="files-stappen"><li>Zet je servers uit op de website van je aanbieder. Gooi ze niet weg.</li><li>Open Beheer in de app of op je computer, en kies Er is ingebroken.</li><li>Kies een moment van voor de inbraak, en laat Alles nieuw staan.</li></ol>
    <p>Je cloud begint dan op een andere plek, zoals hij toen was en met nieuwe sleutels. Daarna staat hier wat je nog doet.</p>
    <p class="muted">Alleen een telefoon of wachtwoord kwijt? Dan is <a href="#instellingen/veiligheid">overal uitloggen</a> genoeg.</p>`;
  const punt = (p) => `<details class="fold" data-fold="${esc(p.id)}"><summary data-teken="${TEKEN[p.id] ?? "let-op"}">${esc(p.titel)}</summary><p>${esc(p.uitleg)}</p><p class="row-actions">${p.naar ? `<a class="ghost" href="${esc(p.naar)}">Openen</a> ` : ""}${p.vanzelf ? "" : `<button type="button" class="ghost" data-id="${esc(p.id)}" data-gedaan="${p.gedaan ? "" : "1"}">${p.gedaan ? "Toch nog niet" : "Dit is gedaan"}</button>`}</p></details>`;

  function teken(s, melding = "") {
    const open = s.punten.filter((p) => !p.gedaan), klaar = s.punten.filter((p) => p.gedaan);
    was = JSON.stringify(s);
    root.innerHTML = `<h2>Bij een inbraak</h2>${!s.at ? plan() : `<p>Je cloud begon opnieuw op ${new Date(s.at).toLocaleDateString("nl-NL", { day: "numeric", month: "long" })}. Iedereen is uitgelogd, en oude wachtwoorden werken niet meer.</p>
      ${open.length ? `<p>${open.length === 1 ? "Eén ding doe je nog zelf." : `Deze ${open.length} dingen doe je nog zelf.`}</p><div data-open>${open.map(punt).join("")}</div>` : `<p>Alles is gedaan.</p><p><button type="button" class="primary" data-klaar>Lijst afsluiten</button></p>`}
      ${klaar.length ? `<details class="fold" data-fold="gedaan"><summary data-teken="vink">Gedaan<span class="fold-state">${klaar.length}</span></summary><ul class="feature-list">${klaar.map((p) => `<li><span class="grow">${esc(p.titel)}</span>${p.vanzelf ? "" : `<button type="button" class="ghost" data-id="${esc(p.id)}" data-gedaan="">Toch nog niet</button>`}</li>`).join("")}</ul></details>` : ""}`}
      <p class="form-msg" role="status">${esc(melding)}</p>`;
    oneOpen([...root.querySelectorAll("details.fold")], keep);
    const doe = (b, vraag) => { b.onclick = async () => { b.disabled = true; try { teken(await vraag()); } catch (e) { teken(s, e.message); } }; };
    root.querySelectorAll("[data-id]").forEach((b) => doe(b, () => api("/api/inbraak", { method: "PUT", body: { id: b.dataset.id, gedaan: !!b.dataset.gedaan } })));
    const af = root.querySelector("[data-klaar]"); if (af) doe(af, () => api("/api/inbraak", { method: "DELETE" }));
  }
  async function render() {
    try { teken(await api("/api/inbraak")); } catch (e) { root.innerHTML = `<h2>Bij een inbraak</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  houdBij("inbraak", async (zelf) => { const s = await api("/api/inbraak"); if (zelf || JSON.stringify(s) !== was) teken(s); return false; });
  return { show: (naam) => (naam === "inbraak" ? render() : undefined) };
}

export const onderdeel = { maak: createInbraak, instellingen: (deel, naam) => deel.show(naam) };
