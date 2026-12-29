/**
 * Een eigen server erbij: een computer thuis, op kantoor of ergens gehuurd, als hoofdcloud, reserve of scheidsrechter.
 *
 * De eigenaar kiest een rol en krijgt één opdracht om op die machine te plakken. Daarin zit een code die één server toelaat en na twee uur
 * verloopt. Het script controleert de machine, zet de cloud in een container en wacht tot hij meedoet. Van de rest van de machine
 * blijft het af: geen andere SSH-instellingen, geen andere Docker-instellingen, en in de firewall alleen de poorten erbij.
 *
 * De routes staan in eigenroutes.ts. De code staat alleen als hash in de database. De configuratie, met de sleutel van de cloud, gaat versleuteld met de code over de lijn.
 */
import crypto from "node:crypto";
import net from "node:net";
import { request } from "../verkeer.js";
import { grens } from "../grens.js";
import { updatePrefix, updaterInstall } from "./cloudinit.js";
import { soortVan, zelfToegevoegd, type EigenRol, type Eis } from "./eigeneisen.js";
import { place } from "./places.js";
import { kopieOpdracht, naarKopie, type Kopie } from "./programma.js";
import type { ClusterService, NodeRow } from "./service.js";
import { HOOFD } from "./updates.js";

export const GELDIG_MS = 2 * 3600e3;
const SETTING = "eigen_server", LEVEND = "status IN ('provisioning','syncing','ready')";
export const fout = (statusCode: number, bericht: string) => Object.assign(new Error(bericht), { statusCode });

/** De server die er nu bij komt. Eén tegelijk. */
interface Lopend { nodeId: string; rol: EigenRol; naam: string; adres: string | null; verloopt: number; /** De opdracht is op de machine gestart. */ gestart?: number; /** Je cloud kon hem niet bereiken. */ dicht?: boolean }
export type Fase = "wacht" | "bezig" | "dicht" | "gegevens" | "klaar" | "verlopen";

export const lees = (svc: ClusterService): Lopend | null => { try { return JSON.parse(svc.getSetting(SETTING) || "null") as Lopend | null; } catch { return null; } };
export const zet = (svc: ClusterService, l: Lopend | null) => { const s = l ? JSON.stringify(l) : ""; if (s !== (svc.getSetting(SETTING) ?? "")) svc.setSettingRaw(SETTING, s); };
export const rij = (svc: ClusterService, id: string) => svc.nodes().find((n) => n.id === id) as (NodeRow & { join_token_hash?: string | null }) | undefined;
export const hash = (code: string) => crypto.createHash("sha256").update(code).digest("hex");

export function faseVan(l: Lopend, n: NodeRow | undefined, nu: number): Fase {
  if (n?.status === "ready") return "klaar";
  if (n?.status === "syncing") return "gegevens";
  if (!n || n.status !== "provisioning" || nu > l.verloopt) return "verlopen";
  return !l.gestart ? "wacht" : l.dicht ? "dicht" : "bezig";
}

/** "1.2.3.4" of "1.2.3.4:17946" (een andere poort, voor twee servers achter één internetadres). */
export function leesAdres(s: string): { ip: string; poort?: number } | null {
  const m = /^(\d+(?:\.\d+){3})(?::(\d{1,5}))?$/.exec(s.trim());
  if (!m || !net.isIPv4(m[1]) || (m[2] !== undefined && !(Number(m[2]) > 0 && Number(m[2]) < 65536))) return null;
  return { ip: m[1], ...(m[2] ? { poort: Number(m[2]) } : {}) };
}

