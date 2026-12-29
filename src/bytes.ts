/**
 * Bytes in een gedeelde tabel (een plaatje, iets ingepakts, iets op slot). Een wijziging reist als JSON naar de andere servers en de back-ups
 * (src/cluster/changelog.ts), en daar passen geen bytes in. Daarom staan ze er als tekst. Een server die alleen draaide kan nog kale bytes hebben
 * van vóór versie 1.320; lezen kan allebei.
 */
export const alsTekst = (b: Buffer): string => b.toString("base64");
export const alsBytes = (v: string | Buffer): Buffer => (typeof v === "string" ? Buffer.from(v, "base64") : v);
