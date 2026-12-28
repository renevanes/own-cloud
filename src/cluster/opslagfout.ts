/** Waarom een opslag nu niets aanneemt, in een vast woord. De tekst erbij staat in health.ts. */
export type OpslagFout = "sleutel" | "tegoed" | "stil" | "anders";
export function waaromNiet(tekst: string): OpslagFout {
  if (/→ 402|quota|insufficient|payment|credit|suspend|arrear/i.test(tekst)) return "tegoed";
  if (/→ 40[13]|AccessDenied|InvalidAccessKey|SignatureDoesNotMatch/i.test(tekst)) return "sleutel";
  if (/→ 5\d\d|timed?.?out|ECONN|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|socket|aborted/i.test(tekst)) return "stil";
  return "anders";
}