export function vulAdres(svc: ClusterService, id: string, adres: string) {
  const a = leesAdres(adres)!, url = `http://${a.ip}:${a.poort ?? svc.cfg.clusterPort}`;
  const bezet = svc.nodes(LEVEND).find((n) => n.id !== id && (n.cluster_url === url || (n.kind === "data" && rij(svc, id)?.kind === "data" && n.ipv4 === a.ip)));
  if (bezet) throw fout(409, `Op dit adres staat al een server van je cloud: ${place(bezet)}. Achter één internetadres past één hoofdcloud of reserve.`);
  svc.db!.prepare("UPDATE nodes SET ipv4 = ?, cluster_url = ?, api_url = ?, updated = ? WHERE id = ?").run(a.ip, url, `https://${a.ip}`, Date.now(), id);
}

const weg = (svc: ClusterService, id: string, waarom: string) => svc.db!.prepare("UPDATE nodes SET status = 'failed', last_error = ?, join_token_hash = NULL, updated = ? WHERE id = ? AND status = 'provisioning'").run(waarom, Date.now(), id);

/** Een plek vrijmaken voor een nieuwe eigen server. Geeft de code terug; die is daarna nergens meer te lezen. */
export function begin(svc: ClusterService, o: { rol: EigenRol; naam: string; land: string; adres?: string }, nu = Date.now()): string {
  const oud = lees(svc);
  if (oud) {
    const f = faseVan(oud, rij(svc, oud.nodeId), nu);
    if (f === "gegevens") throw fout(409, "Er komt al een eigen server bij. Wacht tot die meedoet.");
    weg(svc, oud.nodeId, "vervangen door een nieuwe opdracht");
  }
  const naam = o.naam.trim().replace(/\s+/g, " "), adres = o.adres?.trim() || null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} '._-]{0,29}$/u.test(naam)) throw fout(400, "Geef de server een korte naam, met alleen letters en cijfers.");
  if (svc.nodes(LEVEND).some((n) => zelfToegevoegd(n) && n.region!.toLowerCase() === naam.toLowerCase())) throw fout(409, "Je hebt al een eigen server met deze naam.");
  if (!/^[A-Z]{2}$/.test(o.land)) throw fout(400, "Kies het land waar de server staat.");
  if (adres && !leesAdres(adres)) throw fout(400, "Dit is geen internetadres. Het bestaat uit vier getallen met punten, zoals 203.0.113.7.");
  const nodeId = `n-${crypto.randomBytes(3).toString("hex")}`, code = crypto.randomBytes(32).toString("hex");
  svc.db!.transaction(() => {
    svc.db!.prepare("INSERT INTO nodes (id, name, kind, provider, region, country, status, join_token_hash, monthly_cost, created, updated) VALUES (?, ?, ?, 'manual', ?, ?, 'provisioning', ?, 0, ?, ?)")
      .run(nodeId, nodeId, soortVan(o.rol), naam, o.land, hash(code), nu, nu);
    if (adres) vulAdres(svc, nodeId, adres);
    zet(svc, { nodeId, rol: o.rol, naam, adres, verloopt: nu + GELDIG_MS });
  })();
  return code;
}

export function stop(svc: ClusterService) {
  const l = lees(svc);
  if (!l) return;
  if (rij(svc, l.nodeId)?.status === "syncing") throw fout(409, "De server haalt je gegevens al op. Wacht tot hij meedoet en haal hem daarna weg bij Servers.");
  weg(svc, l.nodeId, "gestopt"); zet(svc, null);
}

/** Bij welke server hoort deze code? null = onbekend of verlopen. */
export function bijCode(svc: ClusterService, code: unknown, nu = Date.now()): { l: Lopend; n: NodeRow } | null {
  const l = lees(svc), n = l && rij(svc, l.nodeId);
  if (!l || !n?.join_token_hash || typeof code !== "string" || !/^[0-9a-f]{64}$/.test(code) || (n.status === "provisioning" && nu > l.verloopt)) return null;
  return crypto.timingSafeEqual(Buffer.from(hash(code)), Buffer.from(n.join_token_hash)) ? { l, n } : null;
}

