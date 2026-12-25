/** Betalen: je klant betaalt online en het geld komt bij jouw eigen betaaldienst binnen. Eigen Cloud zit er nooit tussen. */
import { veiligAdres } from "../veiligophalen.js";
import { fout, registreerKoppeling, type Uitkomst } from "./index.js";

/** Alleen de test zet hier een nagebootste Mollie neer. */
export const MOLLIE = { basis: "https://api.mollie.com/v2" };
interface Link { id: string; mode: string; amount: { value: string; currency: string } | null; paidAt?: string | null; archived?: boolean; _links: { paymentLink: { href: string } } }

function goed(r: Uitkomst): Uitkomst {
  if (r.ok) return r;
  if (r.status === 429) throw fout("Mollie heeft het druk. Probeer het over een minuut nog eens.", 503);
  let uitleg = ""; try { uitleg = String((JSON.parse(r.tekst) as { detail?: unknown }).detail ?? ""); } catch { /* geen uitleg */ }
  throw Object.assign(fout(uitleg ? `Mollie zegt: ${uitleg.slice(0, 200)}` : `Mollie gaf een fout (${r.status})`, 502), { dienst: r.status });
}
const link = (id: string) => { if (!/^pl_\w+$/.test(id)) throw fout("Mollie gaf geen leesbaar antwoord", 502); return `${MOLLIE.basis}/payment-links/${id}`; };

registreerKoppeling({
  id: "mollie", soort: "betalen", naam: "Mollie", uitleg: "Je klant betaalt met iDEAL, kaart of wat je bij Mollie aanzet. Betaalde facturen worden vanzelf afgevinkt. Mollie rekent kosten per betaling.", site: "https://my.mollie.com/dashboard/developers/api-keys",
  velden: [{ id: "sleutel", naam: "Live API-sleutel", geheim: true, uitleg: "Begint met live_. Je vindt hem bij Mollie onder Developers." }],
  hosts: () => [new URL(MOLLIE.basis).hostname], kop: (v) => ({ Authorization: `Bearer ${v.sleutel}` }),
  async test(k) {
    // Met een proefsleutel lijkt een factuur betaald terwijl er geen geld binnenkomt.
    if (k.velden.sleutel.startsWith("test_")) throw fout("Dit is een proefsleutel. Daarmee komt er geen geld binnen. Vul de sleutel in die met live_ begint.");
    const r = await k.haal(`${MOLLIE.basis}/payment-links?limit=1`); if (r.status === 401 || r.status === 403) throw fout("Mollie neemt deze sleutel niet aan");
    goed(r); return "Mollie";
  },
  betalen: {
    async maak(k, b) {
      const r = goed(await k.haal(`${MOLLIE.basis}/payment-links`, { json: { description: b.tekst.slice(0, 255), amount: { currency: "EUR", value: (b.bedrag / 100).toFixed(2) } }, kop: { "Idempotency-Key": b.eens } })).json<Link>();
      const adres = veiligAdres(r._links.paymentLink.href).href; link(r.id); return { extern: r.id, adres };
    },
    async stand(k, extern) {
      const r = goed(await k.haal(link(extern))).json<Link>();
      return r.paidAt && r.mode !== "test" && r.amount?.currency === "EUR" ? { dag: new Date(r.paidAt).toISOString().slice(0, 10), bedrag: Math.round(Number(r.amount.value) * 100) } : null;
    },
    async stop(k, extern) { goed(await k.haal(link(extern), { methode: "PATCH", json: { archived: true } })); },
  },
});

const vul = (adres: string, v: Record<"bedrag" | "nummer", string>) => adres.replace(/\{(bedrag|nummer)\}/g, (_, n: "bedrag" | "nummer") => encodeURIComponent(v[n]));
registreerKoppeling({
  id: "betaalpagina", soort: "betalen", naam: "Je eigen betaalpagina", uitleg: "Een vast adres waar je klant kan betalen, zoals van PayPal of je bank. Wij horen niet of er betaald is, dus afvinken doe je zelf.",
  velden: [{ id: "adres", naam: "Adres van de pagina", voorbeeld: "https://paypal.me/jouwnaam/{bedrag}EUR", uitleg: "Zet {bedrag} en {nummer} op de plek waar het bedrag en het factuurnummer komen." }],
  async test(k) {
    const a = veiligAdres(vul(k.velden.adres, { bedrag: "1.00", nummer: "a" })), b = veiligAdres(vul(k.velden.adres, { bedrag: "2.50", nummer: "b" }));
    if (a.host !== b.host || /[{}]|%7[bd]/i.test(a.href)) throw fout("Gebruik alleen {bedrag} en {nummer}, na de naam van de site");
    return a.hostname;
  },
  betalen: { maak: async (k, b) => ({ extern: null, adres: veiligAdres(vul(k.velden.adres, { bedrag: (b.bedrag / 100).toFixed(2), nummer: b.nummer })).href }) },
});
