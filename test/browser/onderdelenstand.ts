/** Een nagebootste cloud voor "Alle onderdelen": twee servers bij twee aanbieders, wat eraan vastzit, en wat er in het account verder nog staat. Zelfde vorm als src/cluster/onderdelen/routes.ts. */
export const NU = Date.now(), UUR = 3600e3, DAG = 24 * UUR;
const kort = (id: string, soort: string, naam: string, meer: object = {}) => ({ id, soort, naam, aanbieder: "hetzner", van: "Hetzner Cloud", plek: "Falkenstein", stand: "goed", type: null, gb: null, maand: null, hoort: "cloud", los: false, anders: 0, ip: null, rol: null, wie: null, weg: null, ...meer });
export const LIJST = [
  kort("aaaaaaaaaaa1", "server", "Hetzner Falkenstein", { stand: "aan", type: "cx33", gb: 80, maand: 6.65, ip: "142.132.10.20", rol: "hoofd", wie: "data-1", anders: 1 }),
  kort("aaaaaaaaaaa2", "server", "UpCloud Amsterdam", { aanbieder: "upcloud", van: "UpCloud", plek: "Amsterdam", stand: "aan", type: "2xCPU-4GB", gb: 80, maand: 26, ip: "94.237.1.2", rol: "reserve", wie: "data-2" }),
  kort("aaaaaaaaaaa3", "schijf", "eigen-schijf", { stand: "vast", type: "Volume", gb: 50 }), kort("aaaaaaaaaaa4", "adres", "142.132.10.20", { stand: "vast", type: "Primary IP", ip: "142.132.10.20" }),
  kort("aaaaaaaaaaa5", "firewall", "eigen-cloud"), kort("aaaaaaaaaaa6", "opslag", "hetzner-fsn1-een-lange-naam-van-een-bucket-met-nummer-1234567890", { wie: "hetzner-fsn1", gb: null }),
  kort("aaaaaaaaaaa7", "dns", "voorbeeld.nl", { aanbieder: "desec", van: "deSEC", plek: "" }), kort("aaaaaaaaaaa8", "certificaat", "cloud.voorbeeld.nl", { aanbieder: "cloud", van: "cloud", plek: "" }),
  kort("bbbbbbbbbbb1", "schijf", "voorbeeld oude schijf", { aanbieder: "upcloud", van: "UpCloud", plek: "Amsterdam", stand: "los", type: "maxiops", gb: 80, hoort: "rest", los: true }), kort("bbbbbbbbbbb2", "adres", "5.75.1.1", { stand: "los", ip: "5.75.1.1", hoort: "account", los: true, maand: 0.6 }),
  kort("bbbbbbbbbbb3", "server", "webshop", { stand: "aan", type: "cx23", ip: "5.75.2.2", hoort: "account" }),
];
export const lijst = (meer: object = {}) => ({
  enabled: true, beheerd: false, bezig: false, lijst: LIJST,
  bij: [{ id: "hetzner", naam: "Hetzner Cloud", at: NU - 10 * 60_000, dicht: null, gemist: [] }, { id: "upcloud", naam: "UpCloud", at: NU - 10 * 60_000, dicht: null, gemist: [{ soort: "netwerk", waarom: "mag-niet" }] }, { id: "desec", naam: "deSEC", at: NU - UUR, dicht: "lukte-niet", gemist: [] }],
  laatst: [{ id: 9, onderdeel: "aaaaaaaaaaa1", at: NU - UUR, wat: "type", oud: "cx23", nieuw: "cx33", door: "buiten", soort: "server", naam: "Hetzner Falkenstein" }, { id: 8, onderdeel: "aaaaaaaaaaa2", at: NU - 2 * DAG, wat: "feit:versie", oud: "1.309", nieuw: "1.310", door: "update", soort: "server", naam: "UpCloud Amsterdam" },
    { id: 6, onderdeel: "bbbbbbbbbbb1", at: NU - 9 * DAG, wat: "nieuw", oud: null, nieuw: null, door: "buiten", soort: "schijf", naam: "voorbeeld oude schijf" }], ...meer,
});
/** Eén onderdeel, op zijn kenmerk, het nummer van de server of de naam van de opslag. */
export function onderdeel(wat: string) {
  const r = LIJST.find((x) => x.id === wat || x.wie === wat); if (!r) return null;
  const server = r.soort === "server", basis = { ...r, nummer: "104857601", regio: r.plek ? "fsn1" : null, kosten: { maand: r.maand, bij: server && r.hoort === "cloud" ? 0.5 : 0 }, eerst: NU - 20 * DAG, gemaakt: NU - 30 * DAG, verschil: [] as object[], gelezen: { at: NU - 10 * 60_000, dicht: null, mis: null }, aan: [] as object[], log: [] as object[], meer: false, taken: [] as object[], ruw: [["id", "104857601"], ["name", r.naam]],
    daar: { cpus: null as number | null, ram: null as number | null, feiten: { "stand-daar": "available" } as Record<string, unknown>, labels: {} }, hier: r.hoort === "cloud" ? { type: r.type, feiten: {} as Record<string, unknown> } : null };
  if (server) Object.assign(basis, {
    daar: { cpus: 4, ram: 8, labels: { cluster: "voorbeeld", node: "data-1" }, feiten: { ipv4: [r.ip], ipv6: ["2a01:4f8:1c1b:aaaa::1"], datacenter: "Falkenstein", besturing: "Ubuntu 24.04", beveiligd: false, "back-ups": false, "stand-daar": "running", "verkeer-inbegrepen": "20 TB", omgekeerd: ["static.20.10.132.142.clients.your-server.de"] } },
    aan: LIJST.filter((x) => ["aaaaaaaaaaa3", "aaaaaaaaaaa4", "aaaaaaaaaaa5", "aaaaaaaaaaa7"].includes(x.id)), ruw: Array.from({ length: 60 }, (_, i) => [`public_net.ipv4.veld_${i}`, `waarde ${i}`]),
  });
  // Wat er aan te passen is: src/cluster/onderdelen/aanpassen.ts.
  Object.assign(basis, { kan: { naam: { eigen: null }, herstart: server && r.hoort === "cloud" ? { niet: null, data: 2, beslist: 1 } : null, groter: server && r.hoort === "cloud", kleiner: server && r.hoort === "cloud", maat: server && r.hoort === "cloud" ? { gekozen: false } : null, weg: r.los ? { niet: null } : null } });
  if (r.wie === "data-1") Object.assign(basis, {
    hier: { type: "cx23", feiten: { rol: "hoofd", versie: "1.310", status: "ready", "mail-open": "dicht", "fw-stand": "dicht", ipv4: [r.ip], cloudadres: "142.132.10.20" } }, verschil: [{ wat: "type", hier: "cx23", daar: "cx33" }],
    log: [{ id: 9, at: NU - UUR, wat: "type", oud: "cx23", nieuw: "cx33", door: "buiten" }, { id: 7, at: NU - 3 * DAG, wat: "feit:rol", oud: "reserve", nieuw: "hoofd", door: "wissel" }, { id: 5, at: NU - 4 * DAG, wat: "aan", oud: null, nieuw: "schijf|eigen-schijf", door: "taak:move" }], taken: [{ type: "spawn", status: "done", van: NU - 30 * DAG, tot: NU - 30 * DAG + 600_000 }],
  });
  if (r.soort === "firewall") basis.daar.feiten = { regels: ["in|ja|tcp|443", "in|ja|tcp|25", "in|nee||", "uit|ja||"] };
  if (r.soort === "opslag") basis.hier!.feiten = { doel: "backup", adres: ["fsn1.your-objectstorage.com"], bezet: 12.4 };
  if (r.soort === "dns") basis.daar.feiten = { records: ["cloud A 142.132.10.20", "mail A 142.132.10.20"], naamservers: ["ns1.desec.io", "ns2.desec.org"] };
  return basis;
}
/** De keuzes om een server groter te maken, met prijzen: zelfde vorm als groter() in src/cluster/vergroten.ts. */
export const maten = (meer: object = {}) => ({ nu: { cpus: 4, ram: 8, schijf: 80, bedrag: 7.15 }, hand: false, domein: true, grens: { max: 40, rest: 18.5, heel: true }, ...meer,
  keuzes: [{ size: "cx43", naam: "CX43", cpus: 8, ram: 16, schijf: 160, bedrag: 12.6 }, { size: "cx53", naam: "CX53", cpus: 16, ram: 32, schijf: 320, bedrag: 23.1 }, { size: "cpx42", naam: "CPX42", cpus: 8, ram: 16, schijf: 320, bedrag: 24.5 }, { size: "ccx63", naam: "CCX63", cpus: 48, ram: 192, schijf: 960, bedrag: 1286.4 }] });
