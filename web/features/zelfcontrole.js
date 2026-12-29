// Zelfcontrole (Instellingen, Hulp): je telefoon loopt zelf na of alles echt werkt. Wat alleen de app kan zien doet Zelfcontrole.java (de brug
// `zelfcontrole` op window.EigenPhone); de rest gebeurt hier. De cloud bewaart de laatste uitslag van elke telefoon (src/zelfcontrole), zodat je
// hem ook op je computer ziet. Er wordt alleen gekeken: er verandert niets, en wat uit staat gaat niet aan.
//
// Iets erbij nakijken: een regel in DELEN (ook in src/zelfcontrole/index.ts), de zinnen in ZINNEN, en een functie in KIJK of een uitkomst uit de app.
import { icoon } from "/shared/iconen.js";
import { kopieer } from "/shared/probleem.js";
import { magNiet } from "/shared/mag.js";
import { houdtTegen, weigering } from "/shared/updateweigering.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

const app = window.EigenPhone ?? null, kan = typeof app?.zelfcontrole === "function", DAG = 864e5;
const nf = (n) => Number(n ?? 0).toLocaleString("nl-NL");
const dagVan = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
const uur = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
/** "vandaag om 14:20" of "op 12 december"; zonder `op` voor achter "van". */
function wanneer(ms, op = true) {
  const toen = new Date(ms).toDateString();
  return toen === new Date().toDateString() ? `vandaag om ${uur(ms)}` : toen === new Date(Date.now() - DAG).toDateString() ? `gisteren om ${uur(ms)}` : op ? `op ${dagVan(ms)}` : dagVan(ms);
}
const inMinuten = (min) => (min < 1 ? "net nog" : min === 1 ? "1 minuut geleden" : min < 120 ? `${min} minuten geleden` : `${Math.round(min / 60)} uur geleden`);

/** Wat er nagekeken wordt: hoe het heet, het icoon, de groep, en of alleen de eigenaar het heeft. */
const DELEN = {
  fotos: ["Foto's", "foto", "gegevens"], mail: ["Mail", "mail", "gegevens"], agenda: ["Agenda", "agenda", "gegevens"], contacten: ["Contacten", "contacten", "gegevens"],
  kopie: ["Kopie op deze telefoon", "bewaar", "gegevens", true], herstelblad: ["Herstelblad", "print", "gegevens", true],
  verbinding: ["Verbinding", "wereld", "app"], achtergrond: ["Op de achtergrond", "klok", "app"], offline: ["Zonder internet", "offline", "app"],
  meebeslissen: ["Meebeslissen", "recht", "app", true], bijwerken: ["Bijwerken van de app", "ophalen", "app"], meldingen: ["Meldingen", "bel", "app"],
};
/** Wat op dit moment aan een mens gevraagd wordt, telt daarna zo lang mee (in dagen). */
const GELDIG = { kopie: 90, offline: 90, herstelblad: 180 };
/** Wat er zonder verbinding te openen moet zijn: de naam, de keuze bij Offline, de app (src/rechten) en het adres. */
const ZONDER = {
  begin: ["de app zelf"], mail: ["je mail", "mail"], bericht: ["je nieuwste mail", "mail"], agenda: ["je agenda", "calendar"], taken: ["je taken", "notes"], notities: ["je notities", "notes"],
  contacten: ["je contacten", "contacts"], fotos: ["je foto's", "photos"],
};
const wacht = (ms) => new Promise((r) => setTimeout(r, ms));
const som = (l) => new Intl.ListFormat("nl-NL", { type: "conjunction" }).format(l);

