/**
 * Wat de cloud slim doet met bewaren, en wat de eigenaar daarvan uit of aan zet (scherm Opslag en kosten). Zonder de database te laden: ook
 * een getuige en een server die nog begint gebruiken dit.
 */
/** Kent elke server deze tabellen al (updates.ts, FEATURES)? */
export const FUNCTIE = "opslag-slim-v1";

export const OPTIES = {
  /** Vaak gebruikte bestanden blijven langer snel, grote gaan eerder weg. */
  slim: true,
  /** Wat van Google Drive, OneDrive, andere opslag of een back-up van Google komt, houdt de datum van daar en kan dus meteen goedkoop. */
  oud: true,
  /** Oude mail en tekst ingepakt op de schijf van de server. */
  inpakken: true,
  /** Dezelfde inhoud op twee plekken maar één keer op de schijf. */
  koppelen: true,
  /** Ook in de opslag buiten de server ingepakt. Uit: een oudere versie van Eigen Cloud kan dat niet lezen. */
  opslagInpakken: false,
};
export type Opties = typeof OPTIES;
export const OPTIE = "opslag_opties", LOG = "opslag_log";
export function opties(lees: (key: string) => string | undefined): Opties {
  try { return { ...OPTIES, ...JSON.parse(lees(OPTIE) || "{}") as Partial<Opties> }; } catch { return OPTIES; }
}
