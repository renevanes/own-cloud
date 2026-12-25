/**
 * Exact Online (REST, start.exactonline.nl): je facturen als verkoopboeking, die van leveranciers als inkoopboeking, met de pdf als document.
 * Je maakt daar zelf een app aan voor eigen gebruik (Import/Export, App registraties) en logt er een keer mee in; zie koppelingen/aanmelden.ts.
 *
 * Exact blokkeert een uur lang wie te veel fouten maakt en laat 60 verzoeken per minuut toe. We kijken dus eerst en sturen dan pas. Er is geen
 * sleutel tegen dubbele verzoeken: daarom zoeken we altijd eerst of deze klant al een boeking met dit factuurnummer heeft.
 */
import { fout, registreerKoppeling, type Koppeling, type Uitkomst } from "../koppelingen/index.js";
import { registreerPakket, Wachten, type Relatie, type Soort, type Vraag } from "./index.js";
import { kiesTarief, type Tarief } from "./tarief.js";

/** Alleen de test zet hier een nagebootste Exact neer. */
export const EXACT = { basis: "https://start.exactonline.nl" };

registreerKoppeling({
  id: "exact", soort: "boekhouden", naam: "Exact Online", uitleg: "Je facturen en die van leveranciers komen met de pdf in je administratie te staan. Maak daarvoor in Exact Online een app voor eigen gebruik, bij Import/Export, App registraties.", site: "https://start.exactonline.nl",
  velden: [{ id: "id", naam: "Client ID" }, { id: "geheim", naam: "Client secret", geheim: true }, { id: "administratie", naam: "Nummer van je administratie", uitleg: "Leeg is de administratie waar je in Exact Online het laatst in werkte.", optioneel: true }],
  hosts: () => [new URL(EXACT.basis).hostname], kop: (v) => ({ Authorization: `Bearer ${v._toegang}` }),
  oauth: () => ({ aanmelden: `${EXACT.basis}/api/oauth2/auth`, token: `${EXACT.basis}/api/oauth2/token` }),
  test: async (k) => `Exact Online, ${(await administratie(k)).naam}`,
});

// ───────── Vragen ─────────

function goed(r: Uitkomst): Uitkomst {
  if (r.ok) return r;
  if (r.status === 429) { const tot = Number(r.kop["x-ratelimit-minutely-reset"] ?? r.kop["x-ratelimit-reset"]) - Date.now(); throw new Wachten(Math.min(600, Math.max(5, Number(r.kop["retry-after"]) || (tot > 0 ? Math.ceil(tot / 1000) : 60)))); }
  let uitleg = ""; try { const m = (JSON.parse(r.tekst) as { error?: { message?: { value?: string } } }).error?.message?.value; uitleg = typeof m === "string" ? m.trim() : ""; } catch { /* dan alleen het nummer */ }
  if (r.status === 403) throw Object.assign(fout("Exact Online laat dit niet toe. Geef de app en jezelf daar rechten voor relaties, verkoop, inkoop, financieel en documenten.", 502), { pakket: 403 });
  throw Object.assign(fout(uitleg ? `Exact Online zegt: ${uitleg.slice(0, 200)}` : `Exact Online gaf een fout (${r.status})`, 502), { pakket: r.status });
}
type Rijen<T> = { d?: T[] | { results?: T[]; __next?: string } };
/** Een lijst komt in stukken van zestig. */
async function lijst<T>(k: Koppeling, pad: string, stukken = 1): Promise<T[]> {
  const uit: T[] = []; let url: string | undefined = `${EXACT.basis}/api/v1/${pad}`;
  for (let n = 0; url && n < stukken; n++) { const d: Rijen<T>["d"] = goed(await k.haal(url)).json<Rijen<T>>().d; uit.push(...(Array.isArray(d) ? d : d?.results ?? [])); url = Array.isArray(d) ? undefined : d?.__next; }
  return uit;
}
const maakAan = async <T>(k: Koppeling, pad: string, json: unknown, tijd?: number) => goed(await k.haal(`${EXACT.basis}/api/v1/${pad}`, { json, tijd })).json<{ d: T }>().d;
const vraag = (velden: string, filter = "") => `?$select=${velden}${filter ? `&$filter=${encodeURIComponent(filter)}` : ""}`;
const tekst = (s: string) => `'${s.replace(/'/g, "''")}'`;
const adm = (doel: string) => doel.slice("exact:".length);

