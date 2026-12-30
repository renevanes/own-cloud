/**
 * Hoe ver terug mail wordt opgehaald, in één korte tekst: "30d", "6m", "2j", "alles" of een begindag "2020-03-15". De webapp
 * (periodekeuze.js) en de server (src/mail/periode.ts) rekenen hiermee, zodat het scherm dezelfde dag noemt als er gebruikt wordt.
 */
const DAG = 864e5, VROEGST = 0; // 1 januari 1970: ouder is mail niet
/** Meer dan dit is altijd te ver terug; zo blijft het rekenen met jaartallen veilig. */
const HOOGSTENS = { d: 36_500, m: 1200, j: 100 };
/** De kant-en-klare keuzes, van kort naar lang. */
export const PERIODEN = ["30d", "3m", "6m", "1j", "2j", "5j", "10j", "alles"];

/** Zoveel maanden terug, op dezelfde dag van de maand of anders de laatste. */
function maandenTerug(vandaag, n) {
  const [j, m, d] = vandaag.split("-").map(Number), laatste = new Date(Date.UTC(j, m - n, 0)).getUTCDate();
  return Date.UTC(j, m - 1 - n, Math.min(d, laatste));
}

/**
 * Leest een keuze. `since` is het begin van de eerste dag (null = alles) en `days` hoeveel dagen dat terug is (0 = alles): dat is
 * wat een server van voor deze keuze begrijpt. Klopt de keuze niet, dan zegt `fout` waarom: getal, datum, toekomst of ver.
 */
export function lees(tekst, vandaag) {
  if (tekst === "alles") return { periode: "alles", since: null, days: 0 };
  const nu = Date.parse(vandaag), klaar = (periode, since) => (since < VROEGST ? { fout: "ver" }
    // Nooit 0, want dat betekent alles; en een jaar heet overal 365 dagen, ook na een schrikkeldag.
    : { periode, since, days: periode === "1j" ? 365 : Math.max(1, Math.round((nu - since) / DAG)) });
  if (/^\d{4}-\d{2}-\d{2}$/.test(tekst)) {
    const since = Date.parse(tekst);
    if (Number.isNaN(since) || new Date(since).toISOString().slice(0, 10) !== tekst) return { fout: "datum" };
    return since > nu ? { fout: "toekomst" } : klaar(tekst, since);
  }
  const [, getal, soort] = /^(\d{1,9})([dmj])$/.exec(tekst) ?? [], n = Number(getal);
  if (!n) return { fout: "getal" };
  if (n > HOOGSTENS[soort]) return { fout: "ver" };
  if (soort === "d") return klaar(`${n}d`, nu - n * DAG);
  const maanden = soort === "j" ? n * 12 : n;
  return klaar(maanden % 12 ? `${maanden}m` : `${maanden / 12}j`, maandenTerug(vandaag, maanden));
}

/** De keuze die hoort bij alleen een aantal dagen, van voor je zelf kon kiezen. */
export const vanDagen = (days) => (days === 0 ? "alles" : days === 365 ? "1j" : `${days}d`);
