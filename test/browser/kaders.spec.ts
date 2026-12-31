import { test, expect, type Page } from "@playwright/test";
import { lijst as onderdelen, maten, onderdeel } from "./onderdelenstand.js";
import { formaten, prijzenStand } from "./prijzenstand.js";
import { meet, meetVenster, volgLaden } from "../helpers/kaders.js";
import { nepArchief } from "../helpers/nep-archief.js";
import { mailklaarStand } from "../helpers/mailklaar.js";
// Niets valt buiten zijn kader: elk scherm op een smalle telefoon, met elk uitklapblok open, in beide talen en met langere teksten.
// Meteen erbij: is het ook te gebruiken met een schermlezer en zonder muis (test/helpers/voorlezen.ts)?
// De schermen komen uit de app zelf, dus een nieuw scherm of onderdeel doet vanzelf mee.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });
const LANG = "Burgemeester van der Heijden-Oosterhuis en kinderen", ADRES = "penningmeester.oudercommissie@basisscholengemeenschap.voorbeeld.test";
/** De tabbladen en onderliggende schermen waar het open scherm heen wijst. */
const wijstNaar = () => [...document.querySelectorAll<HTMLElement>('main:not([hidden]) :is(a[href^="#"], :is(nav, #thuisDelen) [data-deel])')].filter((e) => e.checkVisibility())
  .map((e) => (e.dataset.deel ? `${location.hash.slice(1).split("/").slice(0, location.hash.startsWith("#deel/") ? 2 : 1).join("/")}/${e.dataset.deel}` : e.getAttribute("href")!.slice(1)).replace(/\/$/, "")).filter((h) => /^(deel|werk|thuis|instellingen)\//.test(h));
/** Per scherm de knoppen die een venster openen; na ">>" een knop in dat venster. Een nieuw venster hoort hierbij, zonder woorden uit één taal. */
const VENSTERS: Record<string, string[]> = {
  assistent: ["#appMenuKnop"],
  "instellingen/bewaartermijnen": ["[data-nieuw=mail]", "[data-regel]", "[data-lijst]", "[data-los]"],
  "instellingen/toestellen": ["[data-toestel]"], "instellingen/sneltoetsen": ["[data-toon]"],
  "instellingen/veiligwerken": ["[data-melden]", "[data-les=nepmail]", "[data-les=mensen]"],
  "instellingen/compliance": ["[data-taken]", "[data-stuk=privacyverklaring]", "[data-zelf=lijsten]", "[data-sec=compliance] [data-ai]", "[data-gedaan]", "[data-taken] >> #complianceDlg [data-taak='lijst:verwerkingen']", "[data-lijst=verzoeken] >> #complianceDlg [data-nieuw]", "[data-onderwerp=kader]", "[data-onderwerp=inloggen]", "[data-norm=nen7510]", "[data-lijst=verwerkingen]", "[data-lijst=verwerkingen] >> #complianceDlg [data-rij=mail]", "[data-lijst=voorvallen] >> #complianceDlg [data-nieuw]", "[data-samen]", "[data-toegang]", "[data-lekken]", "[data-verwerker]", "[data-taken] >> #complianceDlg [data-taak^='signaal:']", "[data-lijst=bezittingen]", "[data-lijst=bezittingen] >> #complianceDlg [data-nieuw]", "[data-lijst=doelen]", "[data-lijst=doelen] >> #complianceDlg [data-rij=stap]", "[data-lijst=verbeteringen] >> #complianceDlg [data-nieuw]", "[data-iso]", "[data-iso] >> #complianceDlg summary >> #complianceDlg [data-nr='5.1']", "[data-dossier]"],
  vandaag: ["[data-omgeving-knop]", "[data-wacht]", "[data-wacht] >> #wachtDlg [data-voorstel]"], mail: ["#appMenuKnop", "#composeFab", "#composeFab >> #composeDlg .onderteken-rij button", "#composeFab >> #composeDlg button:text-matches('Vaste antwoorden|Saved replies')", "#composeFab >> #composeDlg button:text-matches('Uit je cloud|From your cloud')", "#mailFilter", "#mailWeergave"],
  agenda: ["#calMode", "#dayList [data-agendas]", "#newEvent", "#newEvent >> #eventDlg [data-moment]", "#dayList .item"], taken: ["#taskWeergave", "#taskListNew", "#taskMore", "#taskList [data-open]"], notities: ["#noteWeergave"], contacten: [".contact-dubbel button", ".contact-bar button >> #contactBestand"],
  fotos: ["#fotoWeergave", "#facesButton", "#albumButton", "#albumButton >> #gezinDlg [data-nieuw]", "#photoMapButton", "#photoGrid .ph", "#fotoKies >> #photoGrid .ph >> #fotoBalk [data-doe=meer]", "#fotoBalk [data-doe=album]", "#fotoBalk [data-doe=meer] >> dialog:modal [data-act=tag]", "#fotoBalk [data-doe=meer] >> dialog:modal [data-act=datum] >> #fotoDatumDlg [name=hoe], #fotoDatumDlg [name=op]"],
  bestanden: ["#filesWeergave", "#filesNew", "#filesScan", "[data-more]", ...["share", "rename", "move", "plek", "archief"].map((a) => `[data-more] >> dialog:modal [data-act=${a}]`), "[data-more] >> dialog:modal [data-act=share] >> dialog:modal [data-wie=gezien]", "[data-more='1'] >> dialog:modal [data-act=versions]", "[data-more='1'] >> dialog:modal [data-act=akkoord]", "[data-open='1']"],
  "thuis/prikbord": ["#thuisNieuw"], meldingen: ["#meldingList [data-open]"], werk: ["#appMenuKnop >> #appInstellen", "#werkNieuw", ...["urenerbij", "ritterbij", "factuurerbij", "bonerbij"].map((d) => `#werkNieuw >> #werkDlg [data-doe=${d}]`), "[data-doe=mijnweek]", "[data-doe=inzicht]"],
  "instellingen/indeling": ["[data-erbij]"], "instellingen/gebruikers": ["#userVeel"], "instellingen/vandaan": ["google", "microsoft", "apple", "dropbox", "opslag", "mail", "telefoon", "bestand"].map((d) => `[data-van=${d}]`), "instellingen/mailklaar": ["[data-punt=dns]", "[data-punt=ptr]"], "instellingen/adressen": ["[data-nieuw=adres]", "[data-nieuw=domein]"], "meer/anderen": ["[data-erbij]", "[data-eigen]", "[data-beleid]"], "instellingen/bijhouden": ["[data-blok=bijhouden] [data-koppel]", "[data-blok=bijhouden] [data-koppel] >> dialog:modal [data-dienst=google-agenda]", "[data-blok=bijhouden] [data-koppel] >> dialog:modal [data-dienst=outlook] >> #koppelDlg [data-app] summary", "[data-blok=bijhouden] [data-koppel] >> dialog:modal [data-dienst=dav-nextcloud] >> #koppelDlg [data-zelf] summary"], "instellingen/automatisch": ["[data-nieuw]", "[data-nieuw] >> #automatischDlg [data-v='0']"],
  "instellingen/archief": ["[data-ding='0']", "[data-ding='0'] >> #archiefDlg [data-act=haal]", "[data-aregel='1']", "[data-erbij=type]"], "instellingen/achtergrond": ["[data-alles=stil]"], "instellingen/postvakken": ["[data-nieuw]", "[data-omgeving]"], "instellingen/clouds": ["[data-cloud=scaleway]"], "instellingen/prijzen": ["[data-aanbieder=scaleway]"], "instellingen/kosten": ["[data-soort=servers]", "[data-soort=opslag]", "[data-delen=verkeer]", "[data-delen=btw]", "[data-aanbieder=upcloud]"], "instellingen/eigenserver": ["[data-rol=reserve]", "[data-rol=getuige]", "[data-rol=opslag]"], "instellingen/gasten": ["#gastNieuw"], "instellingen/googledrive": ["[data-blok=googledrive] [data-koppel]", "[data-blok=googledrive] [data-koppel] >> dialog:modal [data-app]"], "instellingen/onedrive": ["[data-blok=onedrive] [data-koppel]"], "instellingen/opslagdienst": ["[data-blok=opslagdienst] [data-koppel]"], "instellingen/rechten": ["[data-wie=iedereen]", ...[["mensen", "[data-mensen] li:last-child [data-wie]"], ["rol", "[data-rol=werkvloer]"], ["nieuw", "[data-nieuw]"]].map(([blok, knop]) => `details:not([open]):has([data-${blok}]) summary, details[open]:has([data-${blok}]) ul >> ${knop}`)], "instellingen/groepen": ["[data-nieuw]", "[data-open]", ...["wijzig", "post", "regels", "weg"].map((a) => `[data-open] >> dialog:modal [data-act=${a}]`)],
  "instellingen/inloggen": ["[data-nieuw=aanbieder]", "[data-nieuw=programma]"], "instellingen/inrichten": ["[data-kies]"], "instellingen/koppelingen": ["[data-nieuw]", "[data-nieuw] >> #koppelDlg [data-dienst=moneybird]"], "instellingen/mailstart": ["nieuw", "naast", "over", "eenkeer", "bestand", "samen", "meer"].map((d) => `[data-doel=${d}]`),
  "instellingen/mailprogramma": ["[data-programma=outlook]", "[data-programma=mac]"], "instellingen/meldingen": ["[data-soort]"], "instellingen/nabestaanden": ["[data-nieuw]"], "instellingen/namens": ["[data-nieuw]", "[data-wie]"], "instellingen/noodhulp": ["[data-kies]"], "instellingen/techniek": ["[data-kies]"], "instellingen/omgevingen": ["[data-nieuw]", "[data-verplaats]", "[data-verplaats] >> #verplaatsDlg [data-ding] >> #verplaatsDlg form .primary", "[data-verplaats] >> #verplaatsDlg [data-los='1'] >> #verplaatsDlg [data-bekijk]", "[data-verplaats] >> #verplaatsDlg [data-heel]", "[data-open]", ...["inhoud", "uren", "wijzig", "weg"].map((a) => `[data-open] >> dialog:modal [data-act=${a}]`)],
  "instellingen/onderdelen/aaaaaaaaaaa1": ["[data-doe=naam]", "[data-doe=herstart]", "[data-doe=groter]", "[data-doe=kleiner]", "[data-doe=deze]"], "instellingen/onderdelen/bbbbbbbbbbb1": ["[data-doe=weg]"],
  "instellingen/samenplannen": ["[data-nieuw]"], "instellingen/seintjes": ["[data-nieuw]"], "instellingen/sleutels": ["[data-nieuw]"], "instellingen/beoordeling": ["[data-bekijk]"], "instellingen/versleuteling": ["[data-over=kluis]", "[data-over=mail]"],
  "deel/chat": ["[data-nieuw]", "[data-nieuw] >> #chatDlg [data-samen]", ".chat-rij >> .chat-kop .icoonknop[data-menu]", "[data-bericht]", "[data-erbij]"],
  "deel/wiki": [".wiki-koplinks [data-doe=nieuwe-ruimte]", ".wiki-rij >> .wiki-koplinks [data-doe=ruimte]", ".wiki-koplinks [data-doe=nieuw]", ".wiki-tak a >> .wiki-kop [data-doe=menu]", ...["versies", "labels", "plaats", "kopie"].map((d) => `.wiki-kop [data-doe=menu] >> .wiki-menu [data-doe=${d}]`), ".wiki-kop [data-doe=wissel] >> .wiki-plus", ".wiki-balk [data-b=link]"],
  "deel/tekenen": ["[data-doe=nieuw]", "[data-doe=waard]", "#appMenuKnop >> #appInstellen"],
  "deel/onkosten": [".ok-erbij", "#appMenuKnop >> #appInstellen", "#appMenuKnop >> #appInstellen >> #onkostenDlg [data-hoe]"],
  "deel/rooster": ["#appMenuKnop >> #appInstellen", "#appMenuKnop >> #appInstellen >> #roosterDlg [data-hoe]", "[data-doe=niet]", "[data-mijn]"],
  "deel/webtaken": ["[data-doe=hoe]"],
  "deel/papieren": ["[data-doe=erbij]", "[data-doe=hoe]", "#appMenuKnop >> #appInstellen"],
  "deel/vereniging/instellen": ["gegevens", "rekening", "jaar", "vakken", "soorten", "klaarzetten", "sluitVereniging"].map((d) => `[data-doe=${d}]`).concat("[data-doe=soorten] >> #verenigingDlg [data-soort='']"),
  "deel/vereniging/bestuur": [".vg-functies button", ...["geef", "over"].map((d) => `.vg-functies li:first-child button >> #verenigingDlg [data-doe=${d}]`), "[data-doe=functieErbij]"], "deel/vereniging/zo": ["[data-doe=tip]"], "deel/vereniging": ["a[href*=overdracht] >> [data-id=kvk]", "[data-id=thuis]", "[data-doe=rondAf]", "[data-doe=gaatNiet]"], "deel/vereniging/leden": ["[data-doe=inlezen]", ".vg-leden a >> [data-doe=opzeggen]"],
  "deel/vereniging/contributie": [".vg-erbij", ...["betaald", "verzoek", "anders"].map((d, i) => `${i ? "" : ".vg-rondes a >> "}.vg-posten button >> #verenigingDlg [data-p=${d}]`), "[data-doe=papier]", "[data-doe=rondeMeer]"], "deel/vereniging/contributie/bank": ["[data-doe=kiesLid]"], "deel/vereniging/mail": [".vg-erbij", ...["bekijk", "anders", "mailWeg"].map((d, i) => `${i ? "" : ".vg-berichten a >> "}#vgMail [data-doe=${d}]`)],
  "instellingen/verbonden": ["[data-link]", "[data-heb]", "[data-nextcloud]"],
  "deel/vragenlijsten": ["[data-nieuw]", "[data-nieuw] >> #vragenVenster [data-begin=mening]"], "deel/later-lezen": ["#appMenuKnop >> #appInstellen"], "deel/muziek": ["[data-doe=sleutel]"], "deel/pakketten": ["[data-doe=instellen]", "[data-doe=nieuw]"], "deel/signalen": ["[data-doe=nieuw]"], "deel/uitschrijven": ["[data-doe=instellen]"], "deel/pdf": ["[data-doe=plak]"],
};
const server = (id: string, o: object) => ({ id, status: "ready", kind: "data", provider: "scaleway", place: id, country: "NL", monthly_cost: 12.5, lastContact: Date.now(), size: "4 kernen, 8 GB", ipv4: "192.168.100.200", ...o });
const CLUSTER = { enabled: true, self: "UpCloud Frankfurt", leader: "UpCloud Frankfurt", lastSeq: 1357883, monthlyCost: 31.49, blobQueue: 12345, policy: { minDataNodes: 2, witnesses: 1, autoReplaceAfterMin: 30 }, jobs: [], events: [{ at: Date.now(), level: "warn", message: "Scaleway Amsterdam was even niet bereikbaar en haalt nu alle gemiste wijzigingen op" }], dns: [],
  stores: [{ name: "scaleway-nl-ams-onveranderbaar-tweede", country: "NL", purpose: "backup", uploadedSeq: 100 }],
  nodes: [server("Scaleway Amsterdam", { lag: 57883, lastContact: null, mailPortsClosed: true }), server("UpCloud Frankfurt", { country: "DE", isSelf: true, isLeader: true }), server("Hetzner Helsinki", { country: "FI", kind: "witness" })] };

async function vul(page: Page) {
  expect((await page.request.post("/__test/bewaken", { data: {} })).ok()).toBe(true); // Compliance: nieuws over lekken en iets opvallends
  // Een goed gevulde cloud, met lange namen en adressen.
  await page.evaluate(async ({ LANG, ADRES }) => {
    const doe = async (method: string, url: string, body: object) => { const r = await fetch(url, { method, headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`); return r.json(); };
    await doe("PUT", "/api/gebruik", { soort: "bedrijf" }); await doe("PUT", "/api/gebruik", { onderdelen: { thuis: true } });
    for (const o of (await (await fetch("/api/uitbreidingen")).json()).pakketten.flatMap((p: any) => p.delen)) if (!o.aan) await fetch(`/api/uitbreidingen/${o.id}`, { method: "PUT", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ aan: true }) });
    await doe("POST", "/api/contacts", { name: LANG, email: ADRES });
    const { user } = await doe("POST", "/api/users", { name: LANG, localpart: "penningmeester.oudercommissie", password: "lang-wachtwoord-1" });
    const middag = new Date().setHours(12, 0, 0, 0), { id: lijst } = await doe("POST", "/api/taken/lijsten", { naam: LANG });
    await doe("POST", "/api/events", { title: `Overleg met ${LANG}`, start: middag, end: middag + 36e5, location: ADRES }); await doe("POST", "/api/taken", { titel: `Bellen met ${LANG}`, lijst });
    await doe("POST", "/api/contacts", { name: LANG, email: `tweede.${ADRES}` });
    await doe("PUT", "/api/ondertekening", { naam: LANG, adres: `${LANG} 123, Bovenkarspel`, telefoon: "012 3456789", site: "basisscholengemeenschap.voorbeeld.test/oudercommissie", regel: "", voet: ADRES, logo: "geen", wie: "voor" });
    await doe("POST", "/api/users", { name: "Kim", localpart: "kim", password: "lang-wachtwoord-1" }); await doe("PUT", `/api/namens/${user.id}`, { mail: "lezen", zichtbaar: true, agendas: [], tot: Date.now() + 200 * 864e5 });
    for (const [wie, naam] of [[{ mens: user.id }, ""], [{ mensen: [user.id], naam: LANG }, LANG]] as [object, string][]) { const { id } = await doe("POST", "/api/chat/gesprekken", wie); for (const tekst of [`Kom je ook, ${naam || LANG}?`, `https://${ADRES.split("@")[1]}/${"lang".repeat(20)}`]) await doe("POST", `/api/chat/${id}/berichten`, { tekst, sleutel: crypto.randomUUID() }); }
    const { id: ruimte } = await doe("POST", "/api/wiki/ruimtes", { naam: LANG, uitleg: `Alles over ${LANG}` }), { id: boven } = await doe("POST", "/api/wiki/paginas", { ruimte, titel: LANG, labels: [LANG, ADRES], tekst: `# ${LANG}\n- [ ] ${LANG}\n  - ${ADRES}\n>! ${"lang".repeat(30)}\n|= ${LANG} | ${ADRES} | Wie\n| ${"lang".repeat(30)} | x | y\n\t${"code ".repeat(40)}\n{inhoud}\n{paginas}` });
    await doe("POST", "/api/wiki/paginas", { ruimte, boven, titel: LANG }); await doe("POST", `/api/wiki/paginas/${boven}/reacties`, { tekst: `Klopt ${ADRES} nog, ${LANG}?` });
    const morgen = new Date(Date.now() + 864e5).toLocaleDateString("sv-SE"); await doe("POST", "/api/rooster/plan", { rooster: 0, wie: 1, dagen: [morgen], begin: 480, eind: 1020, pauze: 30, taak: LANG, notitie: LANG }); await doe("POST", "/api/rooster/plan", { rooster: 0, wie: null, dagen: [morgen], begin: 1080, eind: 1320, taak: LANG }); await doe("POST", "/api/rooster/delen", { rooster: 0, week: morgen });
    for (const [soort, velden] of [["zonder", { bedrag: 123456, winkel: LANG }], ["km", { van: LANG, naar: LANG, meters: 1234500, retour: true }]] as [string, object][]) { const { id } = await doe("POST", "/api/onkosten", { soort }); await doe("PATCH", `/api/onkosten/${id}`, { ...velden, omschrijving: `Overleg met ${LANG}`, project: LANG }); }
    await doe("POST", "/api/tickets", { titel: `De printer van ${LANG} doet het niet`, tekst: `Vraag het aan ${ADRES}`, gevolg: 1, haast: 1 });
    const { id: v } = await doe("POST", "/api/vereniging", { naam: LANG, bestuur: [{ wie: 1, functie: 1 }, { wie: 1, functie: 2 }, { wie: user.id, functie: 0 }] }); await doe("PATCH", "/api/vereniging", { v, gegevens: { velden: [{ naam: LANG.slice(0, 40) }] } });
    await doe("POST", "/api/vereniging/leden", { v, voor: LANG, tussen: "van der", achter: LANG, geboren: "2015-02-03", ouder: LANG, oudermail: ADRES, straat: `${LANG} 123`, postcode: "1234 AB", plaats: LANG, teams: [LANG.slice(0, 60), "Heren 1"], sinds: "2001-02-03", notitie: LANG }); await doe("POST", "/api/vereniging/leden", { v, voor: "Kim", achter: LANG });
    await doe("PATCH", "/api/vereniging", { v, gegevens: { iban: "NL91ABNA0417164300", tenaam: LANG.slice(0, 60), incassant: "NL12ZZZ123456780000" } }); const over = (n: number) => new Date(Date.now() + n * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
    await doe("POST", "/api/vereniging/contributie/rondes", { v, naam: LANG.slice(0, 80), van: over(0), keuze: { soort: "bedrag", bedrag: 123456, soorten: [], team: "", verval: over(1), termijnen: 1, rato: false, gezin: 0 } });
    const camt = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>NL91ABNA0417164300</IBAN></Id></Acct><Ntry><Amt Ccy="EUR">12345.67</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>${over(0)}</Dt></BookgDt><NtryDtls><TxDtls><RltdPties><Dbtr><Pty><Nm>${LANG}</Nm></Pty></Dbtr></RltdPties><RmtInf><Ustrd>${LANG}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`;
    if (!(await fetch(`/api/vereniging/contributie/bank?v=${v}`, { method: "POST", body: camt, headers: { "content-type": "application/octet-stream" } })).ok) throw new Error("het afschrift werd niet ingelezen");
    await doe("POST", "/api/vereniging/post", { v, onderwerp: LANG, tekst: `Beste {voornaam},\n\n${LANG} ${ADRES}`, soort: "nodig", aan: { wie: "leden", soorten: [], team: LANG.slice(0, 60) } });
    const pm = (await doe("GET", `/api/vereniging/bestuur?v=${v}`)).functies.find((f: { naam: string }) => f.naam === "Penningmeester"); await doe("POST", "/api/vereniging/overdracht", { v, functie: pm.id, van: pm.wie[0].id, naar: user.id }); await doe("PUT", "/api/vereniging/zo", { v, functie: pm.id, tekst: `${LANG} ${ADRES}` });
    await doe("POST", "/api/groepen", { naam: LANG, soort: "gezin", adres: "algemene-ledenvergadering-oudercommissie", leden: [{ id: 1, beheer: true }, { id: user.id }], delen: ["calendar"] });
  }, { LANG, ADRES });
  expect(await (await page.request.post("/__test/melding", { data: { soort: "cloud.opslag", titel: `De ruimte van ${LANG} is bijna vol`, tekst: `Je gebruikt 92 procent van je ruimte met ${ADRES}.`, link: "instellingen/opslag" } })).json()).toEqual({ ok: true });
  for (const wat of ["opslag", "faces", "kosten"]) expect((await page.request.post(`/__test/${wat}`, { data: {} })).ok()).toBe(true);
  // Een map met een bewaartermijn waar al iets overheen is, en een map die vastligt. Ze staan in de map die er al is.
  const doe = async (soort: "post" | "put", pad: string, data: object) => { const r = await page.request[soort](pad, { data }); expect(r.ok(), pad).toBe(true); return r.json(); }, { items } = await (await page.request.get("/api/bestanden")).json(), map = items.find((x: any) => x.isMap).id;
  const { id: oud } = await doe("post", "/api/bestanden/map", { naam: `${LANG} sollicitaties`, map }), { id: vast } = await doe("post", "/api/bestanden/map", { naam: `${LANG} administratie`, map });
  expect((await page.request.post(`/api/bestanden/upload?map=${oud}`, { multipart: { lastModified: String(Date.now() - 90 * 864e5), file: { name: `${LANG}.txt`, mimeType: "text/plain", buffer: Buffer.from("x") } } })).ok()).toBe(true);
  await doe("post", "/api/bewaartermijnen", { soort: "map", ding: String(oud), termijn: "4w", vanaf: "wijziging", vast: 0, daarna: "vraag" }); await doe("put", `/api/bewaartermijnen/vast/${vast}`, { tot: "2040-12-31", reden: LANG });
}

for (const taal of ["nl", "en"]) test(`niets valt buiten zijn kader op een smalle telefoon (${taal})`, async ({ page, context, request }) => {
  test.setTimeout(120_000);
  await request.post("/__test/reset"); await request.post("/__test/mail", { data: { subject: `${LANG}: uitnodiging voor de algemene ledenvergadering`, tekst: "Kun je laten weten of je komt?" } });
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: CLUSTER })); await context.route("**/api/mailklaar", (r) => r.fulfill({ json: mailklaarStand() }));
  await nepArchief(context, LANG); await context.route(/\/api\/cluster\/prijzen(\/.*)?$/, (r) => r.fulfill({ json: /prijzen$/.test(r.request().url()) ? prijzenStand() : { nagekeken: Date.now(), formaten } }));
  await context.route(/\/api\/cluster\/onderdelen(\/.*)?$/, (r) => { const wat = decodeURIComponent(r.request().url().split("/onderdelen/")[1] ?? ""); return r.fulfill({ json: wat.endsWith("/groter") || wat.endsWith("/kleiner") ? maten({ hand: true }) : wat ? onderdeel(wat) ?? {} : onderdelen() }); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await vul(page);
  if (taal !== "nl") { await page.goto("/#instellingen/weergave"); await page.locator("select[name=taal]").selectOption(taal); await expect(page.locator("html")).toHaveAttribute("lang", taal); }
  await page.goto("/#vandaag"); await page.reload(); await expect(page.locator("#app")).toBeVisible();
  const schermen: string[] = await page.evaluate(async () => [
    ...[...document.querySelectorAll('[id^="tab-"]')].map((t) => t.id.slice(4)).filter((t) => !["instellingen", "deel"].includes(t)),
    "instellingen", "meer/anderen", ...[...document.querySelectorAll("#settingsNav [data-sec]")].map((s) => `instellingen/${(s as HTMLElement).dataset.sec}`),
    ...(await (await fetch("/api/uitbreidingen")).json()).pakketten.flatMap((p: any) => p.delen).filter((o: any) => o.scherm).map((o: any) => `deel/${o.id}`)]);
  expect(schermen.length).toBeGreaterThan(60); expect(schermen).toContain("nodes");
  const fout: string[] = [], rij = [...new Set([...schermen, /* met naam, want is het eerste scherm nog aan het laden, dan staan de links er nog niet */ ...["instellen", "leden", "contributie", "contributie/bank", "contributie/incasso", "mail", "bestuur", "zo"].concat("").map((x) => `deel/vereniging/${x}`)])], gehad = new Set(rij);
  // Een enkel onderdeel gaat naar de pagina van de Kluis; die heeft zijn eigen proeven. Met 204 blijft de browser waar hij is.
  await context.route(/\/kluis\//, (r) => r.fulfill({ status: 204 }));
  // Drie tabbladen naast elkaar; er draaien al andere proeven tegelijk.
  await Promise.all(Array.from({ length: 3 }, async () => {
    const p = await context.newPage(); await p.addInitScript(volgLaden); await p.route("**/api/cluster/status", (r) => r.fulfill({ json: CLUSTER }));
    await p.goto("/#vandaag"); await expect(p.locator("#app")).toBeVisible();
    for (let scherm; (scherm = rij.shift()); ) {
      await p.evaluate((h) => { location.hash = h; }, scherm);
      const [hier, verder] = await p.evaluate(`(async () => [await ${meet}, (${wijstNaar})()])()`) as string[][];
      if (await p.evaluate(() => document.querySelector("main:not([hidden])")?.id) !== `tab-${scherm.split("/")[0]}`) fout.push(`#${scherm} ging niet open`); // anders meet je ongemerkt een ander scherm
      for (const x of hier) fout.push(`#${scherm}: ${x}`);
      for (const h of verder) if (!gehad.has(h)) { gehad.add(h); rij.push(h); }
      // Vensters die je vanaf dit scherm opent.
      for (const knop of VENSTERS[scherm] ?? []) for (const x of await meetVenster(p, knop)) fout.push(`#${scherm}, ${x}`);
    }
    await p.close();
  }));
  expect(Object.keys(VENSTERS).filter((s) => !gehad.has(s)), "schermen in VENSTERS die niet meer bestaan").toEqual([]);
  expect([...new Set(fout)].sort()).toEqual([]);
});
