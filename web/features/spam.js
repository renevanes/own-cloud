import { JA_NEE, kies } from "/shared/gedrag.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

const getal = (n) => n.toLocaleString("nl-NL");
/**
 * Spam en nepmail (src/mail/spam): het filter instellen, bij een bericht laten zien waarom het in Spam staat, links uitzetten die ergens anders heen
 * gaan dan er staat, en nepmail melden.
 */
function maak({ api, esc, section, me, lijst }, delen) {
  const root = section("spam", "Spam en nepmail"), fold = {}; let s = null, nep = [], vak = null, fout = "";
  const pad = (p) => (vak && vak !== delen.postvakken.eigen() ? delen.postvakken.metPostvak(p, vak) : p);

  // ───────── Het scherm ─────────

  async function laad() {
    try { [s, { lijst: nep }] = await Promise.all([api(pad("/api/mail/spamfilter")), api("/api/mail/nepmail")]); fout = ""; }
    catch (err) { s = null; fout = err.message; }
  }
  function stand() {
    if (!s.aan) return "Het filter staat uit. Alleen wat je zelf bij Mailregels koos en een valse afzender gaan nog naar Spam.";
    const nog = [s.goed < s.nodig.goed ? `${getal(s.nodig.goed)} goede berichten` : "", s.spamGeleerd < s.nodig.spam ? `${getal(s.nodig.spam)} keer spam` : ""].filter(Boolean).join(" en ");
    if (nog) return `Het filter leert nog. Het kent ${getal(s.goed)} goede berichten en ${getal(s.spamGeleerd)} keer spam. Vanaf ${nog} telt mee wat het van jou leerde.`;
    const weg = s.weg === 1 ? "Het bracht de laatste 30 dagen 1 bericht naar Spam." : `Het bracht de laatste 30 dagen ${getal(s.weg)} berichten naar Spam.`;
    return `Het filter leerde van ${getal(s.goed)} goede berichten en ${getal(s.spamGeleerd)} keer spam. ${weg}${s.terug ? ` Jij haalde er ${getal(s.terug)} terug.` : ""}`;
  }
  const datum = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  function teken(tekst = "") {
    const kop = "<h2>Spam en nepmail</h2>";
    if (!s) { root.innerHTML = `${kop}<p class="error" role="alert">${esc(fout)}</p>`; return; }
    const eigenaar = me().owner, vakken = delen.postvakken.meer() ? delen.postvakken.alle() : [];
    root.innerHTML = `${kop}<p class="muted">Je cloud leert van jou wat spam is. Dat gebeurt hier, er gaat geen mail naar een ander.</p>
      ${vakken.length > 1 ? `<label class="form" data-nofold>Postvak<select data-vak>${vakken.map((id) => `<option value="${id}" ${id === (vak ?? delen.postvakken.eigen()) ? "selected" : ""}>${esc(delen.postvakken.naam(id))}</option>`).join("")}</select></label>` : ""}
      <p role="status" data-nofold>${stand()}</p><p class="form-msg ok" data-klaar data-nofold>${esc(tekst)}</p>
      <h3>Instellen</h3><div class="form">
        ${kies("aan", "Spamfilter", [["ja", "Aan"], ["nee", "Uit"]])}
        ${kies("streng", "Hoe streng", [["voorzichtig", "Voorzichtig"], ["gewoon", "Gewoon"], ["streng", "Streng"]], "Strenger vangt meer spam, maar er belandt ook vaker een goede mail in Spam.")}
        ${kies("opgehaald", "Mail uit Gmail, Outlook en andere postvakken", [["duidelijk", "Alleen wat overduidelijk spam is"], ["gelijk", "Net zo streng"], ["nee", "Niet nakijken"]], "Die mail ging daar al langs een filter.")}
        ${kies("links", "Verdachte links uitzetten", JA_NEE, "Je kunt ze per mail toch weer aanzetten.")}</div>
      <h3>Zo werkt het</h3><ul class="muted">
        <li>Tik bij spam op Spam, en bij een goede mail in Spam op Geen spam. Daar leert het filter van. Verplaatsen in Outlook of een ander mailprogramma telt ook.</li>
        <li>Wat je leest en bewaart telt na twee dagen als goede mail.</li>
        <li>Mail van je contacten, van mensen aan wie je schreef en antwoorden op jouw mail brengt het filter nooit naar Spam. Doet een ander zich voor als zo iemand, dan wel.</li>
        <li>Bij een mail in Spam staat waarom hij daar staat.</li>
        <li>Je cloud onthoudt geen teksten, alleen hoe vaak iets voorkwam.</li></ul>
      <p><button type="button" class="ghost" data-opnieuw>Opnieuw beginnen met leren</button></p>
      <h3>Gemelde nepmail</h3><p>${eigenaar ? "Meldt iemand in je cloud nepmail, dan staat die hier: van wie en waar de links heen gaan, niet de tekst." : "Dit heb jij gemeld. De eigenaar van je cloud ziet het ook, maar niet de tekst."} Wie een mail met dezelfde link krijgt, wordt gewaarschuwd.</p>
      ${nep.length ? `<ul class="feature-list">${nep.slice(0, 20).map((r) => `<li><span class="grow"><b>${esc(r.onderwerp || "(geen onderwerp)")}</b><small>${esc(r.adres)}, ${datum(r.at)}${r.door ? `, gemeld door ${esc(r.door)}` : ""}</small>${r.hosts.length ? `<small>Links naar ${esc(r.hosts.slice(0, 4).join(", "))}</small>` : ""}</span><button type="button" class="ghost" data-toch="${esc(r.id)}" aria-label="${esc(`Toch geen nepmail: ${r.onderwerp || r.adres}`)}">Weghalen</button></li>`).join("")}</ul>` : `<p class="muted">Er is nog niets gemeld.</p>`}
      <p class="error" role="alert"></p>`;
    for (const el of root.querySelectorAll("select[name]")) el.value = typeof s[el.name] === "boolean" ? (s[el.name] ? "ja" : "nee") : s[el.name];
    foldSections(root, fold);
  }
  root.addEventListener("change", async (e) => {
    if ("vak" in e.target.dataset) { vak = Number(e.target.value); await laad(); return teken(); }
    const { name, value } = e.target; if (!name) return;
    try { const r = await api(pad("/api/mail/spamfilter"), { method: "PUT", body: { [name]: value === "ja" ? true : value === "nee" && name !== "opgehaald" ? false : value } }); Object.assign(s, r); root.querySelector("[role=status]").textContent = stand(); root.querySelector("[data-klaar]").textContent = "Opgeslagen."; }
    catch (err) { teken(); root.querySelector(".error").textContent = err.message; }
  });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-opnieuw],[data-toch]"); if (!b) return;
    if ("opnieuw" in b.dataset && !confirm("Alles vergeten wat het filter van je leerde? Het begint daarna opnieuw met de mail die je nu hebt.")) return;
    b.disabled = true;
    try {
      if ("opnieuw" in b.dataset) await api(pad("/api/mail/spamfilter/opnieuw"), { method: "POST", body: {} });
      else await api(`/api/mail/nepmail/${b.dataset.toch}/weg`, { method: "POST", body: {} });
      await laad(); teken("opnieuw" in b.dataset ? "Het filter begint opnieuw." : "Van de lijst gehaald.");
    } catch (err) { b.disabled = false; root.querySelector(".error").textContent = err.message; }
  });

  // ───────── Bij een bericht ─────────

  let aan = null; // van dit bericht mogen de links aan
  const eigen = (m) => ["sent", "drafts"].includes(m.folder) || !m.from_addr, metLinks = (m) => /<a(?:rea)?[\s/][^>]*href/i.test(m.body_html ?? "");
  const uit = (m) => aan !== m.id && (m.folder === "spam" || !!m.links?.length);
  const zin = (l) => (l.soort === "anders" ? `Er staat ${l.ziet}, maar de link gaat naar ${l.host}.` : l.soort === "nummer" ? `Een link gaat naar een server zonder naam: ${l.host}.`
    : l.soort === "letters" ? `Een link gebruikt letters die op gewone letters lijken: ${l.host}.` : `Iemand in je cloud meldde nepmail met een link naar ${l.host}.`);
  const knop = (doe, tekst) => `<button type="button" class="link" data-spam="${doe}">${tekst}</button>`;
  /** Boven het bericht. `tekst`: het bericht staat er zonder opmaak, en dan valt er niets aan te tikken. */
  function regel(m, tekst) {
    if (eigen(m)) return "";
    const links = !tekst && metLinks(m), waarom = m.nepmail ? "Dit is gemeld als nepmail." : m.spam?.uitleg?.length ? `Dit staat in Spam omdat: ${esc(m.spam.uitleg.map((t) => t[0].toLowerCase() + t.slice(1)).join("; "))}.` : "";
    const nepknop = m.nepmail ? "" : knop("nep", "Nepmail melden"), linkknop = links && uit(m) ? knop("links", "Links aanzetten") : "", knoppen = linkknop || nepknop ? `<div class="row">${linkknop}${nepknop}</div>` : "";
    if (m.links?.length) return `<div class="note" id="spamRegel"><b>Kijk uit met deze mail.</b> ${m.links.slice(0, 3).map((l) => esc(zin(l))).join(" ")}${links && uit(m) ? " De link staat daarom uit." : ""} ${waarom}${knoppen}</div>`;
    if (m.folder !== "spam") return "";
    return `<div class="note" id="spamRegel">${waarom}${links && uit(m) ? " In Spam staan links uit." : ""}${knoppen}</div>`;
  }
  /** De opmaak van het bericht, met de links eruit die niet te vertrouwen zijn. In Spam zijn dat ze allemaal. */
  function inhoud(m) {
    if (!uit(m) || !metLinks(m)) return m.body_html;
    const doc = new DOMParser().parseFromString(m.body_html, "text/html"), basis = doc.querySelector("base[href]")?.getAttribute("href") ?? "http://-", alle = [...doc.querySelectorAll("a,area")];
    const heen = (a) => { try { const u = new URL(a.getAttribute("href") ?? a.getAttribute("xlink:href") ?? "", basis).href; try { return decodeURIComponent(u); } catch { return u; } } catch { return ""; } };
    const fout = m.folder === "spam" ? alle : alle.filter((a) => m.links.some((l) => heen(a).toLowerCase().includes(l.host)));
    // Vinden we hem hier niet terug, dan is er iets vreemds mee: dan gaan ze allemaal uit.
    for (const a of fout.length ? fout : alle) { a.title = heen(a).slice(0, 300); a.removeAttribute("href"); a.removeAttribute("xlink:href"); a.style.textDecoration = "line-through"; a.style.cursor = "not-allowed"; }
    return doc.documentElement.outerHTML;
  }
  async function meld(m, sluit, opnieuw) {
    const r = await api(`/api/mail/messages/${m.id}/nepmail`, { method: "POST", body: {} });
    lijst.changed(); if (m.folder === "spam") opnieuw(); else sluit();
    melding(me().owner ? "Gemeld. De mail staat in Spam en je cloud waarschuwt voor deze links." : "Gemeld. De mail staat in Spam. De eigenaar van je cloud ziet van wie hij kwam, niet de tekst.",
      async () => { await api(delen.postvakken.metPostvak(`/api/mail/nepmail/${r.id}/weg`, m.postvak), { method: "POST", body: { terug: r.map } }); lijst.changed(); }, 12_000);
  }
  return {
    toon: async () => { await laad(); teken(); }, regel, inhoud,
    /** Bij de gegevens van de afzender. */
    knop: (m) => (eigen(m) || m.folder === "spam" || m.links?.length ? "" : `<br>${knop("nep", "Nepmail melden")}`),
    async tik(e, m, sluit, opnieuw) {
      const b = e.target.closest("[data-spam]"); if (!b) return false;
      b.disabled = true;
      try { if (b.dataset.spam === "links") { aan = m.id; opnieuw(); } else await meld(m, sluit, opnieuw); } catch (err) { melding(err.message); } finally { b.disabled = false; }
      return true;
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => maak(c, delen), instellingen: (d, naam) => { if (naam === "spam") return d.toon(); } };
