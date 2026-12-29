/**
 * Welke aanbieders in hun uitleg zeggen dat een bestand alleen vervangen wordt als er nog staat wat je las (S3: If-Match en If-None-Match bij PutObject).
 * Een proef (proef.ts) kan alleen laten zien dat het nu goed gaat; dat het zo hoort te zijn moet de aanbieder zelf zeggen. Alleen met allebei beslist een
 * opslag mee. Een aanbieder erbij: lees zijn uitleg, zet hier de bron en de dag neer, en let op uitzonderingen voor opslag met versiebeheer of een slot.
 */
export interface Belofte { bron: string; gelezen: string }
export const BELOOFD: Record<string, Belofte> = {
  aws: { bron: "https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html", gelezen: "2026-12-29" },
  exoscale: { bron: "https://community.exoscale.com/product/storage/object-storage/how-to/conditionalrequests/", gelezen: "2026-12-29" },
  // "evaluates the condition atomically"; geldt los van een slot, en bij versiebeheer voor de versie die nu geldt. Het merk zonder aanhalingstekens.
  ovh: { bron: "https://docs.ovhcloud.com/en/guides/storage-and-backup/object-storage/s3-conditional-writes", gelezen: "2026-12-29" },
  scaleway: { bron: "https://www.scaleway.com/en/docs/object-storage/api-cli/using-conditional-writes/", gelezen: "2026-12-29" },
  // Alleen bij PutObject; precies wat we gebruiken.
  upcloud: { bron: "https://upcloud.com/docs/products/managed-object-storage/s3-standard-compatibility/", gelezen: "2026-12-29" },
};
// Hetzner noemt bij opslag met versiebeheer juist een beperking (docs.hetzner.com, "Conditional PUT/DELETE operations on versioned Buckets"), en onze back-ups hebben dat.
// Voor DigitalOcean, Backblaze, Wasabi, IONOS en STACKIT leverde zoeken op 29-12-2026 niets op. De andere aanbieders zijn nog niet nagekeken.
