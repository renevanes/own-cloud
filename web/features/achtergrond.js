import { blokStand } from "/shared/binnen.js";
import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

/** Op de achtergrond (src/achtergrond.ts), een blok op het scherm Bewaking en onderhoud: wat je cloud vanzelf doet, hoeveel er nog ligt en waarom iets wacht. Alleen voor de eigenaar. */
const TAAK = {
  import: { naam: "Gegevens importeren", uitleg: "Wat je bij Importeren hebt geüpload, komt in je cloud.", icoon: "ophalen", naar: ["importeren", "Importeren"] },
  mailkopie: { naam: "Andere mail kopiëren", uitleg: "Mail van je andere adressen komt hierheen. Zet je dit stil, dan komt nieuwe mail van die adressen later binnen.", icoon: "mail", naar: ["mailkopie", "Andere mail kopiëren"] },
  gmail: { naam: "Gmail ophalen", uitleg: "Nieuwe mail uit Gmail komt hierheen. Zet je dit stil, dan komt die mail later binnen.", icoon: "mail", naar: ["gmail", "Gmail koppelen"] },
  gdrive: { naam: "Google Drive, OneDrive en andere opslag bijhouden", uitleg: "Nieuwe en gewijzigde bestanden komen hierheen.", icoon: "map", naar: ["googledrive", "Google Drive bijhouden"] },
  bijhouden: { naam: "Agenda en contacten bijhouden", uitleg: "Wat er bij Google, iCloud of een andere dienst verandert, komt hierheen.", icoon: "agenda", naar: ["bijhouden", "Agenda en contacten bijhouden"] },
  bedrijfover: { naam: "Een bedrijf overzetten", uitleg: "Mail van iedereen die meekomt uit Microsoft 365. Agenda's en bestanden gaan met de twee hierboven mee.", icoon: "bedrijf", naar: ["bedrijfover", "Een bedrijf overzetten"] },
  scans: { naam: "Scans lezen", uitleg: "Zo vind je een gescand papier terug op de tekst die erin staat.", icoon: "scan" },
  documenten: { naam: "Documenten doorzoekbaar maken", uitleg: "Zo vind je bestanden en bijlagen terug op wat erin staat.", icoon: "bestand" },
  fototekst: { naam: "Tekst zoeken in foto's", uitleg: "Zo vind je een foto terug op de tekst die erop staat.", icoon: "tekst" },
  gezichten: { naam: "Gezichten herkennen", uitleg: "Zet foto's van dezelfde persoon bij elkaar. Dit gebeurt op je eigen server.", icoon: "personen" },
  fotoinhoud: { naam: "Foto's bekijken", uitleg: "Zo kun je zoeken op wat er op een foto staat. Dit gebeurt op je eigen server.", icoon: "foto" },
  kleinefotos: { naam: "Kleine foto's maken", uitleg: "Voor het overzicht bij Foto's, zodat dat snel opent.", icoon: "foto" },
  fototijd: { naam: "Tijd van foto's nakijken", uitleg: "Zet foto's recht die een of twee uur te laat stonden. Een datum die je zelf koos blijft staan.", icoon: "klok", naar: ["fototijd", "Tijd van foto's"] },
  notities: { naam: "Notities doorzoekbaar maken", uitleg: "Zo vind je een notitie ook als je andere woorden gebruikt.", icoon: "notitie" },
  uitschrijven: { naam: "Opnames uitschrijven", uitleg: "Maakt van een gesprek tekst, op je eigen server.", icoon: "microfoon" },
  virusscan: { naam: "Nakijken op virussen", uitleg: "Nieuwe bijlagen en bestanden, op je eigen server. Zet je dit stil, dan blijft de lichte controle aan.", icoon: "beveiligd", naar: ["virusscanner", "Virusscanner"] },
  webtaken: { naam: "Webtaken", uitleg: "Doet op websites wat iemand voordeed, zoals een factuur ophalen. Dit gebeurt op je eigen server.", icoon: "hand" },
  inpakken: { naam: "Opslag opruimen", uitleg: "Slaat bestanden zuiniger op. Er gaat niets weg.", icoon: "opslag", naar: ["opslaggebruik", "Opslag"] },
  backup: { naam: "Volledige back-up", uitleg: "Dit gaat altijd door. Zo raak je bij pech niets kwijt.", icoon: "beveiligd" },
  backuptest: { naam: "Back-uptest", uitleg: "Haalt je gegevens op een aparte plek terug uit elke back-up en kijkt elk bestand na. Met veel foto's duurt dat uren.", icoon: "beveiligd", naar: ["backuptests", "Back-uptests"] },
  programma: { naam: "Het programma bewaren", uitleg: "Zet ongeveer eens per week het programma van je cloud in je eigen opslag. Zo kan een nieuwe server ook beginnen als GitHub er niet is.", icoon: "opslag" },
};
/** Loopt er nog geen, dan begint "Nu doen" een nieuwe. */
const BEGIN = { backup: "snapshot:run", backuptest: "drill:run" };
const OPDRACHT = { spawn: "Nieuwe server", remove: "Server weghalen", move: "Server verhuizen", sleep: "Gaan slapen", drill: "Back-uptest", snapshot: "Back-up", update: "Bijwerken" };
const nf = (n) => n.toLocaleString("nl-NL");

