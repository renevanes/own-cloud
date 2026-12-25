/** Moneybird (developer.moneybird.com, versie 2 van hun API): je eigen facturen als externe verkoopfactuur, die van leveranciers als inkoopfactuur. */
import { fout, registreerKoppeling, type Koppeling, type Uitkomst } from "../koppelingen/index.js";
import { registreerPakket, Wachten, type Boekregel, type Relatie, type Soort } from "./index.js";

/** Alleen de test zet hier een nagebootste Moneybird neer. */
export const MONEYBIRD = { basis: "https://moneybird.com/api/v2" };
const web = (administratie: string, pad: string) => `https://moneybird.com/${administratie}/${pad}`;

registreerKoppeling({
  id: "moneybird", soort: "boekhouden", naam: "Moneybird", uitleg: "Je facturen en die van leveranciers komen met de pdf in je administratie te staan. Geef de sleutel toegang tot verkoopfacturen en documenten.", site: "https://moneybird.com/user/applications/new",
  velden: [{ id: "sleutel", naam: "Persoonlijke API-sleutel", geheim: true }, { id: "administratie", naam: "Nummer van je administratie", uitleg: "Alleen nodig als je er meer dan een hebt.", optioneel: true }],
  hosts: () => [new URL(MONEYBIRD.basis).hostname], kop: (v) => ({ Authorization: `Bearer ${v.sleutel}` }),
  test: async (k) => `Moneybird, ${(await administratie(k)).name}`,
});

interface Administratie { id: string; name: string }
async function administratie(k: Koppeling): Promise<Administratie> {
  const r = await k.haal(`${MONEYBIRD.basis}/administrations.json`); if (r.status === 401 || r.status === 403) throw fout("Moneybird neemt deze sleutel niet aan");
  const l = goed(r).json<Administratie[]>().map((a) => ({ id: String(a.id), name: String(a.name) })), wil = k.velden.administratie?.trim();
  if (wil) { const a = l.find((x) => x.id === wil); if (!a) throw fout("Deze sleutel hoort niet bij die administratie"); return a; }
  if (!l.length) throw fout("Bij deze sleutel hoort geen administratie");
  if (l.length > 1) throw fout(`Je hebt meer administraties. Vul het nummer in van de goede: ${l.slice(0, 6).map((a) => `${a.name} ${a.id}`).join(", ")}`);
  return l[0];
}
function goed(r: Uitkomst): Uitkomst {
  if (r.ok) return r;
  if (r.status === 429) throw new Wachten(Math.min(600, Number(r.kop["retry-after"]) || 60));
  let uitleg = ""; try { const e = (JSON.parse(r.tekst) as { error?: unknown }).error; uitleg = typeof e === "string" ? e : e && typeof e === "object" ? Object.entries(e).filter(([, v]) => Array.isArray(v) || typeof v === "string").map(([n, v]) => `${n} ${Array.isArray(v) ? v.join(", ") : v}`).join("; ") : ""; } catch { /* dan alleen het nummer */ }
  throw Object.assign(fout(uitleg ? `Moneybird zegt: ${uitleg.slice(0, 200)}` : `Moneybird gaf een fout (${r.status})`, 502), { pakket: r.status });
}
const adm = (doel: string) => doel.slice("moneybird:".length);
const basis = (doel: string) => `${MONEYBIRD.basis}/${adm(doel)}`;
const plat = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// ───────── Btw-tarieven ─────────

interface Tarief { id: string; name: string; percentage: string | number | null; tax_rate_type: string; country: string | null; active: boolean | null }
const tarieven = new Map<string, { tot: number; lijst: Tarief[] }>();
async function tariefLijst(k: Koppeling, doel: string, type: string): Promise<Tarief[]> {
  const sleutel = `${k.id}|${doel}|${type}`, eerder = tarieven.get(sleutel); if (eerder && eerder.tot > Date.now()) return eerder.lijst;
  const lijst = goed(await k.haal(`${basis(doel)}/tax_rates.json?filter=${encodeURIComponent(["tax_rate_type:" + type, "active:true"].join(","))}&per_page=100`)).json<Tarief[]>().filter((t) => t.tax_rate_type === type && t.active !== false && !t.country);
  tarieven.set(sleutel, { tot: Date.now() + 10 * 6e4, lijst }); return lijst;
}
const EU = /^(AT|BE|BG|CY|CZ|DE|DK|EE|EL|ES|FI|FR|HR|HU|IE|IT|LT|LU|LV|MT|PL|PT|RO|SE|SI|SK|XI)$/;
/** De tarieven zonder btw herkennen we aan hun naam; die kan iemand zelf veranderen, dus we raden niet als er niets past. */
export function kiesTarief(lijst: Tarief[], soort: Soort, r: Pick<Boekregel, "btw" | "land">): string {
  const pct = (n: number) => lijst.filter((t) => Number(t.percentage) === n), naam = (re: RegExp) => lijst.find((t) => re.test(t.name));
  const bijzonder = /verlegd|intra|binnen de eu|buiten de eu|export|import|reverse|vrijgesteld|geen btw|exempt/i, gewoon = (n: number) => pct(n).find((t) => !bijzonder.test(t.name));
  const buiten = /buiten de eu|outside|export|import/i, eu = /intra|binnen de eu|within the eu/i, geen = /vrijgesteld|geen btw|exempt|no vat/i;
  const t = r.btw === "hoog" ? gewoon(21) : r.btw === "laag" ? gewoon(9) : r.btw === "nul" ? gewoon(0) ?? naam(geen) : r.btw === "vrij" || r.btw === "geen" ? naam(geen) ?? gewoon(0) : r.btw === "export" ? naam(buiten) : r.btw === "eu" ? naam(eu)
    : soort === "inkoop" && r.land && r.land !== "NL" ? naam(EU.test(r.land) ? eu : buiten) : naam(/verlegd|reverse/i);
  if (!t) throw fout("In Moneybird vonden we geen btw-tarief dat hierbij past. Zet deze factuur er zelf in.");
  return t.id;
}

