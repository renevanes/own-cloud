import { icoon } from "/shared/iconen.js";
import { onderdeelLink } from "/shared/onderdeellink.js";
import { plat } from "/shared/plat.js";
import { kopieer } from "/shared/probleem.js";
import { tijd } from "/shared/weergave.js";
import { foldSections, phoneScreen } from "./fold.js";
import { melding } from "./melding.js";
import { maakAanpassen } from "./onderdeelaanpassen.js";
import { eur } from "./profielschuiven.js";

/**
 * Alle onderdelen: elke server, schijf, elk adres en elke opslag van je cloud, en wat er nog meer in het account bij je aanbieder staat. Eén lijst om in te
 * zoeken, en per onderdeel een eigen pagina met alles wat ervan bekend is, waar het aan vastzit en wat eraan veranderde. Een server stuurt codes
 * (src/cluster/onderdelen); de woorden staan hier. Alleen voor de eigenaar.
 */
const PER_PAGINA = () => (phoneScreen() ? 5 : 12), RUW = 40;
/** Soort: één, meer, en het icoon. */
const SOORT = {
  server: ["Server", "Servers", "server"], schijf: ["Schijf", "Schijven", "opslag"], kopie: ["Kopie van een schijf", "Kopieën van schijven", "kopieer"], adres: ["IP-adres", "IP-adressen", "wereld"], netwerk: ["Netwerk", "Netwerken", "stekker"],
  firewall: ["Firewall", "Firewalls", "beveiligd"], opslag: ["Opslag", "Opslag", "archief"], sleutel: ["SSH-sleutel", "SSH-sleutels", "sleutel"], dns: ["Domein", "Domeinen", "wereld"], certificaat: ["Certificaat", "Certificaten", "slot"], apparaat: ["Eigen apparaat", "Eigen apparaten", "telefoon"], overig: ["Andere dienst", "Andere diensten", "pakket"],
};
const STAND = { aan: "Aan", uit: "Uit", vast: "In gebruik", los: "Hangt nergens aan", goed: "In orde", bezig: "Bezig", fout: "Er is iets mis" };
const BOL = { uit: "warn", los: "warn", fout: "error" };
const ROL = { hoofd: "Hoofdserver", reserve: "Reserve", getuige: "Scheidsrechter" };
const FEIT = {
  ipv4: "IP-adres", ipv6: "IPv6-adres", prive: "Adres in het eigen netwerk", omgekeerd: "Naam bij het IP-adres", datacenter: "Datacenter", besturing: "Besturingssysteem", start: "De server start hiervan", beveiligd: "Beschermd tegen weghalen", versleuteld: "Versleuteld bij de aanbieder",
  "back-ups": "Back-ups bij de aanbieder", firewall: "Firewall", regels: "Wat de firewall doorlaat", bereik: "Adressen in dit netwerk", snelheid: "Snelheid", bron: "Gemaakt van", "wis-mee": "Gaat weg met de server", "vast-adres": "Vast adres", records: "DNS-regels",
  naamservers: "Naamservers", vingerafdruk: "Vingerafdruk", omschrijving: "Omschrijving", "verkeer-inbegrepen": "Verkeer dat erbij hoort", "stand-daar": "Status bij de aanbieder",
  rol: "Rol", stemsleutel: "Wat hij kan", versie: "Versie van Eigen Cloud", status: "Status in je cloud", "mail-open": "Mail van buiten", "fw-stand": "Firewall bij de aanbieder", "eigen-machine": "Eigen machine", cloudadres: "Adres voor de app", doel: "Waarvoor", adres: "Adres", map: "Map", bezet: "In gebruik door je cloud",
  uitgever: "Uitgegeven door", "geldig-van": "Geldig vanaf", "geldig-tot": "Geldig tot", namen: "Geldt voor",
  taken: "Wat erop draait", gezien: "Laatst gezien", bereikbaar: "Bereikbaar", "kopie-tot": "Kopie bijgewerkt tot",
};
const WAARDE = {
  status: { ready: "Werkt", syncing: "Haalt alles op", provisioning: "Wordt gemaakt" }, rol: ROL, stemsleutel: { eigen: "Alleen stemmen, met een eigen sleutel", gedeeld: "Alleen stemmen. Krijgt vanzelf nog een eigen sleutel" }, doel: { replica: "Je bestanden en de laatste wijzigingen", backup: "Back-up" }, "mail-open": { open: "Bereikbaar", dicht: "Niet bereikbaar", twijfel: "Niet zeker", onbekend: "Niet bekend" },
  "fw-stand": { dicht: "Dicht, behalve wat nodig is", open: "Staat met opzet open", proef: "Wordt uitgeprobeerd", fout: "Kon niet worden ingesteld" },
  taken: { beslist: "Beslist mee", kopie: "Kopie van je cloud" },
};
const LANG = new Set(["regels", "records"]);
const WAT = { naam: "Naam", stand: "Status", formaat: "Formaat", regio: "Plek", gb: "Schijf in GB", maand: "Prijs per maand", cpus: "Aantal vCPU", ram: "Geheugen in GB", label: "Label", aan: "Zit vast aan" };
/** Waardoor iets veranderde. */
const DOOR = {
  update: "Door een update van je cloud", app: "De app werkte zichzelf bij", prijs: "De aanbieder rekent een andere prijs", wissel: "Een andere server nam de leiding", cloud: "Door je cloud zelf", misschien: "Door je cloud, of met de hand bij de aanbieder", buiten: "Niet door je cloud gedaan", account: "Hoort niet bij je cloud",
  "taak:spawn": "Je cloud zette er een server bij", "taak:move": "Je cloud verhuisde een server", "taak:remove": "Je cloud haalde een server weg", "taak:sleep": "Je cloud ging slapen", "taak:drill": "Je cloud testte een back-up", "taak:herstart": "De server startte opnieuw", jij: "Door jou",
};
const TAAK = { spawn: "Server gemaakt", move: "Server verhuisd", remove: "Server weggehaald", sleep: "Gaan slapen", herstart: "Opnieuw gestart" };
const HOORT = { cloud: "Van je cloud", kwijt: "Kost misschien onnodig geld", account: "Hoort niet bij je cloud", alles: "Alles" };
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
const moment = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? `vandaag om ${tijd(ms)}` : `${dag(ms)} om ${tijd(ms)}`);
const nf = (n) => Number(n).toLocaleString("nl-NL");

