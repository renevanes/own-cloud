/** Een cloud met opslag buiten de server, voor browserproeven: wat Archiveren, Archief en "Waar het bewaard wordt" dan te horen krijgen. */
import type { BrowserContext } from "@playwright/test";
const KAN = { archief: true, diep: true, werk: true, waarom: null }, tel = (n: number) => ({ aantal: n, bytes: n * 21e9, server: n * 21e9, klein: 3, archief: { scheelt: 0.05 }, diep: { scheelt: 0.24, terug: 0.36 } });
export async function nepArchief(context: BrowserContext, naam: string) {
  const nu = Date.now();
  await context.route(/\/api\/bestanden\/archief\/vooraf$/, (r) => r.fulfill({ json: { kan: KAN, al: 0, gedeeld: 1234, zonder: tel(1234), met: tel(2345) } }));
  await context.route(/\/api\/bestanden\/archief$/, (r) => (r.request().method() === "GET" ? r.fulfill({ json: { kan: KAN, terugKost: 0.009, terug: [{ gevraagd: nu, aantal: 1, klaar: 0, naam: `${naam}.pdf`, id: 1, map: null, uiterlijk: nu + 864e5 }, { gevraagd: nu - 9e6, aantal: 1234, klaar: 123, naam, id: null, map: null, uiterlijk: nu + 7e7 }],
    items: Array.from({ length: 13 }, (_, i) => ({ id: 1000 + i, naam: `${naam} ${2010 + i}`, isMap: i % 2 === 0, map: null, wijze: i % 3 ? "archief" : "diep", sinds: nu - i * 864e5, door: "zelf", aantal: 1234, bytes: 123e9 })) } }) : r.fallback()));
  await context.route(/\/api\/bestanden\/\d+\/opslag$/, (r) => (r.request().method() === "GET" ? r.fulfill({ json: { mijn: true, keuze: "vanzelf", van: { naam, keuze: "diep" }, archief: "diep", buiten: true, kan: KAN, server: false, opent: "wachten", grootte: 21e9, terugKost: 0.19, komt: null, ook: true, gebruik: { laatst: nu - 9e10, dagen: 12 }, klein: false, dagen: 0,
    opslagen: [{ naam: "scaleway-nl-ams-onveranderbaar-tweede", laag: "archief", bereikbaar: true, kosten: 0.05 }, { naam: "scaleway-fr-par-onveranderbaar", laag: null, bereikbaar: false, kosten: null }] } }) : r.fallback()));
}
