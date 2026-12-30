/**
 * De controle vooraf: kan mail straks open zonder dat hij in de spam belandt of blijft hangen? Alleen als de eigenaar erom vraagt. Er gaat geen
 * bericht de deur uit en er verandert niets in de DNS. Of je mail echt aankomt hangt ook af van wie hem krijgt; dat kan niemand vooraf beloven.
 *
 * Een punt is:   goed    het is in orde
 *                klaar   aan onze kant klaar; het werkt zodra jij de regels in je DNS zet
 *                letop   het kan zo, maar er is iets om te weten
 *                mis     dit moet eerst goed
 *                stil    we kregen geen antwoord, probeer het later nog eens
 */
import { authenticate } from "mailauth";
import { clusterService } from "../cluster/routes.js";
import { place } from "../cluster/places.js";
import { rpc } from "../cluster/transport.js";
import { config } from "../config.js";
import { getSetting, setSetting } from "../db.js";
import { domain } from "../adres.js";
import { onsDomein } from "../domeinen/index.js";
import { gmailMode } from "../gmail/stand.js";
import { dkimPublic, dkimSelector, expectedRecords, net } from "../health.js";
import { compose, envelopeFrom, senderFor } from "../mail/send.js";
import { mailSettings } from "../mail/instellingen.js";
import { mailOutOpen } from "../mail/slot.js";
import { kijker } from "../mailprogramma/kijk.js";
import { vergeet, wijstHier } from "../mailprogramma/namen.js";
import { OWNER_ID } from "../users.js";
import { keuze, kiesSts, modus, PAD, stsDomeinen, stsRegels } from "./beleid.js";
import { kijkHier, type Hier } from "./hier.js";

export type Stand = "goed" | "klaar" | "letop" | "mis" | "stil";
export interface DnsRegel { id: string; type: string; naam: string; waarde: string; /** Wat er nu staat: goed, nog niets, iets anders, of geen antwoord. */ nu: "goed" | "leeg" | "anders" | "stil"; er?: string }
export interface Punt { id: string; stand: Stand; title: string; detail: string; fix?: "klaarzetten" | "ptr"; regels?: DnsRegel[] }
export interface Uitslag { op: number; punten: Punt[]; /** Domeinen die streng kunnen, en waarom de andere (nog) niet. */ streng: { domein: string; kan: boolean; waarom?: string }[]; ips: string[] }

const zonder = (v: string) => v.replace(/"\s*"/g, "").replace(/^"|"$/g, "");
const kaal = (h: string) => h.toLowerCase().replace(/\.$/, "");
/** Leeg als de naam niet bestaat, null als de DNS niet antwoordt. */
const geen = (e: unknown) => (["ENOTFOUND", "ENODATA"].includes((e as { code?: string }).code ?? "") ? [] : null);
const txt = (naam: string) => net.resolver.resolveTxt(naam).then((l) => l.map((p) => p.join("")), geen);
const opsom = (l: string[]) => l.join(", ");

function eigenIps() {
  const svc = clusterService();
  if (svc?.db) { const i = svc.healthInfo(); return { ips4: i.ips4, ips6: i.ips6, zelf: i.dnsMail !== false && i.dnsAutomatic, ptr: i.ptrAutomatic }; }
  return { ips4: [] as string[], ips6: [] as string[], zelf: false, ptr: false };
}
/** Zet de cloud zijn regels voor mail zelf in de DNS? */
export const dnsZelf = () => eigenIps().zelf;

/** De regels voor mail op het eerste domein, zoals je ze bij een aanbieder invult. */
export function mailRegels(ips: { ips4: string[]; ips6: string[] }): Omit<DnsRegel, "nu">[] {
  const d = domain()!, namen: Record<string, string> = { "/MX": "mx", "/TXT": "spf", "_dmarc/TXT": "dmarc", [`${dkimSelector()}._domainkey/TXT`]: "dkim" };
  return [
    ...expectedRecords(ips).flatMap((r) => { const id = namen[`${r.sub}/${r.type}`]; return id ? r.values.map((v) => ({ id, type: r.type as string, naam: r.sub ? `${r.sub}.${d}` : d, waarde: id === "mx" ? v.replace(/\.$/, "") : zonder(v) })) : []; }),
    ...stsRegels(d),
  ];
}

