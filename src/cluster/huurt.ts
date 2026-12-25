/** Huurt iemand deze cloud bij een aanbieder? `melding` is de instelling dienst_report. Met alleen hulp is het je eigen cloud. */
export function huurt(melding: string | null | undefined): boolean {
  if (!melding) return false;
  try { return JSON.parse(melding)?.alleenHulp !== true; } catch { return true; }
}
