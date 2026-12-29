/** Hoelang iets duurt, in gewone woorden: "45 minuten", "1 uur en 15 minuten". `kort` voor een grote kop: "45 min", "1 uur 15". */
export function duur(ms, kort = false) {
  const m = Math.max(1, Math.round(ms / 6e4)), u = Math.floor(m / 60), rest = m % 60, twee = String(rest).padStart(2, "0");
  if (kort) return !u ? `${m} min` : rest ? `${u} uur ${twee}` : u === 1 ? "1 uur" : `${u} uur`;
  if (!u) return m === 1 ? "1 minuut" : `${m} minuten`;
  if (u === 1) return !rest ? "1 uur" : rest === 1 ? "1 uur en 1 minuut" : `1 uur en ${rest} minuten`;
  return !rest ? `${u} uur` : rest === 1 ? `${u} uur en 1 minuut` : `${u} uur en ${rest} minuten`;
}