async function kijkRegel(r: Omit<DnsRegel, "nu">): Promise<DnsRegel> {
  const d = domain()!, er = (nu: DnsRegel["nu"], wat?: string[]) => ({ ...r, nu, ...(wat?.length ? { er: opsom(wat).slice(0, 300) } : {}) });
  if (r.type === "MX") {
    const mx = await net.resolver.resolveMx(d).catch(geen); if (!mx) return er("stil");
    const hosts = mx.map((m) => kaal(m.exchange)); return !hosts.length ? er("leeg") : hosts.every((h) => h === `mail.${d}`) ? er("goed") : er("anders", hosts);
  }
  if (r.type === "CNAME") return er((await wijstHier(r.naam)).length ? "goed" : "leeg");
  const alles = await txt(r.naam); if (!alles) return er("stil");
  const soort = r.waarde.split(/[;\s]/)[0], mijn = alles.filter((v) => (r.id === "dkim" ? /(^|;)\s*p=/.test(v) : v.startsWith(soort)));
  if (!mijn.length) return er("leeg");
  // Twee regels van dezelfde soort: dan negeren anderen ze allebei.
  const past = (v: string) => (r.id === "spf" ? v.includes(`a:mail.${d}`) : r.id === "dmarc" ? true : v.replace(/\s/g, "") === r.waarde.replace(/\s/g, ""));
  return mijn.length === 1 && past(mijn[0]) ? er("goed") : er("anders", mijn);
}

/** Stelt een bericht op, ondertekent het, en leest het zoals een ander dat zou doen, met de regels die straks in de DNS staan. */
async function proefbericht(regels: Omit<DnsRegel, "nu">[], ip: string, viaDienst: boolean): Promise<Punt> {
  const basis = { id: "proef", title: "Een proefbericht dat hier blijft" }, van = senderFor(OWNER_ID).from, d = envelopeFrom(van).split("@")[1];
  const zones = new Map<string, string[][]>(); for (const r of regels) if (r.type === "TXT") zones.set(r.naam, [...(zones.get(r.naam) ?? []), [r.waarde]]);
  const resolver = async (naam: string, soort: string) => {
    const uit = soort === "TXT" ? zones.get(naam) : soort === "A" && naam === `mail.${domain()}` && ip.includes(".") ? [ip] : soort === "AAAA" && naam === `mail.${domain()}` && ip.includes(":") ? [ip] : undefined;
    if (!uit) throw Object.assign(new Error("Niet gevonden"), { code: "ENOTFOUND" });
    return uit as any;
  };
  try {
    const raw = await compose({ to: [`proef@${d}`], subject: "Proefbericht", text: "Dit bericht wordt niet verstuurd." }, van);
    const r = await authenticate(raw, { ip, helo: config.hostname, sender: envelopeFrom(van), mta: config.hostname, resolver, disableBimi: true }) as any;
    const dkim = (r.dkim?.results ?? []).some((x: any) => x.status?.result === "pass"), spf = r.spf?.status?.result === "pass", dmarc = r.dmarc?.status?.result === "pass";
    const mist = [!dkim && "de handtekening", !spf && !viaDienst && "de afzender", !dmarc && "het beleid tegen vervalsing"].filter(Boolean) as string[];
    return mist.length ? { ...basis, stand: "mis", detail: `Een ander zou dit niet goedkeuren: ${opsom(mist)}.` } : { ...basis, stand: "goed", detail: "Je cloud schreef een bericht, ondertekende het en las het zoals een andere mailserver dat doet. Het klopt." };
  } catch (e) { console.warn("proefbericht voor de mailcontrole:", (e as Error).message); return { ...basis, stand: "mis", detail: "Het lukte niet om een bericht op te stellen." }; }
}

