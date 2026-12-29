import { kies } from "/shared/gedrag.js";
import { icoon } from "/shared/iconen.js";
import { foldSections } from "./fold.js";

const getal = (n) => n.toLocaleString("nl-NL"), gb = (n) => n.toLocaleString("nl-NL", { maximumFractionDigits: 1 });

/** Virusscanner (src/virus): hoe je cloud bijlagen en bestanden nakijkt, wat er op slot staat, en alles een keer nakijken. Alleen voor de eigenaar. */
function maak({ api, esc, section, houdBij }) {
  const root = section("virusscanner", "Virusscanner"), fold = {}; let d = null, fout = "";
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" }), moment = (ms) => new Date(ms).toLocaleString("nl-NL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  /** Wat er nu gebeurt, in gewone taal. */
  function stand() {
    if (d.hoe === "uit") return "De virusscanner staat uit. Alles wat binnenkomt gaat gewoon open.";
    const licht = "Je cloud doet nu de lichte controle: die herkent programma's die zich voordoen als een document, maar geen gewone virussen.";
    if (d.hoe === "licht") return licht;
    if (d.kanNiet === "geheugen") return `${licht} De volledige scanner heeft een server met ${gb(d.nodig)} GB geheugen nodig, en deze heeft ${gb(d.geheugen)} GB. Neem je een grotere server, dan gaat hij vanzelf aan.`;
    if (d.kanNiet) return `${licht} De volledige scanner zit niet in deze server.`;
    if (!d.lijst) return d.lijstFout ? `${licht} De lijst met virussen ophalen lukte niet. Je cloud probeert het over een uur weer.` : `${licht} De lijst met virussen wordt nu opgehaald.`;
    return `ClamAV kijkt alles na wat binnenkomt. De lijst met virussen is van ${moment(d.lijst)}.${d.lijstFout ? " Een nieuwere ophalen lukte net niet." : ""}`;
  }
  const bezig = () => [d.nog ? (d.nog === 1 ? "Nog 1 bestand na te kijken." : `Nog ${getal(d.nog)} bestanden na te kijken.`) : "", d.nog && d.wacht ? "Dat wacht nu even op geheugen of op de lijst." : "",
    d.alles && !d.alles.klaar ? `Alles nakijken loopt: ${getal(d.alles.gezien)} gedaan.` : d.alles ? `Alles is nagekeken op ${dag(d.alles.klaar)}.` : ""].filter(Boolean).join(" ");
  function rij(v) {
    const wat = v.soort === "nep" ? "Een programma dat zich voordoet als een document" : v.virus ? `Virus: ${esc(v.virus)}` : "Virus";
    const plek = [v.naam ? (v.mail ? `<a href="#mail/${v.mail}">In je mail</a>` : "In je bestanden") : "", v.bij.length ? `Bij ${esc(v.bij.join(", "))}` : ""].filter(Boolean).join(". ");
    return `<li><span class="grow"><b>${esc(v.naam ?? "Een bestand van een ander")}</b><small>${wat}, ${dag(v.at)}</small><small>${plek}${v.vrij ? ". Van het slot gehaald" : ""}</small></span><button type="button" class="ghost" data-vrij="${esc(v.id)}" data-doe="${v.vrij ? "nee" : "ja"}">${v.vrij ? "Weer op slot" : "Slot eraf"}</button></li>`;
  }
  function teken(tekst = "") {
    const kop = "<h2>Virusscanner</h2>";
    if (!d) { root.innerHTML = `${kop}<p class="error" role="alert">${esc(fout)}</p>`; return; }
    root.innerHTML = `${kop}<p role="status" data-nofold>${stand()} ${bezig()}</p><p class="form-msg ok" data-klaar data-nofold>${esc(tekst)}</p>
      <h3 data-state="${getal(d.vondsten.filter((v) => !v.vrij).length)}">Op slot</h3>${d.vondsten.length ? `<p class="muted">Niemand kan deze bestanden openen, bewaren of doorsturen. Weggooien kan gewoon.</p><ul class="feature-list">${d.vondsten.slice(0, 20).map(rij).join("")}</ul>` : "<p class=\"muted\">Er staat niets op slot.</p>"}
      <h3>Instellen</h3><div class="form">${kies("hoe", "Nakijken", [["vanzelf", "Zo goed als je server kan"], ["licht", "Alleen de lichte controle"], ["uit", "Uit"]], "De volledige scanner gebruikt ruim 1 GB geheugen zolang hij bezig is.")}</div>
      <p><button type="button" class="ghost" data-alles ${d.hoe === "uit" || d.alles && !d.alles.klaar ? "disabled" : ""}>Alles een keer nakijken</button></p>
      <h3>Zo werkt het</h3><ul class="muted">
        <li>Je cloud kijkt naar bijlagen in mail, bestanden die iemand je met een link stuurt en wat je zelf in Bestanden zet. Er gaat nooit een bestand naar een ander.</li>
        <li>Zit er een virus in, dan gaat het bestand op slot. Mail van een onbekende gaat dan ook naar Spam.</li>
        <li>Bij een programma, een zipbestand met een wachtwoord of een document met macro's staat een waarschuwing. Openen kan dan gewoon.</li>
        <li>Een nieuw bestand gaat meteen open. De volledige scanner is er meestal binnen een paar minuten mee klaar.</li>
        <li>In je kluis kan je cloud niet kijken. Foto's, films en bestanden groter dan 200 MB slaat de volledige scanner over.</li></ul>
      <p class="error" role="alert"></p>`;
    root.querySelector("select[name=hoe]").value = d.hoe;
    foldSections(root, fold);
  }
  async function laad() { try { d = await api("/api/virusscanner"); fout = ""; } catch (err) { d = null; fout = err.message; } }
  const klaar = async (tekst) => { await laad(); teken(tekst); };
  const mis = (err) => { const p = root.querySelector(".error"); if (p) p.textContent = err.message; };
  root.addEventListener("change", async (e) => { if (e.target.name !== "hoe") return; try { await api("/api/virusscanner", { method: "PUT", body: { hoe: e.target.value } }); await klaar("Opgeslagen."); } catch (err) { teken(); mis(err); } });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-alles],[data-vrij]"); if (!b) return;
    const eraf = b.dataset.doe === "ja";
    if (eraf && !confirm("Weet je zeker dat dit bestand veilig is? Iedereen die het heeft, kan het daarna openen.")) return;
    b.disabled = true;
    try {
      if (b.dataset.vrij) await api(`/api/virusscanner/${b.dataset.vrij}/vrij`, { method: "POST", body: { vrij: eraf } }); else await api("/api/virusscanner/alles", { method: "POST", body: {} });
      await klaar(b.dataset.vrij ? (eraf ? "Het slot is eraf." : "Het staat weer op slot.") : "Je cloud kijkt alles na. Dat gaat op de achtergrond.");
    } catch (err) { b.disabled = false; mis(err); }
  });
  houdBij("virusscanner", async () => {
    await laad(); const p = root.querySelector("[role=status]"); if (!d) return false; if (p) p.textContent = `${stand()} ${bezig()}`;
    return d.nog > 0 || (!!d.alles && !d.alles.klaar) || (d.hoe === "vanzelf" && !d.kanNiet && !d.lijst);
  });

  return {
    toon: async () => { await laad(); teken(); },
    /** Onder een bijlage of in een venster: waarom iets op slot staat of waarom je moet opletten. */
    zin: (v, naam) => (v ? `<p class="note viruszin">${icoon(v.slot ? "slot" : "spam", "klein")} ${naam ? `<b>${esc(naam)}</b>: ` : ""}${esc(v.zin)}</p>` : ""),
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "virusscanner") return d.toon(); } };