/** Eén regel van een firewall ("in|ja|tcp|443") als zin. */
export function regelZin(r) {
  const [richting, mag, protocol, poort] = r.split("|"), wat = protocol.toUpperCase();
  if (!protocol && !poort) return richting === "in" ? (mag === "ja" ? "Al het andere mag naar binnen" : "Al het andere blijft buiten") : mag === "ja" ? "Alles mag naar buiten" : "Al het andere mag niet naar buiten";
  if (!poort) return richting === "in" ? (mag === "ja" ? `${wat} mag naar binnen` : `${wat} blijft buiten`) : mag === "ja" ? `${wat} mag naar buiten` : `${wat} mag niet naar buiten`;
  return richting === "in" ? (mag === "ja" ? `Poort ${poort} (${wat}) mag naar binnen` : `Poort ${poort} (${wat}) blijft buiten`) : mag === "ja" ? `Poort ${poort} (${wat}) mag naar buiten` : `Poort ${poort} (${wat}) mag niet naar buiten`;
}
function waarde(feit, v) {
  if (v === true || v === "ja") return "Ja";
  if (v === false || v === "nee") return "Nee";
  if (feit === "geldig-van" || feit === "geldig-tot") return dag(Number(v));
  if (feit === "gezien" || feit === "kopie-tot") return moment(Number(v));
  if (feit === "bereikbaar") return `${v}% van de tijd`;
  if (feit === "bezet") return `${nf(v)} GB`;
  if (feit === "stand") return STAND[v] ?? v;
  if (WAARDE[feit]) return [v].flat().map((x) => WAARDE[feit][x] ?? String(x)).join(", ");
  return Array.isArray(v) ? v.join(", ") : String(v);
}

