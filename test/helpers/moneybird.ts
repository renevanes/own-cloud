/** Een nagebootste Moneybird, volgens hun openbare beschrijving (github.com/moneybird/openapi). Rekent zelf de btw uit, zoals de echte. */
import http from "node:http";
import type { AddressInfo } from "node:net";

export const TARIEVEN = [["v21", "21% btw", 21, "sales_invoice"], ["v9", "9% btw", 9, "sales_invoice"], ["v0", "0% btw", 0, "sales_invoice"], ["vv", "Btw verlegd", 0, "sales_invoice"], ["i21", "21% btw", 21, "purchase_invoice"], ["i9", "9% btw", 9, "purchase_invoice"], ["i0", "0% btw", 0, "purchase_invoice"], ["ieu", "Btw verlegd binnen de EU", 0, "purchase_invoice"]] as const;
export interface Boeking { id: string; soort: string; reference: string; contact_id: string; date: string; due_date?: string; currency: string; prices_are_incl_tax: boolean; details_attributes: { description: string; price: string; amount: string; tax_rate_id: string }[]; pdf: string[] }
export async function nepMoneybird(sleutel = "goede-sleutel") {
  const s = { administraties: [{ id: "111", name: "Mijn zaak" }], contacten: [{ id: "c1", company_name: "Bestaande Klant B.V.", tax_number: null as string | null, chamber_of_commerce: null as string | null }] as { id: string; [k: string]: unknown }[], boekingen: [] as Boeking[], keren: new Map<string, unknown>(), storing: "" as "" | "wacht" | "weigert" | "stil" | "pdf", verzoeken: 0 };
  const server = http.createServer((req, res) => {
    const delen: Buffer[] = []; req.on("data", (d: Buffer) => delen.push(d)); req.on("end", () => {
      s.verzoeken++; const ruw = Buffer.concat(delen), u = new URL(req.url!, "http://x"), geef = (status: number, o: unknown, kop = {}) => res.writeHead(status, { "content-type": "application/json", ...kop }).end(JSON.stringify(o));
      if (req.headers.authorization !== `Bearer ${sleutel}`) return geef(401, { error: "Unauthorized" });
      if (s.storing === "wacht") return geef(429, { error: "Too many requests" }, { "retry-after": "42" });
      if (u.pathname === "/administrations.json") return geef(200, s.administraties);
      const pad = u.pathname.replace(/^\/111\//, "");
      if (pad === "tax_rates.json") { const t = /tax_rate_type:(\w+)/.exec(u.searchParams.get("filter") ?? "")?.[1]; return geef(200, TARIEVEN.filter((x) => x[3] === t).map(([id, name, p, tax_rate_type]) => ({ id, name, percentage: p.toFixed(1), tax_rate_type, active: true, country: null }))); }
      if (pad === "contacts.json" && req.method === "GET") return geef(200, s.contacten.filter((c) => String(c.company_name).toLowerCase().includes((u.searchParams.get("query") ?? "").toLowerCase())));
      if (pad === "contacts.json") { const c = { tax_number: null, chamber_of_commerce: null, ...(JSON.parse(ruw.toString()) as { contact: object }).contact, id: `c${s.contacten.length + 1}` }; s.contacten.push(c); return geef(201, c); }
      const maak = /^(external_sales_invoices|documents\/purchase_invoices)\.json$/.exec(pad), bij = /^(external_sales_invoices|documents\/purchase_invoices)\/(\w+)\/(attachment|attachments)\.json$/.exec(pad);
      if (maak) {
        const sleutelKop = String(req.headers["idempotency-key"] ?? ""), eerder = s.keren.get(sleutelKop); if (eerder) return geef(201, eerder);
        if (s.storing === "weigert") return geef(422, { error: { contact: ["is niet goed"] } });
        const lijf = JSON.parse(ruw.toString()) as Record<string, Boeking>, b = lijf.external_sales_invoice ?? lijf.purchase_invoice, per = new Map<number, number>(); for (const d of b.details_attributes) { const p = TARIEVEN.find((t) => t[0] === d.tax_rate_id)![2]; per.set(p, (per.get(p) ?? 0) + Number(d.price) * Number(d.amount)); }
        const id = `f${s.boekingen.length + 1}`, incl = [...per].reduce((n, [p, e]) => n + e + Math.round(e * p) / 100, 0), uit = { id, total_price_incl_tax: incl.toFixed(2) };
        s.boekingen.push({ ...b, id, soort: maak[1], pdf: [] }); s.keren.set(sleutelKop, uit); if (s.storing === "stil") return void req.socket.destroy(); return geef(201, uit);
      }
      if (bij) { const b = s.boekingen.find((x) => x.id === bij[2])!; if (s.storing === "pdf" || (bij[1] === "external_sales_invoices") !== (bij[3] === "attachment")) return geef(404, { error: "Not found" }); b.pdf.push(/filename="([^"]*)"/.exec(ruw.toString("latin1"))![1] + (ruw.includes("%PDF-") ? "" : " geen pdf")); return geef(200, {}); }
      geef(404, { error: "Not found" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { ...{ staat: s }, basis: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, dicht: () => server.close() };
}
