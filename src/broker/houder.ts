/** Gegevens in de vorm die Openprovider wil. */

/** "+31 6 12345678", "0612345678", "+32 2 1234567" → Openprovider-telefoon. */
export function parsePhone(input: string): { country_code: string; area_code: string; subscriber_number: string } | null {
  let s = input.trim().replace(/[()\-.]/g, " ").replace(/\s+/g, " ");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  let cc: string;
  let rest: string;
  if (s.startsWith("+")) {
    const m = /^\+(\d{1,3}) (.+)$/.exec(s);
    if (m) { cc = m[1]; rest = m[2]; }
    else {
      const digits = s.slice(1).replace(/ /g, "");
      const one = ["1", "7"], two = ["20", "27", "30", "31", "32", "33", "34", "36", "39", "40", "41", "43", "44", "45", "46", "47", "48", "49", "90"];
      const len = one.includes(digits[0]) ? 1 : two.includes(digits.slice(0, 2)) ? 2 : 3;
      cc = digits.slice(0, len); rest = digits.slice(len);
    }
  } else if (s.startsWith("0")) { cc = "31"; rest = s.slice(1); }
  else return null;
  rest = rest.replace(/^0/, "");
  const parts = rest.split(" ").filter(Boolean);
  if (!parts.every((p) => /^\d+$/.test(p))) return null;
  let area: string, sub: string;
  if (parts.length >= 2) { area = parts[0]; sub = parts.slice(1).join(""); }
  else {
    const d = parts[0] ?? "";
    let len = 2;
    if (cc === "31") {
      const twoDigit = ["10", "13", "15", "20", "23", "24", "26", "30", "33", "35", "36", "38", "40", "43", "45", "46", "50", "53", "55", "58", "70", "71", "72", "73", "74", "75", "76", "77", "78", "79", "85", "88", "97"];
      len = d.startsWith("6") ? 1 : twoDigit.includes(d.slice(0, 2)) ? 2 : 3;
    }
    area = d.slice(0, len); sub = d.slice(len);
  }
  const total = (area + sub).length;
  if (!area || sub.length < 4 || total < 7 || total > 14) return null;
  return { country_code: `+${cc}`, area_code: area, subscriber_number: sub };
}

/** "257 3 13 <base64>" → Openprovider dnssec_keys. */
export function parseDnskey(s: string) {
  const [flags, protocol, alg, ...key] = s.trim().split(/\s+/);
  if (!key.length) return null;
  return { flags: Number(flags), protocol: Number(protocol), alg: Number(alg), pub_key: key.join("") };
}