function maak({ api, esc, section, me, houdBij }, delen) {
  const aanpassen = maakAanpassen({ api, esc, klaar: async () => { if (await laad()) teken(); } });
  const root = section("onderdelen", "Alle onderdelen"), pad = "/api/cluster/onderdelen", keuze = { hoort: "cloud", soort: "", van: "", zoek: "" };
  /** d = de lijst, o = het onderdeel dat open staat, open = waar het adres naar wijst. */
  let d = null, o = null, open = "", toon = PER_PAGINA(), beurt = 0, straks = 0;
  const kop = "<h2>Alle onderdelen</h2>", bol = (stand) => `<i class="ond-bol ${BOL[stand] ?? ""}" ${BOL[stand] ? `role="img" aria-label="${STAND[stand]}"` : `aria-hidden="true"`}></i>`;
  const naamAanbieder = (r) => (r.aanbieder === "cloud" ? "Je cloud" : r.aanbieder === "manual" ? "Eigen machine" : r.van);
  const plek = (r) => (r.plek ? `${naamAanbieder(r)}, ${r.plek}` : naamAanbieder(r));
  const sub = (r) => [SOORT[r.soort][0], ...(r.soort === "apparaat" ? [waarde("taken", r.draait ?? [])] : [plek(r)]), r.rol ? ROL[r.rol] : "", r.type, r.gb && r.soort !== "server" ? `${nf(r.gb)} GB` : "", r.soort === "server" ? r.ip : ""].filter(Boolean).join(" · ");
  const beeld = (r) => (r.wie === "thuiskopie" ? "huis" : SOORT[r.soort][2]);
  const rij = (r) => `<li><a class="meer-row ond-rij" href="${esc(onderdeelLink(r.id))}">${icoon(beeld(r))}<span class="grow"><b>${esc(r.naam)}</b><small>${esc(sub(r))}</small>${r.anders ? `<small class="ond-let">Staat bij de aanbieder anders</small>` : r.los ? `<small class="ond-let">Kost misschien onnodig geld</small>` : ""}</span>${bol(r.stand)}</a></li>`;

  // ───────── De lijst ─────────
  const past = (r) => (keuze.hoort === "alles" || (keuze.hoort === "kwijt" ? r.los : keuze.hoort === "cloud" ? r.hoort === "cloud" : r.hoort !== "cloud")) && (!keuze.soort || r.soort === keuze.soort) && (!keuze.van || r.aanbieder === keuze.van)
    && (!keuze.zoek || plat(keuze.zoek).split(/\s+/).every((w) => plat([r.naam, sub(r), r.ip, r.id].join(" ")).includes(w)));
  const volgorde = (a, b) => Object.keys(SOORT).indexOf(a.soort) - Object.keys(SOORT).indexOf(b.soort) || a.naam.localeCompare(b.naam, "nl");
  function vakken() {
    const l = d.lijst.filter(past).sort(volgorde), los = d.lijst.filter((r) => r.los), anders = d.lijst.filter((r) => r.anders);
    const opties = (alles, per) => `<option value="">${alles}</option>${per.map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("")}`, uniek = (f) => [...new Map(d.lijst.map(f))];
    const zet = (naam, html) => { const s = root.querySelector(`[data-ond="${naam}"]`); if (s.innerHTML !== html) s.innerHTML = html; s.value = keuze[naam]; };
    zet("soort", opties("Alle soorten", uniek((r) => [r.soort, SOORT[r.soort][1]]).sort((a, b) => Object.keys(SOORT).indexOf(a[0]) - Object.keys(SOORT).indexOf(b[0]))));
    zet("van", opties("Alle aanbieders", uniek((r) => [r.aanbieder, naamAanbieder(r)]).sort((a, b) => a[1].localeCompare(b[1], "nl"))));
    root.querySelector('[data-ond="hoort"]').value = keuze.hoort;
    root.querySelector("[data-stand]").innerHTML = `${anders.length ? `<a class="meer-status warn" href="${esc(onderdeelLink(anders[0].id))}"><i></i><span class="grow"><b>Bij ${esc(anders[0].naam)} klopt iets niet</b><small>Bij de aanbieder staat iets anders dan in je cloud</small></span></a>` : ""}
      ${los.length && keuze.hoort !== "kwijt" ? `<button type="button" class="meer-status" data-kwijt><i></i><span class="grow"><b>${los.length === 1 ? "1 ding kost misschien onnodig geld" : `${los.length} dingen kosten misschien onnodig geld`}</b><small>Niets gebruikt het meer. Bekijk wat het is.</small></span></button>` : ""}`;
    const leeg = d.bezig ? "Je cloud vraagt alles op bij je aanbieders. Dat duurt even." : keuze.hoort === "kwijt" ? "Alles wat er staat, is in gebruik." : keuze.hoort === "account" && !keuze.zoek && !keuze.soort ? "Er staat niets anders in je account." : "Niets gevonden.";
    root.querySelector("[data-lijst]").innerHTML = `${l.length ? `<ul class="meer-group">${l.slice(0, toon).map(rij).join("")}</ul>` : `<p>${leeg}</p>`}${l.length > toon ? `<div class="row-actions"><button type="button" class="ghost" data-meer>Meer laten zien</button></div>` : ""}`;
    root.querySelector("[data-laatst]").innerHTML = d.laatst.length ? `<ul class="meer-group">${d.laatst.map((w) => `<li><a class="meer-row ond-rij" href="${esc(onderdeelLink(w.onderdeel))}"><span class="grow"><b>${esc(w.naam)}</b><small>${esc(watTekst(w))}</small><small>${esc(moment(w.at))}</small></span></a></li>`).join("")}</ul>` : `<p class="muted">Er is nog niets veranderd sinds je cloud dit bijhoudt.</p>`;
    root.querySelector("[data-bron]").innerHTML = bronnen();
  }
  function bronnen() {
    if (d.beheerd) return `<p>Je aanbieder regelt waar je cloud draait. Daarom zie je hier alleen wat je cloud zelf weet.</p>`;
    const per = (b) => {
      if (b.dicht) return b.dicht === "mag-niet" ? "De sleutel wordt geweigerd. Vul bij Aanbieders een nieuwe in." : "Gaf de laatste keer geen antwoord. Je cloud probeert het vanzelf opnieuw.";
      const mag = b.gemist.filter((m) => m.waarom === "mag-niet").map((m) => SOORT[m.soort][1]);
      return mag.length ? `Je sleutel mag dit niet zien: ${mag.join(", ")}.` : b.gemist.length ? "Een deel gaf geen antwoord. Je cloud probeert het vanzelf opnieuw." : "Alles gelezen.";
    };
    return `${d.bij.length ? `<ul class="feature-list">${d.bij.map((b) => `<li><span class="grow">${esc(b.naam)}<small>${esc(per(b))}</small></span><small>${esc(moment(b.at))}</small></li>`).join("")}</ul>` : ""}
      <p class="muted">Je cloud vraagt elk uur aan je aanbieders wat er staat, en ook als hij zelf iets veranderde. Hij verandert daar alleen iets als jij erom vraagt. Van sleutels en wachtwoorden zie je alleen dat ze er zijn.</p>`;
  }
  function tekenLijst() {
    // Zoekveld en keuzes blijven staan terwijl de lijst ververst; daarom tekenen we dat één keer.
    if (!root.querySelector("[data-lijst]")) {
      root.innerHTML = `${kop}<div class="ond-stand" data-stand data-nofold></div>
        <div class="log-keuze"><select data-ond="hoort" aria-label="Van wie het is">${Object.entries(HOORT).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select><select data-ond="soort" aria-label="Welke soort"></select><select data-ond="van" aria-label="Welke aanbieder"></select>
          <input type="search" data-ond="zoek" maxlength="100" placeholder="Zoeken" aria-label="Zoeken in alle onderdelen"></div>
        <div data-lijst></div><h3>Laatst veranderd</h3><div data-laatst></div><h3>Nagekeken per aanbieder</h3><div data-bron></div>`;
      root.querySelector('[data-ond="zoek"]').value = keuze.zoek; foldSections(root);
    }
    vakken();
  }

  // ───────── Eén onderdeel ─────────
  /** "schijf|naam" uit het logboek: wat er vastzat, ook als het er niet meer is. */
  const stukNaam = (t) => t.split("\n").map((x) => { const [soort, ...naam] = x.split("|"); return SOORT[soort] ? `${SOORT[soort][0]} ${naam.join("|")}` : x; }).join(", ");
  const uitLog = (feit, v) => (feit === "maand" ? eur(Number(v)) : feit === "regels" ? v.split("\n").map(regelZin).join(", ") : feit === "aan" ? stukNaam(v) : v.split("\n").map((x) => waarde(feit, x)).join(", "));
  function watTekst(w) {
    if (w.wat === "nieuw") return "Is erbij gekomen"; if (w.wat === "weg") return "Is er niet meer"; if (w.wat === "terug") return "Is er weer";
    const feit = w.wat.replace(/^feit:/, ""), naam = FEIT[feit] && w.wat !== feit ? FEIT[feit] : WAT[feit === "type" ? "formaat" : feit] ?? feit, oud = w.oud === null ? "" : uitLog(feit, w.oud), nieuw = w.nieuw === null ? "" : uitLog(feit, w.nieuw);
    if (!oud) return `${naam}: ${nieuw} erbij`; if (!nieuw) return `${naam}: ${oud} eraf`;
    return `${naam}: eerst ${oud}, nu ${nieuw}`;
  }
  /** Eén gegeven: van wie het komt, en de regel zelf. `lijst` zet ze onder "Volgens Hetzner Cloud" en "Volgens je cloud" bij elkaar. */
  const regel = (naam, inhoud, bron) => [bron, `<li><span class="grow">${esc(naam)}</span><b class="ond-waarde">${inhoud}</b></li>`];
  const lijst = (regels) => [...new Set(regels.map(([b]) => b))].map((b) => `<p class="ond-bron">${esc(b)}</p><ul class="feature-list ond-feiten">${regels.filter((r) => r[0] === b).map((r) => r[1]).join("")}</ul>`).join("");
  function tekenEen() {
    const apparaat = o.soort === "apparaat", opKastje = o.ding === "kastje", van = naamAanbieder(o), hier = "Volgens je cloud", daar = o.daar && o.aanbieder !== "cloud" ? `Volgens ${van}` : hier, f = { ...o.daar?.feiten }, h = { ...o.hier?.feiten }, gebruikt = new Set();
    const bron = (k) => (k in f ? daar : hier), alle = { ...h, ...f }, pak = (k) => { if (!(k in alle)) return null; gebruikt.add(k); return regel(FEIT[k], k === "ipv4" ? kopie(alle[k].join(", ")) : esc(waarde(k, alle[k])), bron(k)); };
    const kopie = (t) => `<button type="button" class="link" data-tekst="${esc(t)}" title="Kopiëren">${esc(t)}</button>`;
    const formaat = [o.type, o.daar?.cpus ? `${nf(o.daar.cpus)} vCPU` : "", o.daar?.ram ? `${nf(o.daar.ram)} GB geheugen` : "", o.gb && o.soort === "server" ? `${nf(o.gb)} GB schijf` : ""].filter(Boolean).join(", ");
    const prijs = o.kosten.maand === null ? "Onbekend" : o.kosten.bij ? `${eur(o.kosten.maand)} en ${eur(o.kosten.bij)} voor adres en schijf` : eur(o.kosten.maand), kost = ["server", "schijf", "kopie", "adres", "overig"].includes(o.soort) && o.aanbieder !== "manual";
    const wie = o.daar ? daar : hier, vol = (l) => l.filter(Boolean);
    const boven = vol([o.stand && !o.weg && regel("Status", esc(STAND[o.stand]), wie), pak("ipv4"), formaat && regel(o.soort === "server" ? "Formaat" : "Soort", esc(formaat), wie), o.gb && o.soort !== "server" && regel("Grootte", `${nf(o.gb)} GB`, wie), pak("rol"), pak("stemsleutel"), pak("doel"), pak("taken"), pak("gezien"), pak("bereikbaar"), pak("kopie-tot"), pak("geldig-tot"), pak("bezet"), kost && regel("Per maand", esc(prijs), hier), pak("versie")]);
    const lang = Object.keys(alle).filter((k) => LANG.has(k)), rest = Object.keys(FEIT).filter((k) => k in alle && !gebruikt.has(k) && !LANG.has(k)).map(pak);
    const meer = vol([o.regio && regel("Plek", esc(o.plek === o.regio ? o.regio : `${o.plek} (${o.regio})`), wie), ...rest, o.gemaakt && regel("Gemaakt op", esc(dag(o.gemaakt)), daar), !apparaat && regel("Nummer bij de aanbieder", kopie(o.nummer), wie), ...Object.entries(o.daar?.labels ?? {}).map(([k, v]) => regel("Label", esc(v ? `${k}: ${v}` : k), daar))]);
    const VERSCHIL = { type: (v) => `Je cloud denkt dat dit formaat ${v.hier} is, bij de aanbieder staat ${v.daar}.`, ipv4: (v) => `Je cloud gebruikt adres ${v.hier}, bij de aanbieder staat ${v.daar}.`, regio: (v) => `Je cloud denkt dat dit in ${v.hier} staat, bij de aanbieder staat ${v.daar}.`, uit: () => "De aanbieder zegt dat deze server uit staat.", weg: () => "De aanbieder kent deze server niet meer." };
    const zin = apparaat && !o.weg ? "Dit is geen server. Staat hij uit, dan werkt je cloud gewoon door." : o.weg ? `Dit is er niet meer sinds ${moment(o.weg)}.` : o.hoort === "rest" ? "Dit is van je cloud geweest, maar niets gebruikt het meer. Het kan geld kosten." : o.hoort === "account" ? (o.los ? "Dit hoort niet bij je cloud en hangt nergens aan. Het kan geld kosten." : "Dit staat in je account, maar je cloud gebruikt het niet.") : "";
    const gelezen = o.gelezen?.dicht || o.gelezen?.mis ? "Je cloud kon dit de laatste keer niet nakijken. Je ziet wat er eerder bekend was." : o.gelezen && o.daar ? `Nagekeken bij ${van}, ${moment(o.gelezen.at)}.` : o.gelezen || o.aanbieder === "cloud" ? "" : "Dit weet je cloud zelf. De aanbieder vertelt er niets over.";
    const log = [...o.log.map((w) => ({ at: w.at, tekst: watTekst(w), door: DOOR[w.door] ?? "" })), ...(o.meer ? [] : o.taken.map((t) => ({ at: t.tot, tekst: TAAK[t.type], door: t.status === "failed" ? "Dit lukte niet" : t.status === "done" ? "" : "Loopt nog" })))].sort((a, b) => b.at - a.at);
    const bezig = o.taken.find((t) => ["pending", "running"].includes(t.status)), loopt = { herstart: "Deze server start opnieuw. Dat duurt een paar minuten.", spawn: "Deze server wordt gemaakt.", remove: "Deze server wordt weggehaald.", move: "Deze server wordt vervangen." }[bezig?.type] ?? "", knoppen = aanpassen.knoppen(o);
    root.innerHTML = `<h2>${esc(o.naam)}</h2><p class="muted" data-nofold>${esc(apparaat ? SOORT.apparaat[0] : `${SOORT[o.soort][0]} · ${plek(o)}`)}</p>
      ${o.verschil.map((v) => `<p class="note" data-nofold>${esc(VERSCHIL[v.wat](v))}</p>`).join("")}${zin ? `<p class="${apparaat && !o.weg ? "muted" : "note"}" data-nofold>${esc(zin)}</p>` : ""}${loopt ? `<p class="note" data-nofold>${loopt}</p>` : ""}${aanpassen.wegknop(o) ? `<div class="row-actions" data-nofold>${aanpassen.wegknop(o)}</div>` : ""}
      <div data-nofold>${lijst(boven)}${apparaat && !o.weg ? `<div class="row-actions">${[alle.taken?.includes("beslist") && ["meebeslissen", "Meebeslissen"], alle.taken?.includes("kopie") && !opKastje && ["thuiskopie", "Kopie thuis"], opKastje && ["kastjes", "Kastjes thuis"], o.wie !== "thuiskopie" && !opKastje && ["toestellen", "Toestellen"]].filter(Boolean).map(([naar, tekst]) => `<a class="btn ghost" href="#instellingen/${naar}">${tekst}</a>`).join("")}</div>` : ""}</div>
      ${knoppen ? `<h3>Onderdeel aanpassen</h3><div class="row-actions">${knoppen}</div>${aanpassen.maatregel(o)}` : ""}
      ${apparaat ? "" : `<h3 data-state="${o.aan.length || ""}">Zit vast aan</h3>${o.aan.length ? `<ul class="meer-group">${o.aan.sort(volgorde).map(rij).join("")}</ul>` : `<p class="muted">Dit zit nergens aan vast.</p>`}`}
      ${lang.map((k) => `<h3 data-state="${[alle[k]].flat().length}">${FEIT[k]}</h3><ul class="ond-lang">${[alle[k]].flat().map((r) => `<li>${esc(k === "regels" ? regelZin(r) : r)}</li>`).join("")}</ul>`).join("")}
      ${meer.length ? `<h3>Meer gegevens</h3><div>${lijst(meer)}</div>` : ""}
      <h3 data-state="${log.length || ""}">Wat er veranderde</h3>${log.length ? `<ul class="feature-list ond-log">${log.map((w) => `<li><span class="grow">${esc(w.tekst)}<small>${esc(w.door ? `${moment(w.at)}. ${w.door}.` : moment(w.at))}</small></span></li>`).join("")}</ul>${o.meer ? `<button type="button" class="ghost" data-ouder>Ouder laten zien</button>` : ""}` : `<p class="muted">Er is niets veranderd sinds ${esc(dag(o.eerst))}. Vanaf toen houdt je cloud dit bij.</p>`}
      ${o.ruw.length ? `<h3 data-state="${o.ruw.length}">Alle technische gegevens</h3><div><p class="muted">Precies wat ${esc(van)} erover zegt. Sleutels en wachtwoorden staan er niet bij.</p><dl class="ond-ruw">${o.ruw.slice(0, ruwTot).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
        <div class="row-actions">${o.ruw.length > ruwTot ? `<button type="button" class="ghost" data-ruw>Meer laten zien</button>` : ""}<button type="button" class="ghost" data-kopie>Alles kopiëren</button></div></div>` : ""}
      ${gelezen ? `<p class="muted" data-nofold>${esc(gelezen)}</p>` : ""}${delen.tickets.aan() ? `<div class="row-actions" data-nofold><button type="button" class="ghost" data-ticket>Ticket maken</button></div>` : ""}`;
    foldSections(root, vouw);
  }
  const vouw = {}; let ruwTot = RUW;
  const alsTekst = () => [`${SOORT[o.soort][0]} ${o.naam}`, plek(o), ...Object.entries({ ...o.hier?.feiten, ...o.daar?.feiten }).map(([k, v]) => `${FEIT[k]}: ${k === "regels" ? v.map(regelZin).join("; ") : waarde(k, v)}`), "", ...o.ruw.map(([k, v]) => `${k}: ${v}`)].join("\n");

  // ───────── Openen en verversen ─────────
  const doel = () => { try { return decodeURIComponent(location.hash.split("/")[2] ?? ""); } catch { return ""; } };
  async function laad() {
    const nr = ++beurt, wat = open, n = await api(wat ? `${pad}/${encodeURIComponent(wat)}` : pad);
    if (nr !== beurt || wat !== open) return false;
    if (wat) o = n; else d = n;
    return true;
  }
  function teken() {
    if (open) return tekenEen();
    if (!d.enabled) { root.innerHTML = `${kop}<p class="muted">Deze cloud draait op één eigen server. Er is niets bij een aanbieder om te laten zien.</p>`; return; }
    tekenLijst();
  }
  async function show() {
    if (!me()?.owner) { root.innerHTML = `${kop}<p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    let naar = doel();
    // "bij:hetzner": de lijst met alles bij die aanbieder, zoals vanuit Aanbieders.
    // "kwijt": alleen wat misschien onnodig geld kost, zoals vanuit Kosten.
    if (naar === "kwijt" || naar.startsWith("bij:")) { Object.assign(keuze, { hoort: naar === "kwijt" ? "kwijt" : "alles", soort: "", van: naar === "kwijt" ? "" : naar.slice(4), zoek: "" }); toon = PER_PAGINA(); if (root.querySelector('[data-ond="zoek"]')) root.querySelector('[data-ond="zoek"]').value = ""; naar = ""; }
    const anders = naar !== open; open = naar;
    if (anders) { ruwTot = RUW; delete vouw.open; root.innerHTML = open ? "" : kop; root.scrollIntoView?.({ block: "start" }); }
    if (open ? o && (o.id === open || o.wie === open) : d) teken(); else root.innerHTML = `${kop}<p class="muted">Bezig met laden…</p>`;
    try { if (await laad()) teken(); } catch (e) { root.innerHTML = `${kop}<p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("kwijt" in b.dataset) { Object.assign(keuze, { hoort: "kwijt", soort: "", van: "", zoek: "" }); root.querySelector('[data-ond="zoek"]').value = ""; toon = PER_PAGINA(); return vakken(); }
    if ("meer" in b.dataset) { toon += PER_PAGINA() * 2; return vakken(); }
    if ("doe" in b.dataset) return aanpassen.doe(b.dataset.doe, o);
    if ("ticket" in b.dataset) return delen.tickets.nieuw({ dingen: [{ soort: "onderdelen", id: o.id, titel: o.naam }] });
    if ("ruw" in b.dataset) { ruwTot = Infinity; return teken(); }
    if ("tekst" in b.dataset || "kopie" in b.dataset) return melding(await kopieer("kopie" in b.dataset ? alsTekst() : b.dataset.tekst, window.EigenPhone) ? "Gekopieerd. Je kunt het nu ergens plakken." : "Kopiëren lukte niet.");
    if ("ouder" in b.dataset) { b.disabled = true; try { const n = await api(`${pad}/${encodeURIComponent(open)}?voor=${o.log.at(-1).id}`); o.log.push(...n.log); o.meer = n.meer; teken(); } catch (err) { melding(err.message); b.disabled = false; } }
  });
  root.addEventListener("change", (e) => { const k = e.target.dataset.ond; if (k && k !== "zoek") { keuze[k] = e.target.value; toon = PER_PAGINA(); vakken(); } });
  root.addEventListener("input", (e) => { if (e.target.dataset.ond !== "zoek") return; clearTimeout(straks); straks = setTimeout(() => { keuze.zoek = e.target.value.trim(); toon = PER_PAGINA(); vakken(); }, 200); });

  /** Tikken op verversen vraagt het opnieuw aan de aanbieders. Zolang dat loopt kijken we elke paar tellen mee. */
  houdBij("onderdelen", async (knop) => {
    if (!me()?.owner || (d && !d.enabled)) return false;
    if (knop) await api(`${pad}/nu`, { method: "POST", body: {} }).catch(() => {});
    if (knop && open) await new Promise((r) => setTimeout(r, 1500));
    const was = JSON.stringify(open ? o : d), ouder = open && o?.log.length > 12;
    if (!ouder && await laad() && JSON.stringify(open ? o : d) !== was) teken();
    return open ? !!o?.taken.some((t) => ["pending", "running"].includes(t.status)) : !!d?.bezig;
  });
  return { show };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "onderdelen") void d.show(); } };