const WEG = {
  dicht: "Er komt geen verbinding. Vaak houdt een aanbieder mail naar buiten eerst dicht. Vraag hem om poort 25 te openen, of vul een maildienst in bij Mailadres en verzenden.",
  "geen-slot": "De andere mailserver bood geen versleuteling aan.", certificaat: "Het certificaat van de andere mailserver klopt niet.", inloggen: "De maildienst weigert je naam of wachtwoord. Vul ze opnieuw in bij Mailadres en verzenden.", anders: "De andere mailserver wilde niet met je cloud praten.",
};
/** Zegt hetzelfde over een of meer servers in één zin. */
const bij = (namen: string[], zin: string) => (namen.length ? `${opsom(namen)}: ${zin}` : zin);

async function servers(): Promise<{ naam: string; hier: Hier | null }[]> {
  const svc = clusterService(), eigen = kijkHier();
  if (!svc?.db) return [{ naam: "", hier: await eigen }];
  const data = svc.nodes("kind = 'data' AND status = 'ready'"), een = data.length === 1;
  return Promise.all(data.map(async (n) => ({ naam: een ? "" : place(n), hier: n.id === svc.self.id ? await eigen : n.cluster_url ? await rpc<Hier>(svc.keys.cluster, n.cluster_url, { type: "mailKlaar" }, 45_000).then((h) => (h?.slot ? h : null), () => null) : null })));
}

let bezig: Promise<Uitslag> | null = null;
/** Alles nakijken; loopt er al een, dan die. */
export const nakijken = () => (bezig ??= kijkAlles().finally(() => { bezig = null; }));

