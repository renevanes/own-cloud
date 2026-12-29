/**
 * Waar je iets weghaalt bij een aanbieder. Alleen een losse schijf, een kopie en een los adres; van de rest (servers, opslag, firewall, netwerk en
 * DNS) staat hier met opzet niets. null = dat kan bij deze aanbieder niet vanuit je cloud. Of iets weg mag, beslist ../opruimen.ts.
 *
 * Nagekeken 29-12-2026: developers.upcloud.com/1.3 (9 en 10), openapi-v2.exoscale.com, scaleway.com/en/developers/api/block, docs.digitalocean.com,
 * docs.vultr.com en techdocs.akamai.com/linode-api. De rest volgt dezelfde vorm als het lezen in de bestanden hiernaast.
 */
import type { Soort } from "../soorten.js";

export interface Stuk { soort: Soort; nummer: string; type: string | null }
type Plek = (x: Stuk) => string | null;
const q = encodeURIComponent;
const [deel, rest] = [(n: string) => n.split("/")[0], (n: string) => q(n.slice(n.indexOf("/") + 1))];
/** Eén pad per soort, met het nummer erachter. */
const paden = (p: Partial<Record<Soort, string>>): Plek => (x) => (p[x.soort] ? `${p[x.soort]}/${q(x.nummer)}` : null);
/** "zone|/pad" of "dienst|regio|/pad": de adapter haalt het voorste er weer af. */
const perPlek = (f: (x: Stuk) => string | null | undefined): Plek => (x) => { const p = f(x); return p ? `${deel(x.nummer)}|${p}/${rest(x.nummer)}` : null; };

export const WEG = {
  hetzner: (x) => (x.soort === "adres" ? `/${x.type === "Floating IP" ? "floating_ips" : "primary_ips"}/${q(x.nummer)}` : paden({ schijf: "/volumes", kopie: "/images" })(x)),
  // Kopieën van een schijf blijven staan; die staan zelf ook in de lijst.
  upcloud: (x) => (x.soort === "schijf" ? `/storage/${q(x.nummer)}?backups=keep` : paden({ kopie: "/storage", adres: "/ip_address" })(x)),
  scaleway: (x) => { const zone = deel(x.nummer), p = { schijf: `/block/v1/zones/${zone}/volumes`, kopie: `/block/v1/zones/${zone}/snapshots`, adres: `/instance/v1/zones/${zone}/ips` }[x.soort as "schijf"]; return p ? `${p}/${rest(x.nummer)}` : null; },
  exoscale: perPlek((x) => (x.soort === "kopie" ? (x.type === "Instance" ? "/snapshot" : x.type === "Block Storage" ? "/block-storage-snapshot" : null) : { schijf: "/block-storage", adres: "/elastic-ip" }[x.soort as "schijf"])),
  openstack: (x) => { const p = { schijf: ["volume", "/volumes"], kopie: ["volume", "/snapshots"], adres: ["network", "/floatingips"] }[x.soort as "schijf"]; return p ? `${p[0]}|${deel(x.nummer)}|${p[1]}/${rest(x.nummer)}` : null; },
  ovh: (x) => (x.soort === "kopie" ? `/${x.type === "Instance" ? "snapshot" : "volume/snapshot"}/${q(x.nummer)}` : paden({ schijf: "/volume" })(x)),
  cloudscale: (x) => (x.soort === "adres" ? `/floating-ips/${q(x.nummer.replace(/\/\d+$/, ""))}` : paden({ schijf: "/volumes", kopie: "/volume-snapshots" })(x)),
  digitalocean: paden({ schijf: "/volumes", kopie: "/snapshots", adres: "/reserved_ips" }),
  vultr: paden({ schijf: "/blocks", kopie: "/snapshots", adres: "/reserved-ips" }),
  // Een los adres bestaat bij Akamai niet: het hoort altijd bij een server.
  akamai: paden({ schijf: "/volumes", kopie: "/images" }),
  ionos: (x) => (x.soort === "schijf" ? `/datacenters/${q(deel(x.nummer))}/volumes/${rest(x.nummer)}` : paden({ kopie: "/snapshots", adres: "/ipblocks" })(x)),
  // Geen pad maar een opdracht met één gegeven.
  aws: (x) => { const p = { schijf: "DeleteVolume|VolumeId", kopie: "DeleteSnapshot|SnapshotId", adres: "ReleaseAddress|AllocationId" }[x.soort as "schijf"], id = x.nummer.slice(x.nummer.indexOf("/") + 1); return p && (x.soort !== "adres" || id.startsWith("eipalloc-")) ? `${deel(x.nummer)}|${p}|${id}` : null; },
  azure: (x) => { const p = { schijf: ["Microsoft.Compute/disks", "2024-03-02"], kopie: ["Microsoft.Compute/snapshots", "2024-03-02"], adres: ["Microsoft.Network/publicIPAddresses", "2024-05-01"] }[x.soort as "schijf"]; return p ? `/resourceGroups/${q(deel(x.nummer))}/providers/${p[0]}/${rest(x.nummer)}?api-version=${p[1]}` : null; },
  google: (x) => {
    if (x.soort === "kopie") return `/global/snapshots/${q(x.nummer)}`;
    const wat = { schijf: "disks", adres: "addresses" }[x.soort as "schijf"]; if (!wat) return null;
    if (!x.nummer.includes("/")) return `/global/${wat}/${q(x.nummer)}`;
    // "europe-west4-a" is een zone, "europe-west4" een regio.
    return `/${/-[a-z]$/.test(deel(x.nummer)) ? "zones" : "regions"}/${q(deel(x.nummer))}/${wat}/${rest(x.nummer)}`;
  },
} satisfies Record<string, Plek>;
