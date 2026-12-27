/** Een wachtwoord dat je toestel zelf bedenkt, en of een eigen wachtwoord sterk genoeg is. Voor de Kluis en voor het meenemen van al je gegevens. */
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
// Zonder tekens die op elkaar lijken (0/O, 1/l/I).
const LETTERS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** Vier blokjes van vijf willekeurige tekens: met geen computer te raden. */
export function maakWachtwoord() {
  let s = "";
  while (s.length < 20) for (const x of random(32)) if (x < 256 - (256 % LETTERS.length) && s.length < 20) s += LETTERS[x % LETTERS.length];
  return s.match(/.{5}/g).join("-");
}
/** null als het sterk genoeg is, anders wat er mis is. De back-up kan in verkeerde handen komen, dus kort mag hier niet. */
export function teZwak(wachtwoord) {
  const w = wachtwoord.trim();
  if (w.length < 14) return "Kies minstens 14 tekens. Een korte zin mag ook.";
  if (new Set(w.toLowerCase()).size < 7 || /^\d+$/.test(w)) return "Dit is te makkelijk te raden. Gebruik meer verschillende tekens.";
  return null;
}