interface Administratie { code: string; naam: string }
async function administratie(k: Koppeling): Promise<Administratie> {
  const nu = String((await lijst<{ CurrentDivision: number }>(k, `current/Me${vraag("CurrentDivision")}`))[0]?.CurrentDivision ?? ""); if (!/^\d+$/.test(nu)) throw fout("Bij deze aanmelding hoort geen administratie");
  // Op het scherm van Exact staat een ander nummer (Hid) dan in de adressen (Code). Allebei is goed.
  const l = await lijst<{ Code: number; Hid?: number | string; Description: string }>(k, `${nu}/system/Divisions${vraag("Code,Hid,Description")}`, 5), wil = k.velden.administratie?.trim();
  const a = wil ? l.find((x) => String(x.Hid) === wil) ?? l.find((x) => String(x.Code) === wil) : l.find((x) => String(x.Code) === nu) ?? { Code: Number(nu), Description: nu };
  if (!a) throw fout("Je hebt geen toegang tot die administratie"); return { code: String(a.Code), naam: String(a.Description).trim() };
}

// ───────── Wat er in de administratie staat ─────────

interface Btwcode extends Tarief { /** I: het bedrag is met btw. */ inclusief: boolean }
interface Rekening { ID: string; Code: string; Description: string; Type: number }
interface Boeken { btw: Record<Soort, Btwcode[]>; dagboek: Record<Soort, { id: string; naam: string }[]>; omzet: Rekening[]; kosten: Rekening[] }
const kast = new Map<string, { tot: number; boeken: Promise<Boeken> }>();
function boeken(k: Koppeling, doel: string): Promise<Boeken> {
  const sleutel = `${k.id}|${doel}`, er = kast.get(sleutel); if (er && er.tot > Date.now()) return er.boeken;
  const nieuw = haalBoeken(k, adm(doel)); kast.set(sleutel, { tot: Date.now() + 10 * 6e4, boeken: nieuw }); nieuw.catch(() => kast.delete(sleutel)); return nieuw;
}
async function haalBoeken(k: Koppeling, a: string): Promise<Boeken> {
  const codes = (await lijst<{ Code: string; Description: string; Percentage: number | null; Type: string; VATTransactionType?: string; IsBlocked?: boolean }>(k, `${a}/vat/VATCodes${vraag("Code,Description,Percentage,Type,VATTransactionType,IsBlocked")}`, 5)).filter((c) => !c.IsBlocked);
  // Het percentage komt als breuk (0,21). Een code zonder btw in de prijs gaat voor: dan hoeven we niets om te rekenen.
  const btw = (weg: string) => codes.filter((c) => c.VATTransactionType !== weg).map((c) => ({ id: c.Code.trim(), name: c.Description, percentage: Math.round((c.Percentage ?? 0) * (Math.abs(c.Percentage ?? 0) <= 1 ? 1e4 : 100)) / 100, inclusief: c.Type === "I" })).sort((x, y) => Number(x.inclusief) - Number(y.inclusief));
  const dag = (await lijst<{ Code: string; Description: string; Type: number; IsBlocked?: boolean }>(k, `${a}/financial/Journals${vraag("Code,Description,Type,IsBlocked", "Type eq 20 or Type eq 22")}`, 3)).filter((j) => !j.IsBlocked), boek = (type: number) => dag.filter((j) => j.Type === type).map((j) => ({ id: j.Code.trim(), naam: `${j.Code.trim()} ${j.Description}` })).sort((x, y) => x.id.localeCompare(y.id));
  const rek = (await lijst<Rekening & { IsBlocked?: boolean }>(k, `${a}/financial/GLAccounts${vraag("ID,Code,Description,Type,IsBlocked", "BalanceType eq 'W'")}`, 10)).filter((r) => !r.IsBlocked).map((r) => ({ ...r, Code: r.Code.trim() })).sort((x, y) => x.Code.localeCompare(y.Code)), omzet = rek.filter((r) => r.Type === 110);
  return { btw: { verkoop: btw("P"), inkoop: btw("S") }, dagboek: { verkoop: boek(20), inkoop: boek(22) }, omzet: omzet.length ? omzet : rek.filter((r) => r.Code.startsWith("8")), kosten: rek.filter((r) => r.Type !== 110) };
}
async function keuzes(k: Koppeling, doel: string): Promise<Vraag[]> {
  const b = await boeken(k, doel), rek = (l: Rekening[]) => l.map((r) => ({ id: r.ID, naam: `${r.Code} ${r.Description}` })), liefst = (l: Rekening[], ...re: RegExp[]) => re.map((x) => l.find((r) => x.test(r.Description))).find(Boolean)?.ID ?? l[0].ID;
  if (!b.omzet.length || !b.kosten.length || !b.dagboek.verkoop.length || !b.dagboek.inkoop.length) throw fout("In deze administratie vonden we geen verkoopboek, inkoopboek of rekeningen voor omzet en kosten.");
  return [
    { id: "omzet", naam: "Omzet boeken op", lijst: rek(b.omzet), standaard: liefst(b.omzet, /omzet.*(?:hoog|21|dienst)/i, /omzet|opbrengst/i) },
    { id: "kosten", naam: "Kosten boeken op", lijst: rek(b.kosten), standaard: liefst(b.kosten, /overige (?:algemene )?kosten/i, /algemene kosten|kantoorkosten/i, /kosten/i) },
    { id: "verkoopboek", naam: "Verkoopboek", lijst: b.dagboek.verkoop, standaard: b.dagboek.verkoop[0].id },
    { id: "inkoopboek", naam: "Inkoopboek", lijst: b.dagboek.inkoop, standaard: b.dagboek.inkoop[0].id },
  ];
}

