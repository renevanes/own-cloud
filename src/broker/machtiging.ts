/** De machtiging waarmee Mollie afschrijft: welke geldt, en hoe die voor de klant heet. */

/** "NL** **** **** 1234", "Visa •••• 4242" of de naam van de betaalmethode. */
export function mandateLabel(m: any): string {
  const d = m?.details ?? {};
  if (m?.method === "directdebit" && d.consumerAccount) {
    const iban = String(d.consumerAccount).replace(/\s/g, "");
    return `${iban.slice(0, 2)}** **** **** ${iban.slice(-4)}`;
  }
  if (m?.method === "creditcard" && (d.cardNumber || d.cardLabel)) {
    const last4 = String(d.cardNumber ?? "").replace(/\D/g, "").slice(-4);
    return [d.cardLabel ?? "Creditcard", last4 ? `•••• ${last4}` : ""].filter(Boolean).join(" ");
  }
  if (m?.method === "paypal") return d.consumerAccount ? `PayPal (${d.consumerAccount})` : "PayPal";
  return { directdebit: "SEPA-incasso", creditcard: "Creditcard" }[m?.method as string] ?? String(m?.method ?? "Onbekend");
}

/** De nieuwste geldige (of nog te bevestigen) machtiging; bij voorkeur die van het abonnement. */
export function pickMandate(mandates: any[], preferId?: string | null) {
  const usable = mandates.filter((m) => m.status === "valid" || m.status === "pending");
  const pref = preferId ? usable.find((m) => m.id === preferId) : undefined;
  if (pref) return pref;
  return [...usable].sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")) || (a.status === "valid" ? -1 : 1))[0] ?? null;
}
