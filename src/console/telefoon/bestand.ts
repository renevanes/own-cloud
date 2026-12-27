/** In plaats van ../transferFile.ts: de app haalt en verstuurt het bestand zelf, via de schijf. Zo past ook een grote video. Hier alleen de handtekeningen en de controle. */
import { InArchief, type ObjectStore, type S3Store } from "../../cluster/stores.js";
import { http, weg } from "./brug.js";

const goed = (n?: number) => n !== undefined && n >= 200 && n < 300;
function keur(store: ObjectStore, wat: string, r: Awaited<ReturnType<typeof http>>) {
  if (goed(r.status)) return;
  const tekst = atob(r.body ?? "");
  if (/InvalidObjectState/.test(tekst)) throw new InArchief(`${store.name}: ${wat} staat in het archief`);
  throw new Error(`${store.name}: ${wat} → ${r.status ?? r.fout ?? "geen verbinding"} ${tekst.slice(0, 200)}`);
}

export async function zetOver(source: ObjectStore, target: ObjectStore, { key, size }: { key: string; size: number }, kanAlDaar: boolean) {
  const hier: number[] = [];
  const haal = async (store: ObjectStore) => {
    const r = await http({ method: "GET", ...(store as S3Store).sign("GET", key, {}), body: null, ms: 300_000, naarBestand: true, verwacht: size });
    if (r.bestand) hier.push(r.bestand.id);
    if (r.status === 404) return null;
    keur(store, `GET ${key}`, r);
    return r.bestand!;
  };
  try {
    const bron = await haal(source);
    if (!bron) throw new Error(`Bronbestand ontbreekt: ${key}`);
    if (kanAlDaar && (await haal(target))?.sha256 === bron.sha256) return true;
    keur(target, `PUT ${key}`, await http({ method: "PUT", ...(target as S3Store).sign("PUT", key, {}, { "content-length": String(bron.size), "content-md5": bron.md5 }), ms: 300_000, vanBestand: bron.id }));
    const daar = await haal(target);
    if (!daar) throw new Error(`1 bestand ontbreekt in ${target.name} na het kopiëren (bijv. ${key})`);
    if (daar.sha256 !== bron.sha256) throw new Error(`Bestand beschadigd in ${target.name} na het kopiëren: ${key}`);
    return false;
  } finally { for (const id of hier) weg(id); }
}
