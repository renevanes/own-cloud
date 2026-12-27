/** Hoe de stand van een klant heet. */

export const STATUS_LABELS: Record<string, string> = {
  awaiting_payment: "Wacht op betaling", paid: "Betaald", provisioning: "Wordt klaargezet", ready: "Klaar",
  failed: "Mislukt", payment_problem: "Betalingsprobleem", cancelled: "Opgezegd", suspended: "Opgeschort",
};
