import { foldSections } from "./fold.js";
import { melding } from "./melding.js";
import { onderdeelLink } from "../shared/onderdeellink.js";

const app = window.EigenPhone ?? null, kan = typeof app?.scheids === "function";
const dag = (t) => new Date(t).toLocaleString("nl-NL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/**
 * Meebeslissen: wie bevestigt dat je reserve het mag overnemen als je hoofdserver uitvalt? Een kleine derde server, je eigen opslag (src/cluster/opslagstem) of een telefoon
 * (src/cluster/telefoon). Je opslag zet je hier aan; je cloud test hem dan eerst. Een telefoon koppelen gaat in de app zelf (ScheidsDienst.java); hier staat hoe het ermee gaat, hoe vaak de telefoon er was, en wat het risico is.
 */
export function createMeebeslissen({ api, esc, section, me, houdBij }) {
  const root = section("meebeslissen", "Meebeslissen"), pad = "/api/cluster/telefoon", fold = {};
  let s = null, was = "";
  const hier = () => (kan ? JSON.parse(app.scheids()) : null);

  /** Een oudere server kent alleen telefoons. */
  const opslag = () => s.opslag?.lijst ?? [], kanOpslag = () => opslag().some((o) => !["soort", "belofte"].includes(o.niet));
  /** Wie er nu meebeslist, in één zin. */
  function nu() {
    const t = s.telefoons.find((x) => x.stemt);
    if (opslag().some((o) => o.stemt)) return ["goed", "Je opslag beslist nu mee", "Valt je hoofdserver uit, dan neemt je reserve het vanzelf over. Daar hoeft geen telefoon voor aan te staan."];
    if (t) return ["goed", `${t.naam} beslist nu mee`, "Valt je hoofdserver uit, dan neemt je reserve het vanzelf over."];
    if (s.waarom === "scheidsrechter") return ["goed", "Een scheidsrechter beslist mee", s.opslag?.aan && opslag().some((o) => o.er && !o.niet) ? "Dat is een kleine derde server. Je opslag staat klaar om die te vervangen. Dat scheelt geld. Kies het bij Profiel." : s.telefoons.length ? `Dat is een kleine derde server. Is je telefoon ${s.eis.uren} uur lang minstens ${s.eis.procent}% van de tijd bereikbaar, dan kan hij die server vervangen. Kies dat bij Profiel.` : kanOpslag() ? "Dat is een kleine derde server. Je opslag of je telefoon kan die vervangen. Dat scheelt geld." : "Dat is een kleine derde server. Je telefoon kan die vervangen. Dat scheelt geld, maar je telefoon staat vaker uit dan een server."];
    if (s.waarom === "genoeg") return ["goed", "Je servers beslissen het samen", "Je hebt er genoeg. Je opslag of een telefoon is niet nodig."];
    if (s.waarom === "geen-reserve") return ["onbekend", "Er valt nog niets te beslissen", "Je hebt één server. Kies bij Profiel eerst een reserve die het kan overnemen."];
    return ["slecht", "Nu beslist niemand mee", "Valt je hoofdserver uit, dan ligt je cloud stil tot hij terug is. Je reserve heeft alles, maar mag het niet alleen overnemen."];
  }
  const bereik = (t) => [t.er ? "" : t.laatst ? `Laatst gezien op ${dag(t.laatst)}.` : "Nog niet gezien.",
    t.procent === null ? "Je cloud meet nog hoe vaak hij bereikbaar is." : t.uren < 48 ? `${t.procent}% van de tijd bereikbaar, ${t.uren} uur gemeten.` : `${t.procent}% van de tijd bereikbaar, ${t.dagen} dagen gemeten.`].filter(Boolean).join(" ");
  const rij = (t, ik) => `<li data-teken="telefoon"><div><span class="sv-naam"><b>${esc(t.naam)}</b><small>${ik ? "Deze telefoon. " : ""}${bereik(t)}</small></span><span class="sv-merk ${t.stemt ? "goed" : t.er ? "onbekend" : "slecht"}">${t.stemt ? "Beslist mee" : t.er ? "Staat klaar" : "Niet bereikbaar"}</span></div>
    <button type="button" class="ghost" data-weg="${esc(t.id)}" aria-label="Weghalen: ${esc(t.naam)}">Weghalen</button></li>`;

  const NIET = { soort: "Dit is een map op een server. Daar kan dit niet mee.", belofte: "Deze aanbieder belooft niet dat dit bij hem altijd goed gaat.", reserve: "Staat bij je reserve. Valt die plek uit, dan zou je hele cloud stilstaan. Daarom telt hij nu niet mee.",
    negeert: "Kwam niet door de test: er zouden twee hoofdservers tegelijk kunnen komen.", dubbel: "Kwam niet door de test: er zouden twee hoofdservers tegelijk kunnen komen.", oud: "Kwam niet door de test: hij gaf een oude versie terug.", weigert: "Kwam niet door de test: hij kan niet wat hiervoor nodig is.", traag: "Kwam niet door de test: hij antwoordt te langzaam." };
  function opslagRij(o) {
    const zin = NIET[o.niet] ?? (o.bijHoofd ? "Staat bij dezelfde aanbieder als je hoofdserver. Valt die aanbieder helemaal uit, dan helpt dit niet." : "Staat ergens anders dan je servers. Dat is het beste.");
    const [toon, kort] = o.stemt ? ["goed", "Beslist mee"] : o.niet === "reserve" ? ["onbekend", "Telt nu niet"] : o.niet ? [["soort", "belofte"].includes(o.niet) ? "onbekend" : "slecht", "Kan niet"] : !s.opslag.aan ? ["onbekend", o.getest ? "Goed getest" : "Nog niet getest"] : o.er ? ["onbekend", "Staat klaar"] : ["slecht", "Nog geen contact"];
    return `<li data-teken="opslag"><div><span class="sv-naam"><b><a href="${esc(onderdeelLink(o.id))}">${esc(o.naam)}</a></b><small>${zin}</small></span><span class="sv-merk ${toon}">${kort}</span></div></li>`;
  }
  const opslagBlok = () => !s.opslag ? "" : `<h3 data-state="${s.opslag.aan ? "Aan" : "Uit"}">Je opslag</h3>
      <p>Je cloud kan in je eigen opslag vastleggen wie de leiding heeft. Dan is er geen derde server nodig, en hoeft je telefoon niet aan te staan.</p>
      ${opslag().length ? `<ul class="sv-lijst">${opslag().map(opslagRij).join("")}</ul>` : `<p class="muted">Je hebt nog geen opslag gekoppeld. Dat doe je bij <a href="#instellingen/clouds">Aanbieders</a>.</p>`}
      ${s.opslag.aan ? `<div class="row wrap"><button type="button" class="ghost" data-opslag="uit">Uitzetten</button></div>` : kanOpslag() && s.waarom !== "geen-reserve" ? `<div class="row wrap"><button type="button" class="${s.nodig ? "primary" : "ghost"}" data-opslag="aan">Testen en aanzetten</button></div>` : ""}`;

  function teken() {
    fold.open ??= s.opslag?.aan || (kanOpslag() && !s.telefoons.length && !kan) ? "Je opslag" : "Telefoons";
    const h = hier(), ik = h?.aan ? h.id : null, bekend = s.telefoons.some((t) => t.id === ik), [toon, kop, zin] = nu();
    const deze = !kan ? `<p class="muted">Koppelen doe je op de telefoon zelf. Open daar dit scherm in de Eigen Cloud-app op Android.</p>`
      : !bekend ? `<div class="row wrap"><button type="button" class="${s.nodig ? "primary" : "ghost"}" data-koppel ${s.hoogstens && s.telefoons.length >= s.hoogstens ? "disabled" : ""}>Deze telefoon laten meebeslissen</button></div>`
      : h.vrij ? "" : `<p class="note">Android zet de app stil als je telefoon een tijd ligt. Dan telt hij niet mee.</p><div class="row wrap"><button type="button" class="primary" data-vrij>Ook contact houden als hij ligt</button></div>`;
    root.innerHTML = `<h2>Meebeslissen</h2>
      <p>Valt je hoofdserver uit, dan moet iemand bevestigen dat je reserve het mag overnemen. Anders gaan er misschien twee servers tegelijk aan de slag.</p>
      <ul class="sv-lijst" data-nofold><li data-teken="recht"><div><span class="sv-naam"><b>${esc(kop)}</b><small>${esc(zin)}</small></span><span class="sv-merk ${toon}">${toon === "goed" ? "Goed" : toon === "slecht" ? "Let op" : "Niet nodig"}</span></div></li></ul>
      ${["scheidsrechter", "geen-reserve"].includes(s.waarom) ? `<p data-nofold><a href="#instellingen/profiel">Naar Profiel</a></p>` : ""}
      ${opslagBlok()}
      <h3 data-state="${s.telefoons.length ? s.telefoons.length : "Geen"}">Telefoons</h3>
      ${s.telefoons.length ? `<ul class="sv-lijst">${s.telefoons.map((t) => rij(t, t.id === ik)).join("")}</ul>` : ""}${deze}
      <h3>Wat is het risico?</h3>
      <ul>${s.opslag?.aan ? "<li><b>Je opslag geeft geen antwoord terwijl je hoofdserver uitvalt.</b> Dan ligt je cloud stil tot een van de twee terug is. Je raakt niets kwijt. Doet alleen je opslag het niet, dan merk je daar niets van.</li>" : ""}${s.opslag?.aan && !s.telefoons.length ? "" : `<li><b>Je telefoon staat uit terwijl je hoofdserver uitvalt.</b> Dan ligt je cloud stil tot een van de twee terug is. Je raakt niets kwijt.</li>
        <li><b>Je telefoon staat uit, en verder werkt alles.</b> Daar merk je niets van. Je hoofdserver beslist dan alleen.</li>
        <li><b>Je bent je telefoon kwijt.</b> Haal hem hier weg, of sluit hem af bij <a href="#instellingen/toestellen">Toestellen</a>. Met de sleutel waarmee hij meebeslist kan niemand je gegevens lezen.</li>`}</ul>
      <h3>Wat kost het je telefoon?</h3>
      <p>Hij houdt een stille verbinding met je servers, van een paar MB per dag. Wat dat aan batterij kost, zie je bij het batterijgebruik van Android.</p>
      <p>Android laat zolang een stille regel zien bij je meldingen. Die mag je verbergen.</p>
      <p>Sommige telefoons, zoals die van Samsung en Xiaomi, zetten apps toch stil. Staat hierboven een laag percentage, kies dan bij de batterij-instellingen van de app voor Onbeperkt.</p>`;
    foldSections(root, fold);
    const op = (sel, doe) => { for (const b of root.querySelectorAll(sel)) b.onclick = async () => { b.disabled = true; try { await doe(b); } catch (e) { melding(e.message); } finally { b.disabled = false; } }; };
    op("[data-koppel]", koppel);
    op("[data-vrij]", () => app.scheidsVrij());
    op("[data-opslag]", async (b) => {
      const aan = b.dataset.opslag === "aan";
      if (!aan && opslag().some((o) => o.stemt) && !confirm(s.telefoons.some((t) => t.er) ? "Je opslag niet meer laten meebeslissen?" : "Je opslag niet meer laten meebeslissen?\n\nDaarna beslist er niemand meer mee. Je reserve neemt het dan niet vanzelf over.")) return;
      if (aan) b.textContent = "Bezig met testen…";
      try { s = await api("/api/cluster/opslagstem", { method: "POST", body: { aan } }); melding(aan ? "Aangezet. Binnen een paar minuten beslist je opslag mee." : "Uitgezet."); } catch (e) { s = await api(pad).catch(() => s); melding(e.message); }
      was = JSON.stringify([s, hier()]); teken();
    });
    op("[data-weg]", async (b) => {
      const t = s.telefoons.find((x) => x.id === b.dataset.weg);
      if (!confirm(t.stemt ? `${t.naam} weghalen?\n\nDaarna beslist er niemand meer mee. Je reserve neemt het dan niet vanzelf over.` : `${t.naam} weghalen?`)) return;
      s = await api(`${pad}/${encodeURIComponent(t.id)}`, { method: "DELETE" }); if (t.id === ik) app.scheidsUit();
      teken(); melding("Weggehaald.");
    });
  }

  /** De cloud maakt een eigen sleutel voor deze telefoon; de app bewaart hem en houdt daarna zelf contact. */
  async function koppel() {
    const h = hier(), naam = (JSON.parse(app.info())?.device ?? "Telefoon").slice(0, 60);
    const k = await api(pad, { method: "POST", body: { naam, ...(h.id ? { vorige: h.id } : {}) } });
    if (!app.scheidsAan(JSON.stringify(k))) { await api(`${pad}/${encodeURIComponent(k.id)}`, { method: "DELETE" }); throw new Error("De telefoon kon zijn sleutel niet bewaren. Probeer het nog eens."); }
    if (!h.vrij) app.scheidsVrij(); // meteen de vraag van Android: zonder dat telt hij niet mee als hij ligt
    await laad(); melding("Gekoppeld. Binnen een paar minuten doet je telefoon mee.");
  }

  async function laad() { s = await api(pad); was = JSON.stringify([s, hier()]); teken(); }
  async function render() {
    if (!me()?.owner) { root.innerHTML = `<h2>Meebeslissen</h2><p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    if (!s) root.innerHTML = `<h2>Meebeslissen</h2><p class="muted">Bezig met laden…</p>`;
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Meebeslissen</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  houdBij("meebeslissen", async (knop) => {
    if (!me()?.owner || !s) return false;
    const n = await api(pad), stand = JSON.stringify([n, hier()]);
    if (knop || stand !== was) { s = n; was = stand; teken(); }
    const stemt = s.telefoons.some((t) => t.stemt) || opslag().some((o) => o.stemt);
    return s.nodig && !stemt && (!!s.opslag?.aan || s.telefoons.some((t) => t.er)); // er gaat er zo een meetellen
  });
  // Terug uit het venster van Android, of de lijn viel weg.
  addEventListener("eigenphone", (e) => { if (s && e.detail?.type === "changed" && root.isConnected && !root.hidden) { const h = JSON.stringify([s, hier()]); if (h !== was) { was = h; teken(); } } });
  return { show: (naam) => (naam === "meebeslissen" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createMeebeslissen, instellingen: (d, naam) => d.show(naam) };
