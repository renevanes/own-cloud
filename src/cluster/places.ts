import { getAdapter } from "./adapters.js";

/** Menselijke namen voor aanbieders en regio's (voor meldingen en het logboek). */
const PROVIDERS: Record<string, string> = { hetzner: "Hetzner", scaleway: "Scaleway", upcloud: "UpCloud", aws: "AWS", azure: "Azure", google: "Google", local: "Lokaal", manual: "Eigen server" };
const CITIES: Record<string, string> = {
  fsn1: "Falkenstein", nbg1: "Neurenberg", hel1: "Helsinki",
  "nl-ams-1": "Amsterdam", "nl-ams-2": "Amsterdam", "nl-ams-3": "Amsterdam", "fr-par-1": "Parijs", "fr-par-2": "Parijs", "fr-par-3": "Parijs", "pl-waw-1": "Warschau",
  "nl-ams1": "Amsterdam", "de-fra1": "Frankfurt", "fi-hel1": "Helsinki", "fi-hel2": "Helsinki", "se-sto1": "Stockholm",
  "eu-central-1": "Frankfurt", "eu-west-1": "Dublin", "eu-west-3": "Parijs", "eu-north-1": "Stockholm",
  westeurope: "Noord-Holland", belgiumcentral: "Brussel", germanywestcentral: "Frankfurt", francecentral: "Parijs", northeurope: "Dublin", swedencentral: "Gävle",
  denmarkeast: "Kopenhagen", polandcentral: "Warschau", austriaeast: "Wenen", italynorth: "Milaan", spaincentral: "Madrid",
  "europe-west4-a": "Eemshaven", "europe-west4-b": "Eemshaven", "europe-west4-c": "Eemshaven", "europe-west1-b": "Saint-Ghislain", "europe-west3-a": "Frankfurt",
  "europe-west9-a": "Parijs", "europe-north1-a": "Hamina", "europe-central2-a": "Warschau", "europe-west8-a": "Milaan", "europe-southwest1-a": "Madrid",
  ams: "Amsterdam", fra: "Frankfurt", hel: "Helsinki",
};
type Plek = { id?: string; provider: string; region?: string | null; kind?: string };
/** De naam die de eigenaar zelf aan een server gaf (onderdelen/namen.ts vult dit in; hier komt geen database aan te pas). */
export const eigenNaam: { van: (id: string) => string | undefined } = { van: () => undefined };
/** Zo heet een server overal in de app: de eigen naam, en anders waar hij staat. */
export const place = (n: Plek) => (n.id && eigenNaam.van(n.id)) || waar(n);
/** Aanbieder en stad, ook als de server een eigen naam heeft. */
export function waar(n: Plek) {
  const a = PROVIDERS[n.provider] && CITIES[n.region ?? ""] ? undefined : getAdapter(n.provider);
  const city = n.region ? CITIES[n.region] ?? a?.servers?.regions.find((r) => r.id === n.region)?.city ?? n.region : "";
  return `${PROVIDERS[n.provider] ?? a?.name ?? n.provider}${city ? " " + city : ""}`;
}
export function role(kind: string) {
  return kind === "witness" ? "witness" : "dataserver";
}
