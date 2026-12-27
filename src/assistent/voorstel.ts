/**
 * Een voorstel voor een antwoord op één mail. Jij zegt wat je wilt antwoorden, het model maakt er een nette tekst van. Aanhef en groet zet de
 * app er zelf omheen, zoals je deze persoon eerder schreef. Het model leest alleen dit gesprek: niet wat je hem vertelde of vroeg te onthouden,
 * en niets uit je agenda. Zo kan een mail van een vreemde nooit iets van jou in een antwoord krijgen. Versturen doe je altijd zelf.
 */
import { db } from "../db.js";
import { isContact, mailgedrag } from "../mail/gedrag.js";
import { mailPrefs } from "../mail/gemak.js";
import { vasteAntwoorden } from "../mail/sjablonen.js";
import { onderTekst } from "../ondertekening/kern.js";
import { kanVersturen, mijnPostvakken } from "../postvakken/toegang.js";
import { plat } from "../plat.js";
import { getUser } from "../users.js";
import { assistentgedrag } from "./gedrag.js";
import { antwoordTekst, LANG, wens, type Toon, type Wat } from "./klaartekst.js";
import { fail } from "./motor.js";
import { netjes, zonderHerhaling } from "./samenvatten.js";
import { zegIn } from "./zin.js";

export interface Wens { id: number; wat?: Wat; eigen?: string; toon?: Toon; sjabloon?: string }
interface Mail { id: number; user_id: number; thread_key: string; subject: string | null; from_name: string | null; from_addr: string | null; tekst: string | null; date: number }
const VELDEN = "id,user_id,thread_key,subject,from_name,from_addr,substr(COALESCE(body_text,snippet),1,60000) AS tekst,date";
const tel = (t: string, r: RegExp) => t.match(r)?.length ?? 0;

/** In welke taal is dit geschreven? null = een taal die de app niet kent, dan schrijft het model zelf ook de aanhef. */
export function taalVanTekst(tekst: string, anders: string): string | null {
  const t = tekst.slice(0, 4000), punten: [string | null, number][] = [
    ["nl", tel(t, /(?<!\p{L})(?:de|het|een|en|ik|je|jij|u|wij|niet|van|voor|met|dat|zijn|graag|bedankt|naar|bij|ook|kun|kunt)(?!\p{L})/giu)],
    ["en", tel(t, /(?<!\p{L})(?:the|and|you|we|are|not|for|with|that|please|thanks|your|have|this|can|will|from|would|could)(?!\p{L})/giu)],
    [null, tel(t, /(?<!\p{L})(?:der|die|das|und|nicht|ich|sie|wir|ist|mit|für|le|la|les|et|vous|nous|je|pour|est|que|el|los|por|para|il|di|che|per|sono)(?!\p{L})/giu)]];
  const [beste, tweede] = punten.sort((a, b) => b[1] - a[1]);
  return beste[1] < 2 || beste[1] === tweede[1] ? anders : beste[0];
}

