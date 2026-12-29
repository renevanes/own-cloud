/**
 * Een binnengekomen bericht ontleden. Een bericht is van een ander, en kan met opzet zo gemaakt zijn dat het lezen de hele cloud ophoudt. Daarom
 * is hier elke stap begrensd: grote opmaak lezen we op een eenvoudige manier, en een bericht met een onzinnige bouw nemen we niet aan.
 */
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import { platteTekst } from "../platteTekst.js";

/** Tot hier gaat opmaak op de mooie manier naar tekst. Daarboven kost dat te veel tijd, en is de platte tekst voor zoeken goed genoeg. */
const MOOI = 120_000;
/** Meer ontvangers dan dit staan er nooit echt in; het originele bericht blijft altijd heel. */
const MAX_ADRESSEN = 2000, MAX_ADRES = 320;

async function naarTekst(html: string): Promise<string> {
  if (html.length > MOOI) return platteTekst(html);
  const los = Buffer.from(`Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(html).toString("base64")}`);
  return (await simpleParser(los, { skipImageLinks: true, skipTextToHtml: true })).text || platteTekst(html);
}

/** Zit een bericht zo raar in elkaar dat het nooit te lezen is, ook later niet? Dan krijgt de afzender het terug. */
export const onleesbaar = (e: unknown) => (e as { code?: string } | null)?.code === "EMAXLEN";

/** Een bericht dat eerst langs het spamfilter gaat en daarna bewaard wordt, lezen we één keer. Het verdwijnt samen met het ruwe bericht. */
const gelezen = new WeakMap<Buffer, Promise<ParsedMail>>();
/** Het hele bericht, met de tekst uit de opmaak als er geen gewone tekst bij zit. */
export function leesBericht(raw: Buffer, onthoud = false): Promise<ParsedMail> {
  const al = gelezen.get(raw); if (al) return al;
  const m = ontleed(raw); if (onthoud) gelezen.set(raw, m);
  return m;
}
async function ontleed(raw: Buffer): Promise<ParsedMail> {
  // Lengte 0: de lezer meldt dan alleen dat er tekst uit de opmaak nodig is, en dat doen we zelf.
  const m = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true, maxHtmlLengthToParse: 0 }) as ParsedMail & { textConversionError?: Error };
  if (m.textConversionError && typeof m.html === "string") m.text = await naarTekst(m.html);
  return m;
}

export interface Adres { name: string; address: string }
/** De adressen uit een kopregel, met kleine letters. */
export function adressenUit(a: AddressObject | AddressObject[] | undefined): Adres[] {
  if (!a) return [];
  return (Array.isArray(a) ? a : [a]).flatMap((o) => o.value).filter((v) => (v.address ?? "").length <= MAX_ADRES).slice(0, MAX_ADRESSEN).map((v) => ({ name: (v.name ?? "").slice(0, 1000), address: (v.address ?? "").toLowerCase() }));
}
