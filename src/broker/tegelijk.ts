/** Hooguit zoveel tegelijk; de rest wacht in volgorde op zijn beurt. */
export function maxTegelijk(n: number) {
  let bezig = 0;
  const rij: (() => void)[] = [];
  return async <T>(doe: () => Promise<T>): Promise<T> => {
    if (bezig < n) bezig++; else await new Promise<void>((r) => rij.push(r));
    // Wie klaar is, geeft zijn plek meteen door aan de volgende.
    try { return await doe(); } finally { const volgende = rij.shift(); if (volgende) volgende(); else bezig--; }
  };
}

/**
 * Vast werk dat los van elkaar loopt: duurt één onderdeel lang (een aanbieder die niet antwoordt), dan gaat de rest gewoon door. Van elk
 * onderdeel loopt er één tegelijk; wie er nog een vraagt, krijgt de ronde die al bezig is.
 */
export function losseRonden(onderdelen: Record<string, () => Promise<unknown>>) {
  const bezig = new Map<string, Promise<void>>();
  const start = (naam: string) => {
    let nu = bezig.get(naam);
    if (!nu) {
      nu = onderdelen[naam]().then(() => {}, (e) => console.error(`[dienst] ${naam}: ${(e as Error).message}`)).finally(() => bezig.delete(naam));
      bezig.set(naam, nu);
    }
    return nu;
  };
  return () => Promise.all(Object.keys(onderdelen).map(start)).then(() => {});
}
