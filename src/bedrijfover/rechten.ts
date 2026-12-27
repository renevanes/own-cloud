/**
 * Wat een beheerder van Microsoft 365 goedkeurt als hij zijn bedrijf overzet: alleen lezen. Ook de Dienst gebruikt deze lijst (src/broker/microsoft.ts).
 *   https://learn.microsoft.com/en-us/graph/auth-v2-service
 */
export const RECHTEN = ["User.Read.All", "GroupMember.Read.All", "Mail.Read", "Calendars.Read", "Contacts.Read", "Tasks.Read.All", "Sites.Read.All"] as const;
export type Recht = (typeof RECHTEN)[number];
/** Wie zo'n toestemming mag geven, met het vaste nummer van die rol bij Microsoft: globale beheerder en beheerder van bevoorrechte rollen. */
export const BEHEERDERS = ["62e90394-69f5-4237-9190-012177145e10", "e8611ab8-c189-46e9-94e1-60213ab1f814"];
/** Het nummer van een organisatie bij Microsoft. */
export const TENANT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Hieronder vallen alle privéaccounts; dat is geen bedrijf. */
export const PRIVE = "9188040d-6c67-4c5b-b112-36a304b66dad";
