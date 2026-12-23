/**
 * Wachtwoorden die lang genoeg zijn en toch als eerste geprobeerd worden. Alles gebeurt op je eigen server: het wachtwoord
 * gaat nergens heen om het na te kijken. Geldt alleen bij het kiezen van een nieuw wachtwoord; bestaande blijven werken.
 */
const WOORDEN = ["password", "passwort", "wachtwoord", "welkom", "welcome", "geheim", "qwerty", "qwertyuiop", "asdfghjkl", "azerty", "zxcvbnm", "admin", "administrator", "letmein", "iloveyou", "ikhouvanjou", "eigencloud", "feyenoord", "ajax", "voetbal", "football", "monkey", "dragon", "sunshine", "princess", "changeme", "default", "login", "test", "mijn", "nieuw", "amsterdam", "nederland", "zomer", "winter", "lente", "herfst", "summer", "spring"];
const RIJEN = ["01234567890123456789", "98765432109876543210", "abcdefghijklmnopqrstuvwxyz", "qwertyuiopasdfghjklzxcvbnm", "1qaz2wsx3edc4rfv5tgb6yhn7ujm", "q1w2e3r4t5y6u7i8o9p0", "1q2w3e4r5t6y7u8i9o0p"];
const LETTERS: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };

export function teMakkelijk(wachtwoord: string): boolean {
  const klein = wachtwoord.normalize("NFKC").toLowerCase();
  if (new Set(klein).size < 5) return true;
  if (RIJEN.some((r) => r.includes(klein))) return true;
  // Eén of twee bekende woorden met wat cijfers en leestekens eromheen: "Welkom2026!!", "P@ssw0rd1234".
  for (const tekst of [klein, klein.replace(/[^a-z0-9]+$/, "").replace(/\d+$/, "").replace(/[013457@$!]/g, (c) => LETTERS[c])]) {
    let rest = tekst;
    for (const w of [...WOORDEN].sort((a, b) => b.length - a.length)) rest = rest.replaceAll(w, "");
    if (rest !== tekst && !/[a-z]/.test(rest)) return true;
  }
  return false;
}
