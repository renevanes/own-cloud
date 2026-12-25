/**
 * Kleine metingen in de kluis, per maand in één item: een item per meting zou de kluis vol maken. In een maanditem staat
 * `dingen`, met per meting een sleutel (een datum). Zo voegt samenvoegen.js twee toestellen per meting samen. Maakten twee toestellen
 * elk hun eigen item voor dezelfde maand, dan lezen we ze allebei.
 */
export function maandbak(k, soort, naam) {
  const items = () => k.items().filter((i) => i.soort === soort && i.wat === "maand");
  const inhoud = ({ id, versie, delen, weg, ...over }) => over;
  return {
    alles: () => Object.assign({}, ...items().sort((a, b) => a.gewijzigd - b.gewijzigd).map((i) => i.dingen)),
    /** wijzig = { sleutel: waarde of null (weg) }; de maand is het begin van de sleutel, tenzij `maandVan` iets anders zegt. */
    async zet(wijzig, maandVan = (s) => s.slice(0, 7)) {
      const per = new Map(); for (const [s, w] of Object.entries(wijzig)) { const m = maandVan(s); if (!per.has(m)) per.set(m, {}); per.get(m)[s] = w; }
      for (const [maand, deel] of per) {
        const er = items().filter((i) => i.maand === maand), zet = Object.fromEntries(Object.entries(deel).filter(([, w]) => w !== null));
        for (const [n, i] of (er.length ? er : [null]).entries()) {
          const dingen = { ...i?.dingen }; for (const s of Object.keys(deel)) delete dingen[s];
          if (!n) Object.assign(dingen, zet); else if (Object.keys(dingen).length === Object.keys(i.dingen).length) continue;
          await k.schrijf(i, { ...(i ? inhoud(i) : { soort, wat: "maand", maand, naam: `${naam} ${maand}` }), dingen, gewijzigd: Date.now() });
        }
      }
    },
  };
}
/** Eén item met instellingen of vragen. */
export function vast(k, soort, naam, standaard) {
  const item = () => k.items().find((i) => i.soort === soort && i.wat === "instellingen");
  return { lees: () => ({ ...standaard, ...item()?.waarden }), zet: async (waarden) => { const i = item(); await k.schrijf(i ?? null, { soort, wat: "instellingen", naam, waarden: { ...standaard, ...i?.waarden, ...waarden }, gewijzigd: Date.now() }); } };
}
/** Een cel voor een rekenblad: geen formules, en puntkomma's en aanhalingstekens veilig. */
export const cel = (x) => { let s = x === undefined || x === null ? "" : typeof x === "number" ? String(x).replace(".", ",") : String(x); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[;"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export const csv = (rijen) => new Blob(["\ufeff", rijen.map((r) => r.map(cel).join(";")).join("\r\n"), "\r\n"], { type: "text/csv" });
export const dagVan = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const datum = (dag) => new Date(`${dag}T12:00`);
export const kortDag = (dag) => datum(dag).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" });
