// taal: niet vertalen (namen van maildiensten)
/**
 * Lijkt een mailadres op een ander adres, zodat je je waarschijnlijk vertikte? Zoals jan@gmial.com, of jan@bakkerij-devrie.nl terwijl je altijd
 * met jan@bakkerij-devries.nl mailt. Zo komt mail bij een vreemde terecht, en dat is een van de gewoonste datalekken.
 */
const DIENSTEN = ["gmail.com", "googlemail.com", "hotmail.com", "hotmail.nl", "outlook.com", "live.nl", "live.com", "icloud.com", "yahoo.com", "proton.me", "protonmail.com", "ziggo.nl", "kpnmail.nl", "planet.nl", "xs4all.nl", "hetnet.nl", "casema.nl", "upcmail.nl", "home.nl", "chello.nl", "solcon.nl", "telfort.nl", "tele2.nl", "quicknet.nl", "online.nl", "zonnet.nl", "freedom.nl"];
/** Bestaan echt, al lijken ze op een andere. */
const BESTAAT = new Set([...DIENSTEN, "mail.com", "email.com", "gmx.com", "ymail.com", "me.com", "mac.com", "aol.com", "live.be", "home.be", "outlook.be", "hotmail.be", "yahoo.nl", "outlook.nl", "gmail.nl", "one.com"]);
/** Adressen die van iedereen kunnen zijn: dat twee mensen er een hebben, zegt niet dat ze bij elkaar horen. */
export const openbaar = (domein: string) => BESTAAT.has(domein) || /^(?:hotmail|outlook|live|yahoo|gmx|msn)\.[a-z.]{2,6}$/.test(domein);
const EIND_FOUT = /\.(?:con|cm|om|co|cmo|ocm|vom|xom|comm|coom|ne|n|nll|nk|bl|ml)$/;

/** Hoeveel tikken twee woorden schelen; twee letters omgewisseld telt als één. Meer dan `max` is niet meer interessant. */
export function verschil(a: string, b: string, max = 2): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let voor: number[] = [], vorig = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const nu = [i];
    for (let j = 1; j <= b.length; j++) {
      nu[j] = Math.min(vorig[j] + 1, nu[j - 1] + 1, vorig[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) nu[j] = Math.min(nu[j], voor[j - 2] + 1);
    }
    voor = vorig; vorig = nu;
  }
  return vorig[b.length];
}
const kaal = (s: string) => s.replace(/\d+/g, "");

/** Een tikfout in een bekende maildienst: gmial.com, hotmail.con. */
function dienst(domein: string): string | null {
  if (openbaar(domein)) return null;
  const [naam] = domein.split(".");
  return DIENSTEN.find((d) => (d.split(".")[0] === naam ? EIND_FOUT.test(domein) && verschil(domein, d) <= 2 : naam.length >= 5 && domein.slice(naam.length) === d.slice(d.indexOf(".")) && verschil(naam, d.split(".")[0], 1) === 1)) ?? null;
}

/** Het adres dat je waarschijnlijk bedoelde, of null. `bekend`: met wie je al mailde, in kleine letters. */
export function bedoelde(adres: string, bekend: Iterable<string>): string | null {
  const [naam, domein] = adres.toLowerCase().split("@"); if (!naam || !domein) return null;
  let bijna: string | null = null;
  for (const b of bekend) {
    const [n, d] = b.split("@"); if (!d || b === adres) continue;
    // Dezelfde naam bij een adres dat één of twee letters scheelt, of één letter anders in de naam. Alleen een ander cijfer (jan1, jan2) is meestal een ander mens.
    if (n === naam && d.length >= 6 && !openbaar(domein) && kaal(d) !== kaal(domein) && verschil(domein, d) <= (d.length >= 10 ? 2 : 1)) return b;
    if (d === domein && n.length >= 5 && kaal(n) !== kaal(naam) && verschil(naam, n, 1) === 1) bijna ??= b;
  }
  const beter = dienst(domein); return beter ? `${naam}@${beter}` : bijna;
}