const TOEGANG = "Android laat de app er niet bij. Zet het aan bij Machtigingen, in de instellingen van de app.", LOGIN = "De app is op de achtergrond niet ingelogd. Log uit en log opnieuw in.";
const STRAKS = "Je telefoon was nog bezig met bijwerken. Kijk het straks nog een keer na.", GEENLIJN = "Kon niet, want er was geen verbinding met je cloud.", FOUT = (n, d) => d.fout || "Er ging iets mis. Probeer het nog een keer.";
/** Per onderdeel de zin bij een uitkomst. De app geeft de code en de getallen, zodat de zin ook in het Engels klopt. */
const ZINNEN = {
  verbinding: { ok: (n) => `De app komt ook zonder dit scherm bij je cloud, in ${nf(n.ms)} milliseconden.`, login: () => LOGIN, fout: FOUT },
  achtergrond: {
    ok: (n) => `Android liet de app zelf werken, ${inMinuten(n.min)} voor het laatst.`, lang: (n) => `De app werkt vanzelf, maar lag ${nf(n.uur)} uur stil. Zet hem bij Batterij op Onbeperkt.`,
    beperkt: () => "Android laat de app niets doen als hij dicht is. Zet hem bij Batterij op Onbeperkt.", stil: (n) => `De app werkte al ${nf(n.uur)} uur niet vanzelf. Zet hem bij Batterij op Onbeperkt.`,
    nieuw: () => "Je telefoon of de app is net opnieuw gestart. Over een paar uur is dit te zeggen.",
  },
  fotos: {
    ok: (n) => `${n.n === 1 ? "Je nieuwste foto staat" : `Je ${nf(n.n)} nieuwste foto's staan`} in je cloud. Eén ervan kwam precies gelijk terug.${n.nog > 0 ? ` Er wachten er nog ${nf(n.nog)}.` : ""}`,
    bewerkt: (n) => `Je nieuwste foto's staan in je cloud. ${n.bewerkt === 1 ? "Eén ervan heb je" : `${nf(n.bewerkt)} ervan heb je`} later op je telefoon bewerkt, en die versie staat er niet in.`,
    ontbreekt: (n) => `Van je ${nf(n.n)} nieuwste foto's ${n.mis === 1 ? "staat er 1 niet" : `staan er ${nf(n.mis)} niet`} in je cloud. Laat ze op je telefoon staan.`,
    geen: (n) => `Van je ${nf(n.n)} nieuwste foto's staat er geen in je cloud. Laat ze op je telefoon staan.`, terug: () => "Een foto kwam niet hetzelfde terug uit je cloud. Laat je foto's op je telefoon staan.",
    leeg: (n) => (n.nog > 0 ? `Er is nog geen foto in je cloud gezet. Er wachten er ${nf(n.nog)}.` : "Er is nog geen foto om na te kijken."), cloud: () => "Je cloud is ouder dan de app. Werk eerst je cloud bij.",
    toegang: () => TOEGANG, login: () => LOGIN, verbinding: () => GEENLIJN, fout: FOUT,
  },
  mail: { ok: (n) => `Je nieuwste mail is van ${wanneer(n.van, false)}, en gaat open.`, open: () => "Je nieuwste mail gaat niet open.", leeg: () => "Er is nog geen mail om te openen.", verbinding: () => GEENLIJN, fout: FOUT },
  agenda: {
    ok: (n) => (n.n === 1 ? "Je afspraak staat op je telefoon en in je cloud, precies gelijk." : `${nf(n.n)} afspraken staan op je telefoon en in je cloud, precies gelijk.`), heen: (n) => `${nf(n.n)} afspraken van je telefoon staan in je cloud.`,
    wacht: (n) => `Bijna gelijk: ${nf(n.wacht)} van je telefoon moet nog naar je cloud.`, verschil: (n) => `Bij ${nf(n.mis)} van de ${nf(n.n)} afspraken is je telefoon anders dan je cloud.`,
    bezig: () => STRAKS, toegang: () => TOEGANG, login: () => LOGIN, verbinding: () => GEENLIJN, fout: FOUT,
  },
  contacten: {
    ok: (n) => (n.n === 1 ? "Je contact staat op je telefoon en in je cloud, precies gelijk." : `${nf(n.n)} contacten staan op je telefoon en in je cloud, precies gelijk.`), heen: (n) => `${nf(n.n)} contacten van je telefoon staan in je cloud.`,
    wacht: (n) => `Bijna gelijk: ${nf(n.wacht)} van je telefoon moet nog naar je cloud.`, verschil: (n) => `Bij ${nf(n.mis)} van de ${nf(n.n)} contacten is je telefoon anders dan je cloud.`,
    bezig: () => STRAKS, toegang: () => TOEGANG, login: () => LOGIN, verbinding: () => GEENLIJN, fout: FOUT,
  },
  kopie: {
    ok: (n) => `De kopie van ${wanneer(n.van, false)} gaat open, met ${nf(n.mails)} mails en ${nf(n.afspraken)} afspraken. Van ${nf(n.proef)} bestanden klopt de inhoud.`, vinger: () => "Je vingerafdruk of pincode opent de kopie. Je telefoon kijkt dan of alles leesbaar is.",
    stuk: (n) => `${nf(n.stuk)} van de ${nf(n.proef)} bekeken bestanden zijn niet te lezen. Haal de kopie weg en zet hem opnieuw aan.`, database: () => "De kopie gaat niet open. Haal hem weg en zet hem opnieuw aan.",
    sleutel: () => "De telefoon heeft de sleutel van de kopie niet meer. Zet de kopie opnieuw aan.", vol: () => "Er is te weinig ruimte op je telefoon.", login: () => LOGIN,
    oud: (n) => `De kopie is ${nf(n.dagen)} dagen oud. Leg je telefoon 's nachts aan de lader, op wifi.`, bezig: () => "De kopie wordt nog opgehaald.", fout: FOUT,
  },
  herstelblad: {
    ok: () => "Met de sleutel op je blad kwamen je instellingen terug uit je opslag.", blad: () => "Pak je blad erbij. Beheer haalt er je instellingen mee op, zoals een nieuwe telefoon dat zou doen.",
    beheer: () => "Zet eerst je cloud in Beheer op deze telefoon. Daar druk je ook je blad af.", deels: (n) => `Je blad opent ${nf(n.open)} van de ${nf(n.plekken)} opslagplaatsen. Druk het in Beheer opnieuw af.`,
    opslag: () => "Met je blad kwam Beheer niet bij je opslag. Druk het in Beheer opnieuw af.", ander: () => "Je hebt een ander of ouder blad. Pak je nieuwste, of maak in Beheer een nieuw blad.",
  },
  offline: {
    ok: (n) => (n.seconden === undefined ? "Zonder verbinding ging alles open." : `Zonder verbinding ging alles open. Daarna was je cloud er na ${nf(n.seconden)} seconden weer.`), vlieg: () => "Zet even de vliegtuigstand aan. Je telefoon kijkt dan of alles toch opengaat.",
    bezig: () => "Je telefoon zet nog alles klaar. Kijk het straks nog een keer na.",
    ontbreekt: (n, d) => `Zonder verbinding ging dit niet open: ${som((d.wat ?? []).map((w) => ZONDER[w]?.[0] ?? w))}.`, terug: () => "Zonder verbinding ging alles open, maar daarna kwam je cloud niet terug.",
  },
  meebeslissen: {
    ok: (n) => `Je cloud bereikt deze telefoon ${nf(n.procent)}% van de tijd.`, laag: (n) => `Je cloud bereikt deze telefoon maar ${nf(n.procent)}% van de tijd. Voor meebeslissen is dat te weinig.`, meten: () => "Je cloud meet nog hoe vaak je telefoon bereikbaar is.",
    stil: () => "Android zet de app stil als je telefoon ligt. Dan telt hij niet mee.", weg: () => "Je cloud ziet deze telefoon nu niet.", los: () => "Je cloud kent deze telefoon niet meer. Koppel hem opnieuw.", verbinding: () => GEENLIJN, fout: FOUT,
  },
  bijwerken: {
    ok: (n) => `Je hebt de nieuwste versie. Gekeken ${wanneer(n.van)}.`, nieuw: () => "Er is een nieuwe versie. Die komt vanzelf, of tik bij Telefoon op Nu bijwerken.", oud: (n) => `De app keek al ${nf(n.dagen)} dagen niet of er een nieuwe versie is.`,
    toestaan: () => "Android moet de app nog toestaan om updates te installeren.", fout: FOUT,
    tegen: () => "Google houdt de nieuwe versie van de app tegen. Alles blijft gewoon werken.", google: () => "Google kon de nieuwe versie van de app nog niet controleren. De app probeert het vanzelf opnieuw.",
  },
  meldingen: { ok: () => "Android laat meldingen van de app door.", toegang: () => "Ze staan aan in de app, maar Android houdt ze tegen. Zet ze aan in de instellingen van de app." },
};
const MERK = { goed: ["Goed", "goed"], let: ["Let op", "onbekend"], mis: ["Niet goed", "slecht"], later: ["Later", "onbekend"], doen: ["", ""], uit: ["Uit", "onbekend"] };

