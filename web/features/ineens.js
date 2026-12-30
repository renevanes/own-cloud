import { blokStand } from "/shared/binnen.js";
import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";

/**
 * Ineens veel veranderd (src/ineens): ging er in een uur veel weg of werden bestanden onleesbaar, dan staat dat hier. Je zegt dat het klopt, of zet alles in
 * één keer terug. Dat is een blok op het scherm Beveiliging.
 */
const SOORT = { mail: ["Mail", "mail"], bestanden: ["Bestanden", "bestand"], fotos: ["Foto's", "foto"], notities: ["Notities", "notitie"], taken: ["Taken", "vink"], kluis: ["Kluis", "slot"], afspraken: ["Agenda", "agenda"], contacten: ["Contacten", "contacten"] };
const HOE = { stuk: "{0} niet meer te lezen", weg: "{0} weggegooid", leeg: "{0} uit de prullenbak gewist", anders: "{0} met andere inhoud" };
const som = (r) => Object.values(r).reduce((a, b) => a + b, 0), nf = (n) => n.toLocaleString("nl-NL");

function maak({ api, esc, section, houdBij }) {
  const root = section("ineens", "Ineens veel veranderd");
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  const wanneer = (k) => { const van = tijd(k.van), tot = tijd(k.tot); return van === tot ? `${dag(k.van)} om ${van}` : `${dag(k.van)} van ${van} tot ${tot}`; };
  let d = null;

  /** Een bestand dat niet meer te lezen is, kreeg ook een andere inhoud; dat zeggen we niet twee keer. */
  const keer = (k, h, s) => Math.max(0, (k.wat[h][s] ?? 0) - (h === "anders" ? k.wat.stuk[s] ?? 0 : 0));
  const hoe = (k, s) => Object.keys(HOE).filter((h) => keer(k, h, s)).map((h) => esc(HOE[h].replace("{0}", nf(keer(k, h, s))))).join(", ");
  const wat = (k) => `<ul class="feature-list">${Object.keys(SOORT).filter((s) => hoe(k, s)).map((s) => `<li>${icoon(SOORT[s][1])}<span class="grow">${SOORT[s][0]}<small>${hoe(k, s)}</small></span></li>`).join("")}</ul>`;
  /** Wat geen prullenbak heeft, of daar al uit is, kan alleen een back-up nog teruggeven. */
  const nietAlles = (k) => (som(k.wat.leeg) || k.wat.weg.afspraken || k.wat.weg.contacten ? '<p class="muted">Afspraken, contacten en wat uit de prullenbak gewist is, haal je terug met de <a href="#instellingen/tijdmachine">Tijdmachine</a>.</p>' : "");
  const namen = (k) => { const l = k.door.filter((x) => x.los); return l.length ? `<p>${esc(l.length === 1 ? `Dit kwam van ${l[0].naam}.` : `Dit kwam van ${l.map((x) => x.naam).join(" en ")}.`)}</p>` : ""; };
  const kop = (k) => (k.stand === "rem" ? "Je bestanden worden onleesbaar gemaakt" : som(k.wat.weg) + som(k.wat.leeg) >= som(k.wat.anders) ? "Er is ineens veel weg" : "Er is ineens veel veranderd");
  const vraag = (k) => `<div class="noodhulp-vak" role="alert"><h3>${kop(k)}</h3><p>${esc(wanneer(k))}${k.postvak ? `, in ${esc(k.postvak)}` : ""}</p>${namen(k)}
    ${k.stand === "rem" ? "<p>Je cloud houdt nu tegen wat je computers en gekoppelde mappen veranderen. Haal de computer waar dit op gebeurt van het internet.</p>" : ""}${wat(k)}${nietAlles(k)}
    ${k.stand === "rem" && k.door.some((x) => x.los) ? '<p class="muted">Bij terugzetten gaat die computer of map los van je cloud. Maak hem eerst schoon en koppel hem dan opnieuw, met een lege map.</p>' : ""}
    <div class="row"><button type="button" class="ghost" data-klopt="${k.id}">Dit klopt</button><button type="button" class="primary" data-terug="${k.id}">Alles terugzetten</button></div></div>`;
  const loopt = (k) => `<div class="noodhulp-vak" role="status"><h3>Bezig met terugzetten</h3><p>${esc(k.terug ? `Al ${nf(k.terug)} dingen staan weer waar ze stonden.` : "Dit kan even duren. Je kunt gewoon verder.")}</p></div>`;
  const eerder = (k) => `<li>${icoon(k.stand === "terug" ? "terugdraai" : "vink")}<span class="grow">${esc(wanneer(k))}<small>${esc(k.stand === "terug" ? `${nf(k.terug)} dingen teruggezet` : "Dit klopte")}</small></span></li>`;

  function teken(fout = "") {
    const open = d.keren.filter((k) => k.stand === "open" || k.stand === "rem"), bezig = d.keren.filter((k) => k.stand === "terug" && !k.klaar), oud = d.keren.filter((k) => !open.includes(k) && !bezig.includes(k)).slice(0, 3);
    blokStand(root, open.length ? "Kijk even" : bezig.length ? "Bezig" : "Niets");
    root.innerHTML = `<h2>Ineens veel veranderd</h2>${open.map(vraag).join("")}${bezig.map(loopt).join("")}
      ${open.length || bezig.length ? "" : `<p>${d.grens ? `Gaat er in een uur ${nf(d.grens)} keer iets weg of verandert er zoveel, dan hoor je dat en zet je het in één keer terug.` : "Je krijgt geen bericht als er ineens veel weg is."} Maakt een computer je bestanden onleesbaar, dan houdt je cloud die altijd tegen.</p><p><a href="#instellingen/afspraken">Kiezen vanaf hoeveel</a></p>`}
      <p class="error" role="alert">${esc(fout)}</p>${oud.length ? `<details class="fold" data-nofold><summary>Eerder</summary><ul class="feature-list">${oud.map(eerder).join("")}</ul></details>` : ""}`;
  }
  const kijkMee = houdBij("ineens", async (knop) => { const was = JSON.stringify(d); d = await api("/api/ineens"); if (knop || JSON.stringify(d) !== was) teken(); return d.keren.some((k) => k.stand === "terug" && !k.klaar); });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-klopt], [data-terug]"); if (!b) return;
    const doe = b.dataset.klopt ? "klopt" : "terug"; b.disabled = true;
    try { d = await api(`/api/ineens/${b.dataset[doe]}`, { method: "POST", body: { doe } }); teken(); kijkMee(); } catch (err) { teken(err.message); }
  });
  return { async show() {
    if (!d) root.innerHTML = "<h2>Ineens veel veranderd</h2><p>Bezig met laden…</p>";
    try { d = await api("/api/ineens"); teken(); } catch (err) { root.innerHTML = `<h2>Ineens veel veranderd</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (n, naam) => { if (naam === "ineens") n.show(); } };
