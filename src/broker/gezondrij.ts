/** Wat we van een cloud weten: zijn laatste melding, en of er een bericht over loopt. */

export interface HealthRow {
  order_id: string; reported_at: number; version: string | null; healthy: number; problems: string; storage_used_bytes: number | null;
  users: number | null; nodes: string; unhealthy_since: number | null; flagged_at: number | null; flag_reason: string | null; announcement_id: string | null;
  recovery?: string;
}

const tijdstip = new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
/** Een tijdstip voor in een bericht, in Nederlandse tijd. */
export const when = (ms: number) => tijdstip.format(ms);
