/** Een prijslijst zoals src/cluster/prijzen.ts hem geeft; de proefserver heeft zelf geen aanbieders. */
const nu = Date.now(), plek = (id: string, naam: string, vanaf: number | null) => ({ id, plek: naam, aantal: 12, vanaf, nagekeken: nu - 36e5 });
export const prijzenStand = () => ({
  enabled: true, uren: 24, keuzes: [6, 24, 168], nagekeken: nu - 36e5 as number | null, mis: [] as string[],
  wijzigingen: [{ at: nu - 5 * 864e5, aanbieder: "scaleway", regio: "nl-ams-1", soort: "servers", wat: "DEV1-S", oud: 6.42, nieuw: 7.11, naam: "Scaleway", plek: "Amsterdam" }, { at: nu - 9 * 864e5, aanbieder: "scaleway", regio: "nl-ams", soort: "opslag", wat: "zuinig", oud: 0.7, nieuw: 0.8, naam: "Scaleway", plek: "Amsterdam" }],
  aanbieders: [
    { id: "scaleway", naam: "Scaleway", btw: false, nagekeken: nu - 36e5, fout: null, plekken: [plek("nl-ams-1", "Amsterdam", 6.8), plek("fr-par-1", "Parijs", 6.8), plek("pl-waw-1", "Warschau", 7.2)],
      servers: [{ plek: "Amsterdam", size: "DEV1-S", bedrag: 11.62 }], opslag: [{ plek: "Amsterdam", stap: null, gewoon: 1.61, zuinig: 0.8, archief: 0.25 }, { plek: "Parijs", stap: null, gewoon: 1.61, zuinig: 0.8, archief: 0.25 }] },
    { id: "upcloud", naam: "UpCloud", btw: false, nagekeken: nu - 36e5, fout: null, plekken: [plek("de-fra1", "Frankfurt", 7)], servers: [{ plek: "Frankfurt", size: "DEV-1xCPU-2GB", bedrag: 13 }], opslag: [{ plek: "Frankfurt", stap: { gb: 250, price: 5 }, gewoon: 2, zuinig: null, archief: null }] },
    { id: "hetzner", naam: "Hetzner", btw: true, nagekeken: nu - 36e5, fout: null, plekken: [plek("hel1", "Helsinki", 5.11)], servers: [{ plek: "Helsinki", size: "cx23", bedrag: 5.11 }], opslag: [] },
    { id: "exoscale", naam: "Exoscale", btw: false, nagekeken: nu - 36e5, fout: null, plekken: [plek("ch-gva-2", "Genève", null)], servers: [], opslag: [] },
  ],
});
export const formaten = Array.from({ length: 12 }, (_, i) => ({ size: `DEV1-${i}`, cpus: 1 + i, ram: 2 * (1 + i), schijf: i % 2 ? 40 : null, bedrag: i === 11 ? null : 30 - i * 2 }));