async function kijkAlles(): Promise<Uitslag> {
  vergeet();
  const d = domain()!, { relay } = mailSettings(), { ips4, ips6, zelf, ptr } = eigenIps(), naast = gmailMode() === "naast";
  const mailIps = ips4.length ? ips4 : (await net.resolver.resolve4(`mail.${d}`).catch(geen)) ?? [], ips = [...mailIps, ...ips6];
  const plan = mailRegels({ ips4: mailIps, ips6 }), van = envelopeFrom(senderFor(OWNER_ID).from).split("@")[1] ?? "", opDomein = onsDomein(van), sleutel = !!dkimPublic() || !!config.dkimKeyFile;
  const [alle, regels, omgekeerd, sts] = await Promise.all([servers(), Promise.all(plan.map(kijkRegel)), relay ? [] : Promise.all(ips.map((ip) => net.resolver.reverse(ip).then((n) => ({ ip, goed: n.some((x) => kaal(x) === `mail.${d}`) }), (e) => ({ ip, goed: geen(e) ? false : null })))), Promise.all(stsDomeinen().map(kijkBeleid))]);
  const punten: Punt[] = [];

  punten.push(mailOutOpen() ? { id: "slot", stand: "goed", title: "Mail naar buiten staat aan", detail: "Je cloud verstuurt nu mail naar mensen buiten je cloud." } : { id: "slot", stand: "goed", title: "Mail naar buiten is dicht", detail: "Er gaat niets naar buiten tot jij dat aanzet. Ook deze controle verstuurt geen bericht." });
  punten.push(opDomein ? { id: "afzender", stand: "goed", title: "Je afzender", detail: `Je mailt straks vanaf ${van}.` } : { id: "afzender", stand: "letop", title: "Je afzender", detail: `Je mailt nu vanaf ${van || "een onbekend adres"}, en dat is niet je eigen domein. Kies je eigen adres bij Mailadres en verzenden.` });
  punten.push(sleutel ? { id: "sleutel", stand: "goed", title: "Handtekening onder je mail (DKIM)", detail: "Er is een sleutel, en je cloud ondertekent er elk bericht mee." } : { id: "sleutel", stand: "mis", title: "Handtekening onder je mail (DKIM)", detail: "Er is nog geen sleutel. Kies Zet alles klaar, dan maakt je cloud er een.", fix: "klaarzetten" });
  if (sleutel && opDomein) punten.push(van === d ? await proefbericht(plan, mailIps[0] ?? "192.0.2.1", !!relay) : { id: "proef", stand: "goed", title: "Een proefbericht dat hier blijft", detail: "Je afzender staat op een extra domein. De regels daarvoor staan bij Domeinen en adressen." });

  const stil = alle.filter((s) => !s.hier).map((s) => s.naam), kapot = alle.filter((s) => s.hier && !s.hier.slot.goed), kort = alle.filter((s) => s.hier?.slot.goed && s.hier.slot.tot && s.hier.slot.tot - Date.now() < 10 * 864e5);
  const slot = { id: "certificaat", title: "Mail aannemen over een veilige verbinding" };
  punten.push(kapot.length ? { ...slot, stand: "mis", detail: bij(kapot.map((s) => s.naam).filter(Boolean), kapot[0].hier!.slot.waarom === "certificaat" ? "Het certificaat klopt niet." : kapot[0].hier!.slot.waarom === "geen-slot" ? "Er is nog geen certificaat voor je mailserver." : "De mailserver antwoordt niet.") }
    : kort.length ? { ...slot, stand: "letop", detail: bij(kort.map((s) => s.naam).filter(Boolean), "Het certificaat verloopt binnenkort. Je cloud hoort het vanzelf te vernieuwen.") }
    : stil.length ? { ...slot, stand: "stil", detail: bij(stil, "Geen antwoord van deze server.") } : { ...slot, stand: "goed", detail: alle.length > 1 ? "Al je servers versleutelen, met een certificaat dat klopt." : "Je server versleutelt, met een certificaat dat klopt." });

  const uit = alle.filter((s) => s.hier && !s.hier.weg.goed), kanUit = alle.some((s) => s.hier?.weg.goed), route = { id: "weg", title: relay ? "De maildienst die je post bezorgt" : "De weg naar andere mailservers" };
  punten.push(uit.length ? { ...route, stand: kanUit ? "letop" : "mis", detail: bij(uit.map((s) => s.naam).filter(Boolean), WEG[uit[0].hier!.weg.waarom ?? "anders"]) }
    : !kanUit || stil.length ? { ...route, stand: "stil", detail: bij(stil, "Geen antwoord van deze server.") } : { ...route, stand: "goed", detail: relay ? "Je cloud kan inloggen, over een veilige verbinding." : "Je cloud maakte verbinding met een mailserver van Google, en hing weer op." });

  if (!relay) {
    const naamloos = omgekeerd.filter((x) => x.goed === false).map((x) => x.ip), n = { id: "ptr", title: "De naam bij je IP-adres" };
    punten.push(!ips.length ? { ...n, stand: "stil", detail: "Het adres van je mailserver is niet te vinden." } : naamloos.length ? { ...n, stand: "mis", detail: ptr ? `${opsom(naamloos)} heeft nog niet de naam mail.${d}. Veel mailservers weigeren je post dan. Je cloud kan dit zelf regelen.` : `${opsom(naamloos)} heeft nog niet de naam mail.${d}. Veel mailservers weigeren je post dan. Vul die naam in bij je aanbieder, onder reverse DNS of PTR.`, ...(ptr ? { fix: "ptr" as const } : {}) }
      : omgekeerd.some((x) => x.goed === null) ? { ...n, stand: "stil", detail: "De DNS gaf geen antwoord." } : { ...n, stand: "goed", detail: `Wie het opzoekt, vindt mail.${d}.` });
  }

  const k = keuze(), mijn = sts[0], beleid = { id: "beleid", title: "Veilige verbinding eisen (MTA-STS)" };
  punten.push(naast ? { ...beleid, stand: "goed", detail: "Nog niet nodig: je mail komt nu bij Google binnen." }
    : !k ? { ...beleid, stand: "mis", detail: "Nog niet klaargezet. Kies Zet alles klaar, dan begint het op proef.", fix: "klaarzetten" }
    : k.kies === "weg" ? { ...beleid, stand: "goed", detail: "Staat uit. Dat koos je zelf." }
    : !mijn.wijst ? { ...beleid, stand: "klaar", detail: "Ligt klaar. Het werkt zodra de regels in je DNS staan." }
    : mijn.pagina ? { ...beleid, stand: "goed", detail: modus(d) === "enforce" ? "Staat op streng, en iedereen kan het beleid lezen." : "Staat op proef, en iedereen kan het beleid lezen." }
    : { ...beleid, stand: "mis", detail: `De pagina op mta-sts.${d} is niet te openen. Net aangezet? Probeer het over een paar minuten opnieuw.` });

  const anders = regels.filter((r) => r.nu === "anders"), fout = anders.filter((r) => !["sts", "tlsrpt"].includes(r.id)), leeg = regels.filter((r) => r.nu === "leeg"), mx = regels.find((r) => r.id === "mx"), dns = { id: "dns", title: "De regels in je DNS", regels };
  punten.push(regels.some((r) => r.nu === "stil") ? { ...dns, stand: "stil", detail: "De DNS gaf geen antwoord." }
    : !anders.length && !leeg.length ? { ...dns, stand: "goed", detail: "Alles staat erin en klopt." }
    : zelf ? { ...dns, stand: "klaar", detail: "Je cloud zet deze regels zelf. Dat kan een uur duren." }
    : fout.length && !(fout.length === 1 && mx?.nu === "anders") ? { ...dns, stand: "letop", detail: "Er staan al regels voor mail in je DNS die niet bij je cloud horen. Vervang ze pas als je mail wilt openen." }
    : mx?.nu === "anders" ? { ...dns, stand: "letop", detail: `Je mail komt nu binnen bij ${mx.er}. Dat stopt zodra je de regel MX verandert.` }
    : anders.length ? { ...dns, stand: "letop", detail: "Een regel is verouderd, want je beleid veranderde. Neem de nieuwe over." }
    : { ...dns, stand: "klaar", detail: "Ze liggen klaar. Zet ze er pas in als je mail wilt openen." });

  // Streng kan alleen als ook echt niemand buiten de deur blijft staan.
  const slotGoed = alle.every((s) => s.hier?.slot.goed);
  const streng = sts.map((s) => ({ domein: s.domein, kan: slotGoed && s.binnen === true && s.wijst && s.pagina && s.regel, ...(!slotGoed ? { waarom: "Nog niet elke server neemt mail aan over een veilige verbinding." } : s.binnen !== true ? { waarom: "De mail van dit domein komt nog niet alleen bij je cloud binnen." } : !s.wijst || !s.regel ? { waarom: "De regels staan nog niet in de DNS." } : !s.pagina ? { waarom: "De pagina met het beleid is niet te openen." } : {}) }));
  if (k?.kies === "streng") {
    // Wat goed is, mag erbij. Eraf gaat alleen een domein waarvan de mail zeker ergens anders binnenkomt.
    const nu = sts.filter((s, i) => streng[i].kan || (k.streng?.includes(s.domein) && s.binnen !== false)).map((s) => s.domein);
    if (nu.join() !== (k.streng ?? []).join()) kiesSts("streng", nu);
  }
  const uitslag: Uitslag = { op: Date.now(), punten, streng, ips };
  setSetting("mail_klaar", JSON.stringify(uitslag));
  return uitslag;
}

/** Kan een andere mailserver het beleid van dit domein vinden en lezen, op elke server? */
async function kijkBeleid(domein: string) {
  const naam = `mta-sts.${domein}`, wijst = await wijstHier(naam), actief = !!modus(domein);
  const [paginas, mx, er] = await Promise.all([actief ? Promise.all(wijst.map((ip) => kijker.haal(naam, ip, PAD))) : [], net.resolver.resolveMx(domein).catch(geen), txt(`_mta-sts.${domein}`)]);
  const gezien = paginas.flatMap((p) => (p ? [p] : []));
  return { domein, wijst: wijst.length > 0, pagina: gezien.length > 0 && gezien.every((p) => p.status === 200 && p.tekst.startsWith("version: STSv1")), /** null: geen antwoord. */ binnen: mx && mx.length > 0 && mx.every((m) => kaal(m.exchange) === `mail.${domain()}`), regel: er?.filter((v) => v.startsWith("v=STSv1")).length === 1 };
}

export function laatste(): Uitslag | null { try { return JSON.parse(getSetting("mail_klaar") || "null") as Uitslag | null; } catch { return null; } }