function maak({ api, esc, section, houdBij }) {
  const root = section("achtergrond", "Op de achtergrond");
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "achtergrondDlg"; document.body.append(dialog);
  let d = null, open = false; const fold = {};
  const moment = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? tijd(ms) : new Date(ms).toLocaleString("nl-NL", { weekday: "long", hour: "2-digit", minute: "2-digit" }));
  const duur = (ms) => { const m = Math.round(ms / 60_000); return m < 1 ? "minder dan een minuut" : m === 1 ? "1 minuut" : m < 120 ? `${m} minuten` : `${Math.round(m / 60)} uur`; };

  /** In één zin hoe het staat. */
  function zin(t) {
    const nog = t.over ? `Nog ${nf(t.over)} te doen` : "";
    if (t.stand === "stil") return t.afronden ? "Stopt zodra dit stukje af is" : t.tot ? `Stilgezet tot ${moment(t.tot)}` : "Stilgezet tot je het weer aanzet";
    if (t.stand === "bezig") return nog || "Bezig";
    if (t.stand === "tweede") return "Wacht tot nieuwe bestanden ook op een tweede plek staan";
    if (t.stand === "rem") return `Je cloud stopte hierbij onverwacht. Gaat verder vanaf ${moment(t.tot)}`;
    if (t.stand === "vol") return "Wacht tot er weer ruimte op de schijf is";
    if (t.stand === "beurt") return nog ? `Wacht op zijn beurt. ${nog}` : "Wacht op zijn beurt";
    if (t.stand === "nacht") return `Gaat vannacht verder. ${nog}`;
    if (t.fout) return "Lukt nu niet";
    if (t.stand === "straks") return `Gaat zo verder. ${nog}`;
    return t.laatst ? `Voor het laatst: ${moment(t.laatst.tot)}` : "Niets te doen";
  }
  const rij = (t) => `<li><button type="button" class="meer-row" data-taak="${t.id}">${icoon(TAAK[t.id].icoon)}<span class="grow">${TAAK[t.id].naam}<small>${esc(zin(t))}</small></span>${t.stand === "bezig" ? `<span class="val">Bezig</span>` : ""}${icoon("rechts", "chev")}</button></li>`;
  const lijst = (l) => `<ul class="meer-group">${l.map(rij).join("")}</ul>`;

  function verder() {
    const w = d.werk, li = (naam, sub, n = "") => `<li><span class="grow">${naam}<small>${sub}</small></span>${n ? `<b>${nf(n)}</b>` : ""}</li>`;
    const r = w.opdrachten.map((o) => li(esc(OPDRACHT[o.type] ?? o.type), o.status === "failed" ? `Niet gelukt, ${esc(moment(o.updated))}` : "Bezig"));
    if (w.mail) r.push(li("Mail die nog weg moet", "Je cloud probeert het vanzelf opnieuw", w.mail));
    if (w.mailFout) r.push(li("Mail die niet aankwam", "In de laatste week", w.mailFout));
    return r.length ? `<h3 data-state="${r.length}">Servers en mail</h3><ul class="feature-list">${r.join("")}</ul>` : "";
  }
  function teken() {
    if (!d) return;
    const rustig = d.taken.filter((t) => t.stand === "klaar" && !t.fout), actief = d.taken.filter((t) => !rustig.includes(t));
    const plek = (t) => ["bezig", "tweede", "beurt", "straks", "nacht", "rem", "vol", "klaar", "stil"].indexOf(t.stand); actief.sort((a, b) => plek(a) - plek(b));
    blokStand(root, String(actief.length + d.werk.opdrachten.length + (d.werk.mail ? 1 : 0) + (d.werk.mailFout ? 1 : 0) || "Niets"));
    const stil = d.taken.some((t) => t.stand === "stil"), kan = d.taken.some((t) => t.magStil && t.stand !== "stil");
    root.innerHTML = `<h2>Op de achtergrond</h2>
      <p class="muted">${actief.length ? "Je mail en de rest gaan altijd voor. Tik op een taak om hem stil te zetten of meteen te laten doen." : "Er loopt nu niets. Nieuwe taken beginnen vanzelf."}</p>
      ${actief.length ? lijst(actief) : ""}
      <div class="row" style="margin:12px 0">${kan ? `<button type="button" class="ghost" data-alles="stil">Alles stilzetten</button>` : ""}${stil ? `<button type="button" class="primary" data-alles="verder">Alles verder laten gaan</button>` : ""}</div>
      ${verder()}
      ${rustig.length ? `<details class="fold" data-nofold data-klaar ${open ? "open" : ""}><summary>Klaar<span class="fold-state">${rustig.length}</span></summary>${lijst(rustig)}</details>` : ""}
      <p class="muted" data-nofold>Zwaar werk alleen 's nachts? Dat kies je bij <a href="#instellingen/afspraken">Regels</a>.</p>`;
    foldSections(root, fold);
    root.querySelector("[data-klaar]")?.addEventListener("toggle", (e) => { open = e.target.open; });
  }

  const TOT = `<div class="row"><button type="button" class="ghost" data-tot="uur">Een uur</button><button type="button" class="ghost" data-tot="morgen">Tot morgen 8 uur</button><button type="button" class="ghost" data-tot="zelf">Tot ik het aanzet</button></div>`;
  function toon(id) {
    const t = d.taken.find((x) => x.id === id), T = TAAK[id], alles = id === "alles";
    if (alles) dialog.innerHTML = `<h3>Alles stilzetten</h3><p>Ook het ophalen van mail uit Gmail en andere adressen wacht dan. Mail die rechtstreeks naar je cloud komt, back-ups en updates gaan gewoon door.</p><h4>Hoe lang?</h4>${TOT}`;
    else {
      const nu = id === "backup" ? !d.werk.opdrachten.some((o) => o.type === "snapshot" && o.status !== "failed") && t.stand !== "bezig" : !["bezig", "beurt"].includes(t.stand);
      dialog.innerHTML = `<h3>${T.naam}</h3><p>${T.uitleg}</p><p><b>${esc(zin(t))}</b></p>
        ${t.fout ? `<p class="error" role="alert">${esc(t.fout)}</p>` : ""}
        ${t.sinds && Date.now() - t.sinds > 60_000 ? `<p class="muted">Bezig sinds ${esc(moment(t.sinds))}.</p>` : ""}
        ${t.laatst ? `<p class="muted">${t.laatst.fout ? "De vorige keer ging het mis" : "De vorige keer"}: ${esc(moment(t.laatst.tot))}, duurde ${duur(t.laatst.duur)}.</p>` : ""}
        ${t.stand === "rem" ? `<p class="muted">Meteen doen kan. Stopt je cloud dan weer, dan wacht deze taak daarna langer.</p>` : ""}
        <div class="row">${t.stand === "stil" ? `<button type="button" class="primary" data-doe="verder">Verder laten gaan</button>` : ""}${nu ? `<button type="button" class="${t.stand === "stil" ? "ghost" : "primary"}" data-doe="nu">Nu doen</button>` : ""}</div>
        ${t.magStil && t.stand !== "stil" ? `<h4>Stilzetten</h4>${TOT}` : ""}
        ${T.naar ? `<p><a href="#instellingen/${T.naar[0]}" data-close>Naar ${T.naar[1]}</a></p>` : ""}`;
    }
    dialog.dataset.taak = id;
    dialog.insertAdjacentHTML("beforeend", `<p class="error" role="alert" data-mis></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`);
    if (!dialog.open) dialog.showModal();
  }

  async function stuur(id, body) {
    if (body.doe === "nu" && BEGIN[id] && !d.taken.find((t) => t.id === id)?.over) { await api("/api/health/fix", { method: "POST", body: { action: BEGIN[id] } }); d = await api("/api/achtergrond"); } else d = await api(`/api/achtergrond/${id}`, { method: "POST", body });
    teken(); if (dialog.open) dialog.close(); kijkMee();
    melding(body.doe === "stil" ? "Stilgezet. Wat al klaar is blijft staan." : body.doe === "nu" ? "Je cloud begint er zo aan." : "Het gaat weer verder.");
  }
  dialog.addEventListener("click", async (e) => {
    if (e.target === dialog || e.target.closest("[data-close]")) return dialog.close();
    const b = e.target.closest("[data-doe], [data-tot]"); if (!b) return;
    b.disabled = true;
    try { await stuur(dialog.dataset.taak, b.dataset.tot ? { doe: "stil", tot: b.dataset.tot } : { doe: b.dataset.doe }); }
    catch (err) { dialog.querySelector("[data-mis]").textContent = err.message; b.disabled = false; }
  });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-taak], [data-alles]"); if (!b) return;
    if (b.dataset.taak) return toon(b.dataset.taak);
    if (b.dataset.alles === "stil") return toon("alles");
    b.disabled = true;
    try { await stuur("alles", { doe: "verder" }); } catch (err) { melding(err.message); b.disabled = false; }
  });

  async function laad() {
    try { d = await api("/api/achtergrond"); teken(); } catch (err) { if (!d) root.innerHTML = `<h2>Op de achtergrond</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  const kijkMee = houdBij("achtergrond", async () => {
    // Niet onder iemands toetsenbord vandaan tekenen als er niets veranderde.
    const was = JSON.stringify(d); d = await api("/api/achtergrond"); if (JSON.stringify(d) !== was) teken();
    return d.taken.some((t) => ["bezig", "tweede", "beurt", "straks"].includes(t.stand)) || d.werk.opdrachten.some((o) => o.status !== "failed");
  });
  return { show: laad };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "achtergrond") return d.show(); } };