// ───────── Oversturen ─────────

const plat = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""), geld = (centen: number) => Math.round(centen) / 100;
interface Rel { ID: string; Name: string; VATNumber: string | null; ChamberOfCommerce: string | null; Status: string | null; IsSupplier: boolean | null; GLAccountPurchase: string | null; GLAccountSales: string | null }
const REL = "ID,Name,VATNumber,ChamberOfCommerce,Status,IsSupplier,GLAccountPurchase,GLAccountSales";
const PAD = { verkoop: { pad: "salesentry/SalesEntries", wie: "Customer", regels: "SalesEntryLines", type: 20, credit: 21, document: 10 }, inkoop: { pad: "purchaseentry/PurchaseEntries", wie: "Supplier", regels: "PurchaseEntryLines", type: 30, credit: 31, document: 20 } } as const;
/** Een pdf gaat als tekst mee, een derde groter, en Exact neemt hooguit 10 MB aan. */
const TE_GROOT = 7 * 1024 ** 2;

registreerPakket({
  dienst: "exact", keuzes,
  doel: async (k) => `exact:${(await administratie(k)).code}`,
  async relatie(k, doel, r: Relatie) {
    const a = adm(doel), kern = r.naam.replace(/[\s,]+(?:b\.?v|n\.?v|v\.?o\.?f)\.?$/i, ""), btw = r.btw.replace(/[\s.]/g, "").toUpperCase();
    const l = await lijst<Rel>(k, `${a}/crm/Accounts${vraag(REL, [btw && `VATNumber eq ${tekst(btw)}`, r.kvk && `ChamberOfCommerce eq ${tekst(r.kvk)}`, `substringof(${tekst(kern)},Name)`].filter(Boolean).join(" or "))}`, 2);
    const er = l.find((c) => btw && c.VATNumber && plat(c.VATNumber) === plat(btw)) ?? l.find((c) => r.kvk && c.ChamberOfCommerce && plat(c.ChamberOfCommerce) === plat(r.kvk)) ?? l.find((c) => plat(c.Name) === plat(r.naam));
    const rol = r.soort === "verkoop" ? { Status: "C" } : { IsSupplier: true };
    if (!er) return (await maakAan<Rel>(k, `${a}/crm/Accounts`, Object.fromEntries(Object.entries({ Name: r.naam.slice(0, 50), AddressLine1: r.straat, Postcode: r.postcode, City: r.plaats, Country: r.land || btw.match(/^[A-Z]{2}/)?.[0] || "NL", ChamberOfCommerce: r.kvk, VATNumber: btw, Email: r.mail, ...rol }).filter(([, v]) => v)))).ID;
    // Hij stond er al, maar nog niet als klant of als leverancier.
    if (r.soort === "verkoop" ? er.Status !== "C" : !er.IsSupplier) goed(await k.haal(`${EXACT.basis}/api/v1/${a}/crm/Accounts(guid'${er.ID}')`, { methode: "PUT", json: rol }));
    return er.ID;
  },
  async factuur(k, doel, z, relatie, bijlage) {
    const a = adm(doel), p = PAD[z.soort], ref = (z.nummer || z.id.slice(0, 8)).slice(0, 30), b = await boeken(k, doel);
    type Boeking = { EntryID: string; AmountFC: number | null; VATAmountFC: number | null };
    // Of het totaal in Exact met of zonder btw is, verschilt per veld: past een van de twee, dan klopt het.
    const uit = (e: Boeking, opmerking = "") => { const t = Math.round((e.AmountFC ?? 0) * 100), met = t + Math.round((e.VATAmountFC ?? 0) * 100); return { extern: e.EntryID, adres: EXACT.basis, incl: e.AmountFC === null || e.AmountFC === undefined ? null : [t, met].find((x) => Math.abs(Math.abs(x) - Math.abs(z.incl)) <= 1) === undefined ? t : z.incl, opmerking }; };
    const er = (await lijst<Boeking>(k, `${a}/${p.pad}${vraag("EntryID,AmountFC,VATAmountFC", `${p.wie} eq guid'${relatie}' and YourRef eq ${tekst(ref)}`)}`))[0]; if (er) return uit(er);
    const eigen = (await lijst<Rel>(k, `${a}/crm/Accounts${vraag("ID,GLAccountPurchase,GLAccountSales", `ID eq guid'${relatie}'`)}`))[0], rekening = (z.soort === "verkoop" ? eigen?.GLAccountSales || z.keuzes.omzet : eigen?.GLAccountPurchase || z.keuzes.kosten), dagboek = z.keuzes[z.soort === "verkoop" ? "verkoopboek" : "inkoopboek"];
    if (!rekening || !dagboek) throw fout("Kies eerst bij Instellen op welke rekeningen we mogen boeken.");
    const regels = z.regels.map((r) => { const c = kiesTarief(b.btw[z.soort], z.soort, r, "Exact Online"); return { GLAccount: rekening, Description: r.tekst.slice(0, 60), VATCode: c.id, AmountFC: geld(c.inclusief && (r.btw === "hoog" || r.btw === "laag") ? r.excl + Math.round((r.excl * Number(c.percentage)) / 100) : r.excl) }; });
    const pdf = await bijlage.inhoud(), groot = !!pdf && pdf.inhoud.length > TE_GROOT; let doc = bijlage.lees("document");
    if (pdf && !groot && !bijlage.lees("pdf")) {
      if (!doc) { doc = (await maakAan<{ ID: string }>(k, `${a}/documents/Documents`, { Subject: `${z.relatie.naam} ${ref}`.slice(0, 100), Type: p.document, Account: relatie, DocumentDate: z.datum })).ID; bijlage.zet("document", doc); }
      await maakAan(k, `${a}/documents/DocumentAttachments`, { Document: doc, FileName: pdf.naam, Attachment: pdf.inhoud.toString("base64") }, 60_000); bijlage.zet("pdf", "1");
    }
    const e = await maakAan<Boeking>(k, `${a}/${p.pad}`, { [p.wie]: relatie, Journal: dagboek, Type: z.incl < 0 ? p.credit : p.type, EntryDate: z.datum, ...(z.vervalt ? { DueDate: z.vervalt } : {}), Currency: z.valuta, YourRef: ref, Description: `${z.relatie.naam} ${ref}`.slice(0, 60), ...(doc ? { Document: doc } : {}), [p.regels]: regels });
    return uit(e, groot ? "Geboekt, maar de pdf is te groot voor Exact Online. Voeg hem daar zelf toe." : "");
  },
});