function createZelfcontrole({ api, esc, section, me, houdBij, metTerugknop }, delen) {
  const root = section("zelfcontrole", "Zelfcontrole"), fold = { open: null };
  /** Wat de cloud bewaarde, wat deze telefoon nu weet (id: uitkomst), en welke onderdelen nog bezig zijn. */
  let cloud = null, hier = {}, bezig = new Set(), was = "", niet = "", kies = true;
  const info = () => { try { return JSON.parse(app.info()) ?? {}; } catch { return {}; } };
  const uitkomst = (id, stand, code, meer = {}) => ({ id, stand, code, op: Date.now(), ...meer });
  const mijn = () => Object.keys(DELEN).filter((id) => !DELEN[id][3] || me()?.owner);
  const zin = (d) => { try { return ZINNEN[d.id][d.code](d.n ?? {}, d); } catch { return d.fout ?? ""; } };

  // ───────── Nakijken wat geen telefoon nodig heeft ─────────
  const KIJK = {
    async mail() {
      const l = await api(`/api/mail/messages?folder=inbox&limit=1${delen.postvakken.meer() ? "&postvak=alle" : ""}`), m = l[0]; if (!m) return ["later", "leeg"];
      try { await api(`/api/mail/messages/${m.id}/bekijk`); } catch { return ["mis", "open"]; }
      return ["goed", "ok", { n: { van: new Date(m.date).getTime() } }];
    },
    async meebeslissen() {
      const h = typeof app.scheids === "function" ? JSON.parse(app.scheids()) : null; if (!h?.aan) return ["uit", "uit"];
      const s = await api("/api/cluster/telefoon"), t = s.telefoons.find((x) => x.id === h.id);
      if (!t) return ["mis", "los"]; if (!h.vrij) return ["mis", "stil"]; if (!t.er) return ["mis", "weg"]; if (t.procent === null) return ["later", "meten"];
      return t.procent < s.eis.procent ? ["let", "laag", { n: { procent: t.procent } }] : ["goed", "ok", { n: { procent: t.procent, dagen: t.dagen ?? 0 } }];
    },
    bijwerken() {
      const u = info().updates, s = u?.status ?? {}; if (!u?.on) return ["uit", "uit"];
      if (s.auto && s.canInstall === false) return ["mis", "toestaan"];
      const niet = s.available ? weigering(s) : null; if (niet) return houdtTegen(niet) ? ["mis", "tegen"] : ["let", "google"];
      if (s.error) return ["mis", "fout", { fout: String(s.error).slice(0, 300) }]; if (s.available) return ["let", "nieuw"];
      const dagen = s.checked ? Math.floor((Date.now() - s.checked) / DAG) : 0; return dagen >= 2 ? ["let", "oud", { n: { dagen } }] : ["goed", "ok", { n: { van: s.checked || Date.now() } }];
    },
    meldingen() { const n = info().notify; return !n?.all ? ["uit", "uit"] : n.permitted === false ? ["mis", "toegang"] : ["goed", "ok"]; },
    kopie() {
      const k = info().kopie; if (!k?.aan) return ["uit", "uit"];
      if (k.reden === "vol" || k.reden === "inlog") return ["mis", k.reden === "vol" ? "vol" : "login"]; if (!k.heel || k.bezig) return ["later", "bezig"];
      const dagen = Math.floor((Date.now() - k.heel) / DAG); return dagen > (k.week ? 9 : 3) ? ["mis", "oud", { n: { dagen } }] : geldt("kopie") ?? ["doen", "vinger"];
    },
    async offline() { const s = await Promise.race([delen.offline.message("status").catch(() => ({})), wacht(5000)]); if (!s) return ["later", "bezig"]; return !s.config?.enabled ? ["uit", "uit"] : geldt("offline") ?? ["doen", "vlieg"]; },
    herstelblad() { return !info().console ? ["doen", "beheer"] : blad() ?? ["doen", "blad"]; },
  };
  /** Deed je dit zelf nog niet te lang geleden, dan geldt die uitslag nog. Iets wat toen niet goed was ook, tot je het opnieuw doet. */
  const geldt = (id) => { const d = hier[id]; return d && !["doen", "uit", "later"].includes(d.stand) && d.code !== "oud" && Date.now() - d.op < GELDIG[id] * DAG ? d : null; };
  /** De uitslag uit Beheer op deze telefoon, als die over deze cloud ging. */
  function blad() {
    try { const b = JSON.parse(app.zelfcontroleBlad()), h = location.hostname; return b?.code && (h === b.cloud || h.endsWith(`.${b.cloud}`)) && Date.now() - b.op < GELDIG.herstelblad * DAG ? { id: "herstelblad", stand: b.stand, code: b.code, op: b.op, n: b.n } : null; } catch { return null; }
  }
  async function kijk(id) {
    let r; try { r = await KIJK[id](); } catch (e) { r = navigator.onLine ? ["mis", "fout", { fout: String(e.message).slice(0, 300) }] : ["later", "verbinding"]; }
    return Array.isArray(r) ? uitkomst(id, ...r) : r;
  }

  // ───────── Alles nalopen ─────────
  let appKlaar = null;
  function neem(d) { if (!DELEN[d?.id]) return; hier[d.id] = { op: Date.now(), ...d }; bezig.delete(d.id); teken(); }
  async function alles() {
    if (bezig.size) return;
    const van = mijn(); bezig = new Set(van); niet = ""; kies = true; teken();
    // De app meldt elke uitkomst zodra hij er is. Blijft hij hangen, dan zeggen we dat na vijf minuten.
    const klaar = new Promise((r) => { appKlaar = r; setTimeout(r, 5 * 60_000); }); app.zelfcontrole();
    await Promise.all([klaar, ...van.filter((id) => KIJK[id]).map(async (id) => neem(await kijk(id)))]);
    for (const id of [...bezig]) neem(uitkomst(id, "later", "bezig")); bezig.clear();
    kies = true; teken(); await bewaar();
  }
  async function bewaar() {
    const l = mijn().map((id) => hier[id]).filter(Boolean); if (!l.length || !navigator.onLine) return;
    try { await api("/api/zelfcontrole", { method: "PUT", body: { versie: info().version ?? "", delen: l } }); niet = ""; cloud = await api("/api/zelfcontrole"); was = JSON.stringify(cloud); } catch (e) { niet = e.message; }
    teken();
  }
  /** Iets wat je zelf even deed: meteen in beeld en in je cloud. */
  function gedaan(d) { kies = true; neem(d); void bewaar(); }

  addEventListener("eigenphone", (e) => {
    const d = e.detail; if (d?.type !== "zelfcontrole") return;
    if (d.klaar) appKlaar?.(); else if (bezig.size) neem(d.deel); else gedaan(d.deel);
  });

  // ───────── Zonder internet ─────────
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "zelfDlg"; document.body.append(dlg);
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-dicht]")) dlg.close(); });
  const venster = (html) => { dlg.innerHTML = `<div class="row"><h2 class="grow">Zonder internet</h2><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>${html}`; };
  /** Komt dit van je telefoon, en is het te lezen? De service worker zegt erbij of het van hier is. */
  async function vanHier(pad, api = true) { try { const r = await fetch(pad, { credentials: "same-origin" }); return r.ok && (!api || r.headers.get("X-Eigen-Bewaard") === "1") ? r : null; } catch { return null; } }
  /** Antwoordt je cloud zelf? Dit adres wordt nooit op je telefoon bewaard. */
  const uitDeCloud = async () => { try { return (await fetch("/api/stand", { credentials: "same-origin" })).ok; } catch { return false; } };
  /** Niet elke telefoon vertelt de pagina meteen dat de verbinding weg is: antwoordt je cloud twee keer niet, dan is hij ook weg. */
  const isWeg = async () => { if (!navigator.onLine) return true; if (await uitDeCloud()) return false; await wacht(500); return !await uitDeCloud(); };
  /** Alles openen zoals de app dat doet. Geeft de namen terug van wat er niet is. */
  async function proefZonder(config) {
    const nu = new Date(), dag = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate()).getTime(), lijst = `/api/mail/messages?folder=inbox&limit=200${delen.postvakken.meer() ? "&postvak=alle" : ""}`;
    const pad = { mail: lijst, agenda: `/api/events?from=${dag}&to=${dag + 7 * DAG}`, taken: "/api/taken?aantal=200", notities: "/api/notities?aantal=200", contacten: "/api/contacts", fotos: "/api/photos?limit=500" };
    const mist = [], stukken = [...document.querySelectorAll("script[src], link[rel=stylesheet]")].map((x) => x.src || x.href).filter((u) => new URL(u).origin === location.origin);
    if (!await vanHier("/api/me") || (await Promise.all(["/", ...stukken].map((u) => vanHier(u, false)))).includes(null)) mist.push("begin");
    let n = 1;
    for (const id of Object.keys(pad).filter((id) => config[ZONDER[id][1]] && !magNiet(me(), `app-${id}`))) {
      const r = await vanHier(pad[id]); n++; if (!r) { mist.push(id); continue; }
      const eerste = id === "mail" && (await r.json())[0]; if (eerste) { n++; if (!await vanHier(`/api/mail/messages/${eerste.id}`)) mist.push("bericht"); }
    }
    return { mist, n };
  }
  async function zonder() {
    dlg.showModal(); metTerugknop(dlg); const open = () => dlg.open;
    venster(`<p role="status">Je telefoon zet alles klaar…</p>`);
    let s; for (let i = 0; open() && i < 60; i++) { s = await delen.offline.message("status").catch(() => null); if (s?.voorraad?.klaar && !s.voorraad.bezig) break; await wacht(1000); }
    if (!open()) return;
    if (!s?.voorraad?.klaar) return venster(`<p class="error" role="alert">Je telefoon is nog bezig met klaarzetten. Laat de app even open, en probeer het straks nog eens.</p>`);
    venster(`<p><b>Zet nu de vliegtuigstand aan.</b> Veeg daarvoor van boven naar beneden, en tik op het vliegtuigje.</p><p>Blijft wifi aan, zet die dan ook uit. Deze app gaat vanzelf verder.</p><p class="muted" role="status">Wachten tot de verbinding weg is…</p>`);
    while (open() && !await isWeg()) await wacht(700);
    if (!open()) return;
    venster(`<p role="status">De verbinding is weg. Je telefoon opent nu alles…</p>`);
    const { mist, n } = await proefZonder(s.config), goed = !mist.length;
    let d = goed ? uitkomst("offline", "goed", "ok", { n: { n } }) : uitkomst("offline", "mis", "ontbreekt", { n: { n }, wat: mist }); neem(d);
    venster(`<p><b>${goed ? "Alles ging open." : "Niet alles ging open."}</b> ${goed ? "" : esc(zin(d))}</p><p><b>Zet de vliegtuigstand weer uit.</b> Dan kijkt je telefoon of je cloud vanzelf terugkomt.</p><p class="muted" role="status">Wachten op verbinding…</p>`);
    while (open() && !navigator.onLine && !await uitDeCloud()) await wacht(700);
    if (open()) {
      const begin = Date.now(); let terug = false; while (open() && !(terug = await uitDeCloud()) && Date.now() - begin < 60_000) await wacht(500);
      if (terug && goed) d = uitkomst("offline", "goed", "ok", { n: { n, seconden: Math.max(1, Math.round((Date.now() - begin) / 1000)) } }); else if (goed && open()) d = uitkomst("offline", "mis", "terug");
      if (open()) { dlg.close(); melding(d.stand === "goed" ? "Zonder internet werkt alles, en je cloud is er weer." : "Klaar met nakijken."); }
    }
    gedaan(d);
  }

  // ───────── Tonen ─────────
  const instellingen = `<button type="button" class="ghost" data-doe="app">Instellingen van de app</button>`, naar = (sec, tekst) => `<a class="btn ghost" href="#instellingen/${sec}">${tekst}</a>`, doe = (wat, tekst) => `<button type="button" class="ghost" data-doe="${wat}">${tekst}</button>`;
  /** Wat je kunt doen bij een uitkomst: een knop, of niets. */
  function knop(d) {
    if (d.id === "kopie") return d.code === "vinger" || geldt("kopie") ? doe("kopie", d.code === "vinger" ? "Nakijken" : "Nog een keer") : ["mis"].includes(d.stand) ? naar("telefoon", "Naar Telefoon") : "";
    if (d.id === "offline") return d.stand === "uit" ? "" : doe("offline", d.code === "vlieg" ? "Beginnen" : "Nog een keer");
    if (d.id === "herstelblad") return d.code === "beheer" ? naar("naarapp", "Beheer in de app") : doe("blad", d.code === "blad" ? "Nakijken" : "Nog een keer");
    if (d.code === "toegang" || d.id === "achtergrond" && ["mis", "let"].includes(d.stand)) return instellingen;
    if (d.id === "bijwerken" && d.code === "toestaan") return doe("installeren", "Toestaan");
    if (d.id === "bijwerken" && d.code === "tegen") return doe("watnu", "Wat nu?");
    if (d.id === "bijwerken" && d.stand !== "goed") return naar("telefoon", "Naar Telefoon");
    return d.id === "meebeslissen" && ["mis", "let"].includes(d.stand) ? naar("meebeslissen", "Naar Meebeslissen") : "";
  }
  const nogBezig = (id) => `<li data-teken="${DELEN[id][1]}"><div><span class="sv-naam"><b>${DELEN[id][0]}</b><small>Wordt nagekeken…</small></span></div></li>`;
  function rij(d, eigen) {
    const [naam, teken] = DELEN[d.id], [woord, toon] = MERK[d.stand], bij = eigen ? knop(d) : "", oud = GELDIG[d.id] && !["doen", "uit", "later"].includes(d.stand) && Date.now() - d.op > DAG ? ` Nagekeken ${wanneer(d.op)}.` : "";
    return `<li data-teken="${teken}" data-deel="${d.id}" data-stand="${d.stand}"><div><span class="sv-naam"><b>${naam}</b><small>${esc(zin(d))}${oud}</small></span>${woord ? `<span class="sv-merk ${toon}">${woord}</span>` : ""}</div>${bij ? `<div class="row-actions">${bij}</div>` : ""}</li>`;
  }
  const inHetKort = (l) => { const mis = l.filter((d) => d.stand === "mis").length, telt = l.filter((d) => ["goed", "let", "mis"].includes(d.stand)).length; return mis ? (mis === 1 ? "1 onderdeel is niet goed" : `${mis} onderdelen zijn niet goed`) : telt ? "Alles wat nagekeken is, werkt" : "Nog niets nagekeken"; };
  const uitRegel = (l) => { const uit = l.filter((d) => d.stand === "uit").map((d) => DELEN[d.id][0]); return uit.length ? `<p class="muted" data-nofold><small>Staat uit, dus niet nagekeken: ${som(uit)}.</small></p>` : ""; };

  function blokken() {
    const van = mijn().filter((id) => hier[id] || bezig.has(id)), l = van.filter((id) => !bezig.has(id)).map((id) => hier[id]), loopt = (g) => van.filter((id) => bezig.has(id) && DELEN[id][2] === g).map(nogBezig).join("");
    const blok = (naam, kop, teken, rijen, stand) => (rijen ? `<h3 data-blok="${naam}" data-teken="${teken}" data-state="${stand}">${kop}</h3><ul class="sv-lijst">${rijen}</ul>` : "");
    const mis = l.filter((d) => d.stand === "mis"), zelf = l.filter((d) => d.stand === "doen"), rest = (g) => l.filter((d) => ["goed", "let", "later"].includes(d.stand) && DELEN[d.id][2] === g);
    const groep = (g, kop, teken) => blok(g, kop, teken, rest(g).map((d) => rij(d, true)).join("") + loopt(g), loopt(g) ? "Bezig" : rest(g).every((d) => d.stand === "goed") ? "Goed" : "Let op");
    return `${blok("mis", "Niet goed", "let-op", mis.map((d) => rij(d, true)).join(""), mis.length)}${blok("zelf", "Dit doe je zelf even", "hand", zelf.map((d) => rij(d, true)).join(""), zelf.length)}
      ${groep("gegevens", "Je gegevens", "bewaar")}${groep("app", "De app en je cloud", "telefoon")}${bezig.size ? "" : uitRegel(l)}`;
  }
  /** De uitslag van een telefoon zoals je cloud hem bewaarde, om te lezen. */
  const vanCloud = (u) => `<h3 data-teken="telefoon" data-state="${u.delen.some((d) => d.stand === "mis") ? "Niet goed" : "Goed"}">${esc(u.naam)}</h3><div><p class="muted">${inHetKort(u.delen)}. Nagekeken ${wanneer(u.op)}.</p>
    <ul class="sv-lijst">${u.delen.filter((d) => DELEN[d.id] && d.stand !== "uit").sort((a, b) => (b.stand === "mis") - (a.stand === "mis")).map((d) => rij(d, false)).join("")}</ul>${uitRegel(u.delen)}</div>`;

  function teken() {
    if (!root.isConnected || !cloud) return;
    const andere = cloud.uitslagen.filter((u) => !kan || !u.dit), l = Object.values(hier).filter((d) => mijn().includes(d.id)), op = Math.max(0, ...l.map((d) => d.op)), n = mijn().length;
    root.innerHTML = `<h2>Zelfcontrole</h2>
      ${!kan ? "<p>De app op je telefoon loopt zelf na of alles echt werkt.</p>" : l.length || bezig.size ? "" : "<p>Je telefoon loopt zelf na of alles echt werkt. Hij kijkt alleen: er verandert niets.</p>"}
      ${kan ? `<p class="phone-state" role="status" data-kort>${bezig.size ? `Bezig: ${n - bezig.size} van de ${n} nagekeken. Laat de app even open.` : l.length ? `<b>${inHetKort(l)}.</b> Nagekeken ${wanneer(op)}.` : "Dit duurt ongeveer een minuut."}</p>
        <p><button type="button" class="primary" data-doe="alles" ${bezig.size ? "disabled" : ""}>${l.length ? "Opnieuw nalopen" : "Alles nalopen"}</button></p>
        ${niet ? `<p class="error" role="alert">${esc(niet)}</p>` : ""}${blokken()}
        ${l.length && !bezig.size ? `<div class="row-actions" data-nofold><button type="button" class="ghost" data-doe="rapport">Rapport kopiëren</button></div>` : ""}`
      : app ? `<p class="note">Werk eerst de app bij. Daarna staat de knop hier.</p>` : andere.length ? "" : `<p class="note">Er is nog geen uitslag. Open op je telefoon de Eigen Cloud-app, en ga daar naar Instellingen, Hulp, Zelfcontrole.</p>`}
      ${kan && andere.length ? `<h3 data-blok="andere" data-teken="telefoon" data-state="${andere.length}">Andere telefoons</h3>${andere.map((u) => vanCloud(u).replace(/<h3[^>]*>/, "<p><b>").replace("</h3>", "</b></p>")).join("")}` : andere.map(vanCloud).join("")}`;
    // Wat niet goed is staat open, en anders wat jij nog kunt doen (dat is steeds het eerste blok). Daarna blijft open wat je zelf koos.
    if (kies) { fold.open = root.querySelector("h3")?.textContent ?? null; kies = false; }
    foldSections(root, fold);
  }

  /** Klaar om te plakken bij wie je helpt. Er staat niets in van wat je bewaart, alleen aantallen. */
  function rapport() {
    const i = info(), regels = mijn().map((id) => hier[id]).filter(Boolean).map((d) => `- ${DELEN[d.id][0]}: ${(MERK[d.stand][0] || "Nog te doen").toLowerCase()}${d.stand === "uit" ? "" : `. ${zin(d)}`} (${d.id}.${d.code}${d.n ? ` ${JSON.stringify(d.n)}` : ""})`);
    return [`Zelfcontrole van Eigen Cloud, ${new Date().toLocaleString("nl-NL", { dateStyle: "long", timeStyle: "short" })}`, `App ${i.version ?? "?"}, cloud ${delen.bijwerken.nu() ?? "?"}, Android ${i.android ?? "?"}, ${i.device ?? "telefoon"}`, "", ...regels].join("\n");
  }

  const DOE = {
    alles, app: () => app.appInstellingen(), installeren: () => app.allowInstalls(), kopie: () => app.zelfcontroleKopie(), offline: zonder, blad: () => app.openConsoleAt("#bladproef"), watnu: () => delen.bijwerken.watNu(),
    rapport: async () => melding(await kopieer(rapport(), app) ? "Gekopieerd. Je kunt het nu plakken." : "Kopiëren lukte niet."),
  };
  root.addEventListener("click", (e) => { const b = e.target.closest("[data-doe]"); if (b) void DOE[b.dataset.doe](); });

  /** Terug uit Beheer: staat daar een nieuwe uitslag van je blad? */
  function nieuwBlad() { const b = kan && !bezig.size && me()?.owner && Object.keys(hier).length ? blad() : null; if (b && b.op !== hier.herstelblad?.op) gedaan(b); }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) nieuwBlad(); });
  async function laad() {
    cloud = await api("/api/zelfcontrole"); was = JSON.stringify(cloud);
    if (kan && !Object.keys(hier).length) hier = Object.fromEntries((cloud.uitslagen.find((u) => u.dit)?.delen ?? []).map((d) => [d.id, d]));
    teken(); nieuwBlad();
  }
  async function render() {
    if (!cloud) root.innerHTML = `<h2>Zelfcontrole</h2><p class="muted">Bezig met laden…</p>`;
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Zelfcontrole</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  houdBij("zelfcontrole", async (zelf) => {
    if (bezig.size || dlg.open) return true;
    nieuwBlad(); const n = await api("/api/zelfcontrole"); if (zelf || JSON.stringify(n) !== was) { cloud = n; was = JSON.stringify(n); teken(); } return false;
  });

  return {
    show: (naam) => (naam === "zelfcontrole" ? render() : undefined),
    /** Bij Telefoon (web/schermen/telefoon.js). Een oudere app kan het nog niet. */
    blok: () => (kan ? `<div class="phone-block"><h3>Zelfcontrole</h3><p>Je telefoon loopt zelf na of je foto's, mail, agenda en de rest echt werken.</p><div class="row-actions"><a class="btn ghost" href="#instellingen/zelfcontrole">Alles nalopen</a></div></div>` : ""),
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createZelfcontrole, instellingen: (d, naam) => d.show(naam) };