const naPoging = new WeakMap<ClusterService, number>();
/** Leider, elke paar seconden: is de nieuwe server te bereiken, is de code verlopen, en moet hij de hoofdcloud worden? */
export async function eigenRonde(svc: ClusterService, nu = Date.now()) {
  const l = lees(svc);
  if (!l) return;
  const n = rij(svc, l.nodeId), fase = faseVan(l, n, nu);
  if (fase === "verlopen") { weg(svc, l.nodeId, "niet op tijd aangesloten"); return zet(svc, null); }
  if (fase === "klaar") {
    if (l.rol === "hoofd" && svc.getSetting(HOOFD) !== l.nodeId) {
      // Lopen er nog andere taken, dan weigert maakHoofd; de volgende ronde weer.
      try { svc.maakHoofd(l.nodeId); } catch { return; }
    }
    return zet(svc, null);
  }
  if ((fase === "bezig" || fase === "dicht") && n?.cluster_url && nu - (naPoging.get(svc) ?? 0) > 10_000) {
    naPoging.set(svc, nu);
    const open = await bereikbaar(n);
    const nog = lees(svc);
    if (!svc.raft.isLeader() || nog?.nodeId !== l.nodeId) return;
    // Het downloaden duurt even: de eerste minuten is "geen antwoord" gewoon.
    const dicht = !open && nu - (l.gestart ?? nu) > 4 * 60_000;
    if (dicht !== !!nog.dicht) zet(svc, { ...nog, dicht });
  }
}
async function bereikbaar(n: NodeRow) {
  try { const r = await request(`${n.cluster_url}/cluster/health`, { signal: grens(4000) }); const j = await r.body.json() as { id?: string }; return j.id === n.id; } catch { return false; }
}

// ───────── Het script ─────────

/** Tekst veilig tussen enkele aanhalingstekens in bash. */
export const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Een script dat alleen zegt wat er mis is. Zonder dit doet `curl | bash` bij een fout niets, zonder uitleg. */
export const nee = (tekst: string) => `echo ${q(tekst)}\nexit 1\n`;

/** Welke machines kunnen: 64-bits Intel, AMD en ARM. Een Raspberry Pi kan een 64-bits kern hebben met een 32-bits systeem eromheen; dat werkt niet. */
export const soortMachine = (t: (s: string) => string) => `case "$(uname -s) $(uname -m)" in "Linux x86_64"|"Linux aarch64") SYS=64;; *) SYS=;; esac
if command -v dpkg >/dev/null; then case "$(dpkg --print-architecture)" in amd64|arm64) ;; *) SYS=;; esac; fi
[ -n "$SYS" ] || mis ${q(t("Deze machine kan het niet: nodig is Linux op een 64-bits processor. Heb je een Raspberry Pi 3, 4 of 5, zet er dan de 64-bits versie van Raspberry Pi OS op."))}`;
/** Zegt het als de gegevens op een geheugenkaartje komen; tegenhouden doet het niet. */
export const kaartje = (t: (s: string) => string, map: string) => `case "$(findmnt -no SOURCE -T ${map} 2>/dev/null)" in /dev/mmcblk*) echo ${q(t("Let op: alles komt op een geheugenkaartje. Dat is traag en kan na een tijd stukgaan. Een SSD is beter."))};; esac`;

export interface ScriptOpts { nodeId: string; rol: EigenRol; code: string; basis: string; eis: Eis; clusterPort: number; compose: string; prefix: string | null; app: string; caddy: string; appUrl?: string; caddyUrl?: string; /** Waar een ARM-machine de images haalt als `appUrl` een kopie voor Intel en AMD is. */ register?: { app?: string; caddy?: string }; /** De kopie in je eigen opslag, voor als de registry niet antwoordt (programma.ts). */ kopie?: Kopie | null; t?: (s: string) => string }