/** Hoe heet degene die schreef? Alleen als het duidelijk een mens is: "Beste Garage" of "Hoi Info" is erger dan geen naam. */
export function voornaam(m: { from_name: string | null; from_addr: string | null }, tekst: string, bekend: boolean): string {
  const naam = (m.from_name ?? "").replace(/["']/g, "").trim(), om = /^([^,]+),\s*(\p{Lu}[\p{L}-]+)/u.exec(naam), eerste = (om ? om[2] : naam.split(/\s+/)[0] ?? "").trim();
  if (!/^\p{Lu}\p{Ll}[\p{L}'’-]*$/u.test(eerste)) return "";
  const p = plat(eerste), onder = plat(tekst.split("\n").map((r) => r.trim()).filter(Boolean).slice(-8).join(" "));
  return plat((m.from_addr ?? "").split("@")[0]).includes(p) || new RegExp(`(?<!\\p{L})${p}(?!\\p{L})`, "u").test(onder) || (bekend && /\s\p{L}/u.test(naam)) ? eerste : "";
}

/** Hoe begin en eindig je een mail aan deze persoon? Uit de laatste die je zelf schreef. */
function eerder(box: number, adres: string, h: { AANHEF: RegExp; GROET: RegExp }) {
  const rijen = db.prepare("SELECT to_addrs, substr(body_text,1,6000) AS tekst FROM messages WHERE user_id = ? AND folder = 'sent' ORDER BY date DESC LIMIT 400").all(box) as { to_addrs: string | null; tekst: string | null }[];
  const zelf = rijen.find((r) => r.tekst && (r.to_addrs ?? "").toLowerCase().includes(`"${adres.toLowerCase()}"`)); if (!zelf) return null;
  const tekst = zonderHerhaling(zelf.tekst!).split(/\n-- ?\n/)[0], regels = tekst.split("\n").map((r) => r.trim()).filter(Boolean), i = regels.findIndex((r, n) => n > 0 && n >= regels.length - 4 && h.GROET.test(r));
  return { tekst, aanhef: h.AANHEF.test(regels[0] ?? "") && !/^goe(?:de|ie)|^good/i.test(regels[0]) ? regels[0] : "", groet: i > 0 ? regels.slice(i, i + 3).join("\n").slice(0, 120) : "" };
}

export async function voorstel(me: number, w: Wens, o: { taal: string; ruimte: number; stijl: string }) {
  if (assistentgedrag.van(me).antwoord === "nee") throw fail(409, "Een antwoord voorstellen staat uit");
  const h = await import(new URL("../../web/shared/schrijfhulp.js", import.meta.url).href) as { AANHEF: RegExp; GROET: RegExp };
  const boxen = mijnPostvakken(me), m = db.prepare(`SELECT ${VELDEN} FROM messages WHERE id = ? AND user_id IN (${boxen.map(() => "?").join(",")})`).get(w.id, ...boxen) as Mail | undefined;
  if (!m) throw fail(404, "Dit staat er niet meer");
  const wat = w.wat ?? "zelf", eigen = (w.eigen ?? "").replace(/\s+/g, " ").trim(), basis = w.sjabloon ? vasteAntwoorden(me).find((t) => t.id === w.sjabloon)?.text ?? "" : "";
  if (wat === "zelf" && !eigen && !basis) throw fail(400, "Kies of schrijf eerst wat je wilt antwoorden");
  const mail = netjes(zonderHerhaling(m.tekst ?? "")).slice(0, Math.round(o.ruimte * 0.7));
  const voorgaand = db.prepare(`SELECT ${VELDEN} FROM messages WHERE thread_key = ? AND user_id = ? AND date < ? AND id != ? AND folder NOT IN ('drafts','trash','spam') ORDER BY date DESC, id DESC LIMIT 3`).all(m.thread_key, m.user_id, m.date, m.id) as Mail[];
  // Het laatste bericht is waar het om gaat; van wat eraan voorafging alleen het begin, tot de ruimte op is.
  let over = o.ruimte - mail.length; const oud: string[] = [];
  for (const x of voorgaand) { const t = `${x.from_name || x.from_addr || "?"}: ${netjes(zonderHerhaling(x.tekst ?? "")).slice(0, 700)}`; if (t.length > over) break; over -= t.length; oud.unshift(t); }

  const adres = m.from_addr ?? "", bekend = isContact(me, adres), zelf = adres ? eerder(m.user_id, adres, h) : null, taal = taalVanTekst(`${m.subject ?? ""}\n${mail}`, o.taal), zeg = zegIn(taal ?? o.taal);
  const vorm = zelf?.tekst ?? mail, metU = tel(vorm, /(?<!\p{L})(?:u|uw)(?!\p{L})/giu), metJe = tel(vorm, /(?<!\p{L})(?:je|jij|jou|jouw|jullie)(?!\p{L})/giu), u = metU > metJe || (!metU && !metJe && !bekend && !zelf);
  const ander = voornaam(m, mail, bekend || !!zelf), heel = getUser(me)?.name.trim() || zeg("de gebruiker"), mijn = heel.split(/\s+/)[0];
  // Dezelfde aanhef als vorige keer, tenzij daar een andere naam in staat: op één adres kunnen meer mensen zitten.
  const vorige = zelf?.aanhef && (!/\s/.test(zelf.aanhef) || (ander && plat(zelf.aanhef).includes(plat(ander)))) ? zelf.aanhef : "";
  const voor = !taal ? "" : vorige || (!ander ? zeg("Hallo,") : u ? zeg("Beste {0},", ander) : zeg("Hoi {0},", ander));
  // Staat er een handtekening onder je mail, dan hoeft de naam er niet twee keer onder, en een groet ook niet als die er al in staat.
  const vak = kanVersturen(m.user_id) ? m.user_id : me, wil = mailgedrag.van(me).handtekening !== "nieuw", onder = onderTekst(vak, wil) ?? (wil ? mailPrefs(vak).signature : ""), regels = onder.split("\n").map((r) => r.trim());
  const groet = zelf?.groet || (u ? `${zeg("Met vriendelijke groet,")}\n${heel}` : `${zeg("Groet,")}\n${mijn}`);
  const na = !taal || regels.some((r) => h.GROET.test(r)) ? "" : onder.trim() ? groet.split("\n")[0] : groet;

  // Eén tik en verder niets: dan is de vaste zin het antwoord. Dat klopt altijd, is er meteen en werkt ook zonder model.
  const vast = taal && wat !== "zelf" && !eigen && !basis && w.toon !== "uitgebreid" ? wens(zeg, wat, u) : undefined;
  const berichten = antwoordTekst(zeg, { mijn, ander: ander || m.from_name || adres || "?", onderwerp: m.subject ?? "", mail, eerder: oud.join("\n\n"), wat, eigen, toon: w.toon ?? "gewoon", u, stijl: o.stijl, sjabloon: basis.slice(0, 1500), anders: !taal });
  return { berichten, max: LANG[w.toon ?? "gewoon"], temp: 0.2, bronnen: [], voor, na, vast, bron: [m.subject ?? "", mail, ...oud, eigen, basis].join("\n") };
}
