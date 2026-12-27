/** Een fout die we in gewone taal aan de bezoeker laten zien. */

/** Fout met een status en een Nederlandse melding voor de klant. */
export class UserError extends Error { constructor(readonly status: number, message: string) { super(message); } }