// ───────── Oversturen ─────────

const geld = (centen: number) => (centen / 100).toFixed(2), cent = (s: unknown) => (s === null || s === undefined || !Number.isFinite(Number(s)) ? null : Math.round(Number(s) * 100));
const PAD: Record<Soort, string> = { verkoop: "external_sales_invoices", inkoop: "documents/purchase_invoices" };
interface Contact { id: string; company_name: string | null; tax_number: string | null; chamber_of_commerce: string | null }

registreerPakket({
  dienst: "moneybird",
  doel: async (k) => `moneybird:${(await administratie(k)).id}`,
  /** Eerst kijken of hij er al staat: op btw-nummer, KVK of dezelfde naam (met of zonder puntjes in B.V.). */
  async relatie(k: Koppeling, doel: string, r: Relatie) {
    const l = goed(await k.haal(`${basis(doel)}/contacts.json?query=${encodeURIComponent(r.naam.replace(/[\s,]+(?:b\.?v|n\.?v|v\.?o\.?f)\.?$/i, ""))}&per_page=50`)).json<Contact[]>();
    const er = l.find((c) => r.btw && c.tax_number && plat(c.tax_number) === plat(r.btw)) ?? l.find((c) => r.kvk && c.chamber_of_commerce && plat(c.chamber_of_commerce) === plat(r.kvk)) ?? l.find((c) => c.company_name && plat(c.company_name) === plat(r.naam));
    if (er) return String(er.id);
    const contact = Object.fromEntries(Object.entries({ company_name: r.naam, address1: r.straat, zipcode: r.postcode, city: r.plaats, country: r.land, chamber_of_commerce: r.kvk, tax_number: r.btw, send_invoices_to_email: r.mail }).filter(([, v]) => v));
    return String(goed(await k.haal(`${basis(doel)}/contacts.json`, { json: { contact } })).json<Contact>().id);
  },
  async factuur(k, doel, z, relatie) {
    const lijst = await tariefLijst(k, doel, z.soort === "verkoop" ? "sales_invoice" : "purchase_invoice");
    const inhoud = { contact_id: relatie, reference: z.nummer || z.id.slice(0, 8), date: z.datum, ...(z.vervalt ? { due_date: z.vervalt } : {}), currency: z.valuta, prices_are_incl_tax: false, ...(z.soort === "verkoop" ? { source: "Eigen Cloud" } : {}),
      details_attributes: z.regels.map((r) => ({ description: r.tekst, amount: "1", price: geld(r.excl), tax_rate_id: kiesTarief(lijst, z.soort, r) })) };
    const r = goed(await k.haal(`${basis(doel)}/${PAD[z.soort]}.json`, { json: z.soort === "verkoop" ? { external_sales_invoice: inhoud } : { purchase_invoice: inhoud }, kop: { "Idempotency-Key": z.sleutel } })).json<{ id: string; total_price_incl_tax?: string }>();
    return { extern: String(r.id), adres: web(adm(doel), `${z.soort === "verkoop" ? "external_sales_invoices" : "documents"}/${r.id}`), incl: cent(r.total_price_incl_tax) };
  },
  async pdf(k, doel, soort, extern, naam, inhoud) {
    const grens = `ec${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`, soortNaam = /\.xml$/i.test(naam) ? "text/xml" : /\.png$/i.test(naam) ? "image/png" : /\.jpe?g$/i.test(naam) ? "image/jpeg" : "application/pdf";
    const lijf = Buffer.concat([Buffer.from(`--${grens}\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: ${soortNaam}\r\n\r\n`), inhoud, Buffer.from(`\r\n--${grens}--\r\n`)]);
    goed(await k.haal(`${basis(doel)}/${PAD[soort]}/${encodeURIComponent(extern)}/${soort === "verkoop" ? "attachment" : "attachments"}.json`, { inhoud: lijf, kop: { "Content-Type": `multipart/form-data; boundary=${grens}` }, tijd: 60_000 }));
  },
});
