import type { OpslagPlek, ServerRuimte, ServerStand } from "./schijfstand.js";

/**
 * Koppelpunt tussen de app (HTTP, SMTP) en het cluster. Zonder cluster gedraagt alles zich als één losse server.
 */
export const runtime = {
  enabled: false,
  /** De naam van deze server in het cluster. */
  server: "",
  isLeader: (): boolean => true,
  /** Nam deze server de leiding over omdat de vorige stil viel (dus niet gepland)? */
  overgenomen: (): boolean => false,
  /** Ging je cloud op een andere plek verder, en is dit een oude server (opvolging.ts)? */
  opgevolgd: (): boolean => false,
  /** Waar API-verzoeken heen moeten als deze node geen leider is (null = zelf afhandelen). */
  leaderApiUrl: (): string | null => null,
  apiServername: undefined as string | undefined,
  /** Wacht tot de laatste wijziging ook op een tweede data-node staat. */
  waitDurable: async (): Promise<boolean> => true,
  /** Boven nul: er staan te veel nieuwe bestanden nog maar op één server. Een import houdt dan even in (druk.ts). */
  achterstand: (): number => 0,
  /** Inkomende mail tijdelijk opslaan op een niet-leider (secundaire MX). */
  spool: async (_raw: Buffer): Promise<boolean> => { throw new Error("Geen cluster"); },
  /** Cluster slaapt: inkomende mail tijdelijk weigeren (afzenders proberen het later opnieuw). */
  sleeping: (): boolean => false,
  /**
   * Extra gebruikers pas toestaan als álle dataservers deze versie draaien (tijdens een rollende update kan een oudere
   * server de tabel users en de kolom user_id nog niet kennen). Geeft de reden terug, of null als het kan.
   */
  usersBlocked: (): string | null => null,
  featuresBlocked: (): string | null => null,
  /** Draait er nog een dataserver zonder deze mogelijkheid (bijv. "passkeys-v1")? Dan nog niet naar die tabel schrijven. */
  featureMissing: (_name: string): boolean => false,
  /** De schijf van elke server met je gegevens (schijfstand.ts). null = één losse server. */
  ruimtes: async (): Promise<ServerRuimte[] | null> => null,
  schijven: async (_vers: boolean): Promise<{ servers: ServerStand[]; opslag: OpslagPlek[] } | null> => null,
  /** Mogen geheimen in de nieuwe vorm worden opgeslagen, die een oudere versie niet kan lezen (src/sloten.ts)? */
  nieuwSlot: (): boolean => true,
};
