/** Een nagebootste Exact Online: aanmelden met een toegang die elke keer wisselt, en de boekingen die wij gebruiken. Streng waar de echte dat is. */
import http from "node:http";
import type { AddressInfo } from "node:net";

const CODES = [["1", "BTW hoog tarief, inclusief", 0.21, "I", "B"], ["2", "BTW hoog tarief, exclusief", 0.21, "E", "B"], ["4", "BTW laag tarief, inclusief", 0.09, "I", "B"], ["0", "Geen BTW", 0, "N", "B"], ["6", "BTW verlegd", 0, "B", "S"], ["7", "Leveringen binnen de EU", 0, "B", "S"], ["9", "Verwerving binnen de EU", 0.21, "B", "P"]] as const;
const REK = [["g-8000", "8000", "Omzet hoog tarief", 110], ["g-8010", "8010", "Overige opbrengsten", 110], ["g-4300", "4300", "Kantoorkosten", 121], ["g-4900", "4900", "Overige algemene kosten", 121], ["g-7000", "7000", "Inkoop", 111]] as const;
export interface ExactBoeking { EntryID: string; soort: string; Type: number; Journal: string; YourRef: string; EntryDate: string; Customer?: string; Supplier?: string; Document?: string; AmountFC: number; VATAmountFC: number; regels: { GLAccount: string; VATCode: string; AmountFC: number; Description: string }[] }
export async function nepExact() {
  const s = { geheim: "geheim-van-de-app", toegang: "", vernieuw: "", codes: new Set<string>(), terug: "", levens: 600, vernieuwd: 0, mis: 0, verzoeken: 0, storing: "" as "" | "wacht" | "verboden" | "weigert" | "stil" | "anders" | "bijlage",
    relaties: [{ ID: "r1", Name: "Bestaande Klant B.V.", VATNumber: null, ChamberOfCommerce: null, Status: "S", IsSupplier: false, GLAccountPurchase: null, GLAccountSales: null }] as ({ ID: string; Name: string } & Record<string, unknown>)[], boekingen: [] as ExactBoeking[], documenten: [] as { ID: string; Subject: string; Type: number; bijlagen: string[] }[] };
  let n = 0; const nieuw = () => { s.toegang = `t${++n}`; s.vernieuw = `v${n}`; return { access_token: s.toegang, refresh_token: s.vernieuw, expires_in: String(s.levens), token_type: "bearer" }; };
  const server = http.createServer((req, res) => {
    const delen: Buffer[] = []; req.on("data", (d: Buffer) => delen.push(d)); req.on("end", () => {
      const ruw = Buffer.concat(delen).toString(), u = new URL(req.url!, "http://x"), geef = (status: number, o: unknown, kop = {}) => { if (status >= 400) s.mis++; res.writeHead(status, { "content-type": "application/json", ...kop }).end(JSON.stringify(o)); }, nee = (status: number, value: string) => geef(status, { error: { code: "", message: { lang: "", value } } });
      if (u.pathname === "/api/oauth2/token") {
        const f = new URLSearchParams(ruw); if (f.get("client_id") !== "app-1" || f.get("client_secret") !== s.geheim) return geef(401, { error: "invalid_client" });
        if (f.get("grant_type") === "authorization_code") return s.codes.delete(f.get("code")!) && f.get("redirect_uri") === s.terug ? geef(200, nieuw()) : geef(400, { error: "invalid_grant" });
        if (f.get("refresh_token") !== s.vernieuw) return geef(400, { error: "invalid_grant" }); s.vernieuwd++; return geef(200, nieuw());
      }
      s.verzoeken++; if (req.headers.authorization !== `Bearer ${s.toegang}`) return nee(401, "Unauthorized");
      if (s.storing === "wacht") return geef(429, {}, { "x-ratelimit-minutely-reset": String(Date.now() + 41_500) }); if (s.storing === "verboden") return nee(403, "Forbidden");
      const pad = decodeURIComponent(u.pathname).replace("/api/v1/", ""), filter = u.searchParams.get("$filter") ?? "", rij = (l: unknown[], volgende?: string) => geef(200, { d: { results: l, ...(volgende ? { __next: volgende } : {}) } });
      if (pad === "current/Me") return rij([{ CurrentDivision: 555 }]);
      if (pad === "555/system/Divisions") return rij([{ Code: 555, Hid: 1, Description: "Mijn zaak" }, { Code: 777, Hid: 2, Description: "Tweede zaak" }]);
      const p = pad.replace(/^555\//, ""), lijf = ruw ? JSON.parse(ruw) as Record<string, never> : {};
      if (p === "vat/VATCodes") return rij(CODES.map(([Code, Description, Percentage, Type, VATTransactionType]) => ({ Code, Description, Percentage, Type, VATTransactionType, IsBlocked: false })));
      if (p === "financial/Journals") return rij([{ Code: "70", Description: "Verkoopboek", Type: 20 }, { Code: "60", Description: "Inkoopboek", Type: 22 }]);
      if (p === "financial/GLAccounts") { const l = REK.map(([ID, Code, Description, Type]) => ({ ID, Code: Code.padStart(9), Description, Type, IsBlocked: false })); return u.searchParams.has("skip") ? rij(l.slice(3)) : rij(l.slice(0, 3), `http://${req.headers.host}${u.pathname}?skip=3`); }
      if (p === "crm/Accounts" && req.method === "GET") { const id = /ID eq guid'([^']+)'/.exec(filter)?.[1], naam = /substringof\('((?:''|[^'])*)',Name\)/.exec(filter)?.[1].replace(/''/g, "'").toLowerCase(); return rij(s.relaties.filter((r) => (id ? r.ID === id : r.Name.toLowerCase().includes(naam!)))); }
      if (p === "crm/Accounts") { const r = { ...(lijf as { Name: string }), ID: `r${s.relaties.length + 1}` }; s.relaties.push(r); return geef(201, { d: r }); }
      const wijzig = /^crm\/Accounts\(guid'(\w+)'\)$/.exec(p); if (wijzig && req.method === "PUT") { Object.assign(s.relaties.find((r) => r.ID === wijzig[1])!, lijf); return void res.writeHead(204).end(); }
      if (p === "documents/Documents") { const d = { ...(lijf as unknown as { Subject: string; Type: number }), ID: `d${s.documenten.length + 1}`, bijlagen: [] }; s.documenten.push(d); return geef(201, { d }); }
      if (p === "documents/DocumentAttachments") { if (s.storing === "bijlage") return nee(500, "Later"); const b = lijf as unknown as { Document: string; FileName: string; Attachment: string }; s.documenten.find((d) => d.ID === b.Document)!.bijlagen.push(b.FileName + (Buffer.from(b.Attachment, "base64").toString("latin1").startsWith("%PDF-") ? "" : " geen pdf")); return geef(201, { d: {} }); }
      const boek = /^(?:salesentry\/Sales|purchaseentry\/Purchase)Entries$/.exec(p); if (!boek) return nee(404, "Not found");
      const verkoop = p.startsWith("sales"), wie = verkoop ? "Customer" : "Supplier";
      if (req.method === "GET") { const m = /^(\w+) eq guid'(\w+)' and YourRef eq '(.*)'$/.exec(filter)!; return rij(s.boekingen.filter((b) => b[wie] === m[2] && b.YourRef === m[3])); }
      if (s.storing === "weigert") return nee(500, "Dagboek is afgesloten");
      const b = lijf as unknown as ExactBoeking & Record<string, ExactBoeking["regels"]>, regels = b[verkoop ? "SalesEntryLines" : "PurchaseEntryLines"], r = s.relaties.find((x) => x.ID === b[wie]);
      if (!r || (verkoop ? r.Status !== "C" : !r.IsSupplier)) return nee(500, `Ongeldig: ${wie}`); if (!regels?.length || regels.some((x) => !REK.some((g) => g[0] === x.GLAccount))) return nee(400, "Verplicht: Grootboekrekening");
      let excl = 0, btw = 0; for (const x of regels) { const c = CODES.find((y) => y[0] === x.VATCode)!, cent = Math.round(x.AmountFC * 100), t = c[3] === "I" ? cent - Math.round(cent / (1 + c[2])) : c[3] === "E" ? Math.round(cent * c[2]) : 0; excl += c[3] === "I" ? cent - t : cent; btw += t; }
      const uit = { ...b, regels, soort: verkoop ? "verkoop" : "inkoop", EntryID: `e${s.boekingen.length + 1}`, AmountFC: (excl + btw + (s.storing === "anders" ? 500 : 0)) / 100, VATAmountFC: btw / 100 }; s.boekingen.push(uit); if (s.storing === "stil") return void req.socket.destroy(); return geef(201, { d: uit });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  /** Wat de browser doet: inloggen, toestemming geven en teruggaan met een code. */
  const log = (adres: string) => { const u = new URL(adres), code = `stam/${Math.random().toString(36).slice(2)}!`; s.codes.add(code); s.terug = u.searchParams.get("redirect_uri")!; return `${new URL(s.terug).pathname}?${new URLSearchParams({ code, state: u.searchParams.get("state")! })}`; };
  return { staat: s, log, basis: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, dicht: () => server.close() };
}