export function installScript(o: ScriptOpts) {
  const t = o.t ?? ((s: string) => s), zeg = (s: string) => `echo ${q(t(s))}`, data = soortVan(o.rol) === "data", m = o.eis.minstens;
  // De kopie in je eigen opslag is er voor Intel en AMD. Een ARM-machine haalt dezelfde versie uit de registry en geeft hem dezelfde naam.
  const armHaal = (ref: string, uit = "") => (!updatePrefix(uit) ? "false" : `docker pull -q ${q(uit)}${uit === ref ? "" : ` && docker tag ${q(uit)} ${q(ref)}`}`);
  const haal = (url: string | undefined, ref: string, uit?: string) => (url ? `if [ "$(uname -m)" = aarch64 ]; then ${armHaal(ref, uit)}; else curl -fsSL --retry 5 ${q(url)} | gunzip | docker load; fi` : `docker pull -q ${q(ref)}`);
  // Antwoordt de registry niet, dan de kopie in je eigen opslag. Is dat meteen al zo, dan staat zijn naam ook al in docker-compose.yml.
  const gewoon = o.kopie && o.app === o.kopie.app ? "false" : [haal(o.appUrl, o.app, o.register?.app), ...(data ? [haal(o.caddyUrl, o.caddy, o.register?.caddy)] : [])].join(" && ");
  const uitKopie = o.kopie ? `{ ${kopieOpdracht(o.kopie)} >/dev/null && UIT_KOPIE=1; } || ` : "";
  return `#!/bin/bash
# Eigen Cloud op een eigen server. Laat SSH, Docker en de rest van deze machine zoals ze zijn.
set -uo pipefail
mis() { echo; echo "✗ $1"; exit 1; }
main() {
[ "$(id -u)" = 0 ] || mis ${q(t("Voer de opdracht uit als beheerder, met sudo ervoor."))}
${soortMachine(t)}
command -v systemctl >/dev/null && command -v apt-get >/dev/null || mis ${q(t("Dit systeem kennen we niet. Gebruik Ubuntu 22.04 of nieuwer, of Debian 12 of nieuwer."))}
[ ! -e /opt/eigen/data/cluster.json ] || mis ${q(t("Op deze machine staat al een server van Eigen Cloud. Gebruik een andere machine, of haal eerst de map /opt/eigen weg."))}
export DEBIAN_FRONTEND=noninteractive
${zeg("Deze machine nakijken…")}
MEM=$(awk '/^MemTotal/ {print int($2/1024)}' /proc/meminfo)
[ "$MEM" -ge ${Math.round(m.ram * 1024 * 0.85)} ] || mis ${q(t(`Te weinig geheugen: er is minstens ${m.ram} GB nodig.`))}
VRIJ=$(df -Pk /opt | awk 'NR==2 {print int($4/1000000)}')
[ "$VRIJ" -ge ${Math.floor(m.schijf * 0.85)} ] || mis ${q(t(`Te weinig vrije schijfruimte: er is minstens ${m.schijf} GB nodig.`))}
${data ? kaartje(t, "/opt") : ""}
command -v ss >/dev/null || apt-get install -y -q iproute2 >/dev/null 2>&1
for P in ${o.eis.poorten.join(" ")}; do
  if ss -Hltn "sport = :$P" | grep -q .; then echo "✗ $P"; mis ${q(t("Deze poort is al in gebruik door een ander programma op deze machine. Zet dat uit of gebruik een andere machine."))}; fi
done
${zeg("Docker klaarzetten…")}
apt-get update -q >/dev/null 2>&1; apt-get install -y -q ca-certificates curl python3 >/dev/null 2>&1
command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh >/dev/null 2>&1
docker compose version >/dev/null 2>&1 || mis ${q(t("Docker installeren lukte niet. Installeer Docker met de uitleg op docs.docker.com en geef de opdracht daarna opnieuw."))}
timedatectl set-ntp true >/dev/null 2>&1 || true
if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then for P in ${o.eis.poorten.join(" ")}; do ufw allow "$P/tcp" >/dev/null; done; fi
${zeg("Eigen Cloud downloaden. Dit duurt een paar minuten…")}
UIT_KOPIE=
{ ${gewoon}; } >/dev/null || ${uitKopie}mis ${q(t("Downloaden lukte niet. Geef de opdracht over een paar minuten opnieuw."))}
umask 077
mkdir -p /opt/eigen/data /opt/eigen/caddy /opt/eigen/tmp && chmod 1777 /opt/eigen/tmp
curl -fsS -4 --retry 5 -H 'x-code: ${o.code}' ${q(`${o.basis}/api/aansluiten/instelling`)} -o /opt/eigen/data/aansluiten.enc || mis ${q(t("Je cloud gaf geen toestemming. Maak in de app een nieuwe opdracht."))}
cat > /opt/eigen/bootstrap.env <<'EOF'
NODE_ID=${o.nodeId}
BOOTSTRAP_URL=file:///data/aansluiten.enc
JOIN_TOKEN=${o.code}
EOF
${data ? `printf ':80 {\\n\\trespond "eigen-cloud start op" 503\\n}\\n' > /opt/eigen/data/Caddyfile` : ""}
cat > /opt/eigen/docker-compose.yml <<'EOF'
${o.compose}
EOF
${o.kopie ? `[ -z "$UIT_KOPIE" ] || ${naarKopie(o.kopie)}` : ""}
cat > /opt/eigen/weg.sh <<'EOF'
#!/bin/bash
# Haalt Eigen Cloud van deze machine, met alles wat erop staat. Haal de server eerst weg in de app.
[ "\${1:-}" = ja ] || { echo ${q(t("Dit wist je cloud van deze machine. Haal de server eerst weg in de app en geef dan: sudo /opt/eigen/weg.sh ja"))}; exit 1; }
cd /opt/eigen && docker compose down; cd /
systemctl disable --now eigen-update.path 2>/dev/null
rm -rf /etc/systemd/system/eigen-update.path /etc/systemd/system/eigen-update.service /opt/eigen
EOF
chmod 700 /opt/eigen/weg.sh
(cd /opt/eigen && docker compose up -d) >/dev/null 2>&1 || mis ${q(t("Starten lukte niet. Kijk wat er misgaat met: sudo docker compose -f /opt/eigen/docker-compose.yml logs"))}
${o.prefix ? updaterInstall(o.prefix, o.clusterPort) : ""}
${zeg("Gestart. Wachten tot hij meedoet met je cloud…")}
VORIG=""
for _ in $(seq 1 720); do
  S=$(curl -fsS -4 --max-time 10 -H 'x-code: ${o.code}' ${q(`${o.basis}/api/aansluiten/stand`)} 2>/dev/null)
  FASE=\${S%%|*}; TEKST=\${S#*|}
  if [ -n "$S" ] && [ "$TEKST" != "$VORIG" ]; then echo "$TEKST"; VORIG=$TEKST; fi
  if [ "$FASE" = klaar ]; then rm -f /opt/eigen/data/aansluiten.enc; exit 0; fi
  [ "$FASE" = verlopen ] && exit 1
  sleep 10
done
${zeg("Dit duurt lang, maar gaat vanzelf door. In de app zie je hoe ver het is.")}
}
main </dev/null
`;
}

export const STAND: Record<Fase, (poort: number, adres: string) => string> = {
  wacht: () => "Wachten tot je de opdracht geeft",
  bezig: () => "De server wordt klaargezet",
  dicht: (poort, adres) => `Je cloud kan deze server niet bereiken op ${adres}. Zet in je router poort ${poort} open naar deze machine. Het gaat daarna vanzelf verder.`,
  gegevens: () => "De server is aangesloten en haalt je gegevens op",
  klaar: () => "Klaar. Deze server doet mee met je cloud.",
  verlopen: () => "Deze opdracht is verlopen. Maak in de app een nieuwe.",
};
