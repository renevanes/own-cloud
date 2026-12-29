/**
 * Een back-up op een eigen machine of NAS. De machine draait alleen de opslagserver uit src/opslag: hij beslist niet mee, kan je gegevens niet
 * openen en heeft de sleutel van je cloud niet. Voor de rest van de cloud is het gewoon een extra back-up (purpose "backup").
 *
 * Verschil met de kopie thuis (zekerheid/thuiskopie.ts): die haalt de NAS zelf op en heeft geen open poort nodig. Deze telt mee als back-up: je
 * cloud schrijft er steeds heen, test het terugzetten en kan er vanzelf uit herstellen. Daarvoor moet hij van buiten te bereiken zijn.
 *
 * Aansluiten gaat zoals bij een eigen server (eigenserver.ts): één opdracht met een code, die twee uur geldt.
 */
import crypto from "node:crypto";
import { OPSLAG_POORT, type Eis } from "./eigeneisen.js";
import { fout, GELDIG_MS, hash, kaartje, leesAdres, q, soortMachine } from "./eigenserver.js";
import type { ClusterService } from "./service.js";
import { makeStore, type StoreConfig } from "./stores.js";

const SETTING = "eigen_opslag", BUCKET = "eigen-cloud";
export const MAP = "/opt/eigen-opslag";
interface Lopend { naam: string; land: string; map: string; /** Zo lang bewaart de machine oude back-ups. */ dagen?: number; adres: string | null; hash: string; accessKey: string; secretKey: string; verloopt: number; gestart?: number; dicht?: boolean; /** Waarom schrijven niet lukt. */ mis?: string; gekoppeld?: boolean }
export type OpslagFase = "wacht" | "bezig" | "dicht" | "mis" | "vullen";

export const leesOpslag = (svc: ClusterService): Lopend | null => { try { return JSON.parse(svc.getSetting(SETTING) || "null") as Lopend | null; } catch { return null; } };
export const zetOpslag = (svc: ClusterService, l: Lopend | null) => { const s = l ? JSON.stringify(l) : ""; if (s !== (svc.getSetting(SETTING) ?? "")) svc.setSettingRaw(SETTING, s); };
export const eigenOpslag = (svc: ClusterService) => svc.cfg.stores.filter((s) => s.eigen);

/** De beheerconsole kent de eigen machines niet, en ook niet wat je in de app koppelde. Stuurt die zijn lijst met opslag, dan blijven ze staan. */
export function metEigen(nu: StoreConfig[], nieuw: unknown): unknown {
  if (!Array.isArray(nieuw)) return nieuw;
  return [...nieuw, ...nu.filter((s) => (s.eigen || s.uitApp) && !nieuw.some((x: StoreConfig) => x?.name === s.name))];
}
/** Hetzelfde voor een sleutel die je in de app invulde (clouds.ts). */
export function uitDeApp(nu: Record<string, Record<string, string>>, nieuw: unknown): unknown {
  if (!nieuw || typeof nieuw !== "object") return nieuw;
  return { ...Object.fromEntries(Object.entries(nu).filter(([, v]) => v.uitApp)), ...nieuw };
}

export function opslagFase(l: Lopend, nu: number): OpslagFase | null {
  if (l.gekoppeld) return "vullen";
  if (nu > l.verloopt) return null;
  return !l.gestart ? "wacht" : l.mis ? "mis" : l.dicht ? "dicht" : "bezig";
}
export const OPSLAG_STAND: Record<OpslagFase, (l: Lopend) => string> = {
  wacht: () => "Wachten tot je de opdracht geeft",
  bezig: () => "De machine wordt klaargezet",
  dicht: (l) => { const a = leesAdres(l.adres ?? ""); return `Je cloud kan deze machine niet bereiken op ${a?.ip ?? ""}. Zet in je router poort ${a?.poort ?? OPSLAG_POORT} open naar deze machine. Het gaat daarna vanzelf verder.`; },
  mis: () => "Je cloud bereikt de machine, maar kan er niets bewaren. Kijk of de schijf niet vol is en of de klok goed staat.",
  vullen: () => "Aangesloten. Je back-up wordt er nu naartoe gekopieerd. Dat kan bij veel foto's dagen duren.",
};

const slug = (naam: string) => naam.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || crypto.randomBytes(3).toString("hex");
export function configVan(l: Lopend): StoreConfig {
  const a = leesAdres(l.adres!)!;
  return { name: `eigen-${slug(l.naam)}`, eigen: l.naam, type: "s3", purpose: "backup", country: l.land, endpoint: `http://${a.ip}:${a.poort ?? OPSLAG_POORT}`, region: "eigen", bucket: BUCKET, accessKey: l.accessKey, secretKey: l.secretKey };
}

/** Alleen een map die nergens anders voor dient; het script weigert er een waar al iets in staat. */
const mapGoed = (m: string) => /^(\/[A-Za-z0-9._-]+){2,8}$/.test(m) && !m.split("/").some((d) => d === "." || d === "..") && !/^\/(etc|bin|sbin|lib\w*|usr|boot|dev|proc|sys|run|root|tmp)(\/|$)/.test(m);

export function beginOpslag(svc: ClusterService, o: { naam: string; land: string; map?: string; dagen?: number; adres?: string }, nu = Date.now()): string {
  if (leesOpslag(svc)?.gekoppeld) throw fout(409, "Er wordt al een eigen back-up gevuld. Wacht tot die klaar is.");
  const naam = o.naam.trim().replace(/\s+/g, " "), adres = o.adres?.trim() || null, map = (o.map?.trim() || MAP).replace(/\/$/, "");
  if (!/^[\p{L}\p{N}][\p{L}\p{N} '._-]{0,29}$/u.test(naam)) throw fout(400, "Geef de machine een korte naam, met alleen letters en cijfers.");
  if (svc.cfg.stores.some((s) => s.name === `eigen-${slug(naam)}`)) throw fout(409, "Je hebt al een eigen back-up met deze naam.");
  if (!/^[A-Z]{2}$/.test(o.land)) throw fout(400, "Kies het land waar de machine staat.");
  if (adres && !leesAdres(adres)) throw fout(400, "Dit is geen internetadres. Het bestaat uit vier getallen met punten, zoals 203.0.113.7.");
  if (!mapGoed(map)) throw fout(400, "Deze map kan niet. Geef het hele pad van een nieuwe, lege map, zoals /volume1/eigen-cloud.");
  const code = crypto.randomBytes(32).toString("hex");
  zetOpslag(svc, { naam, land: o.land, map, dagen: o.dagen, adres, hash: hash(code), accessKey: `EC${crypto.randomBytes(9).toString("hex").toUpperCase()}`, secretKey: crypto.randomBytes(32).toString("hex"), verloopt: nu + GELDIG_MS });
  return code;
}

export function stopOpslag(svc: ClusterService) {
  if (leesOpslag(svc)?.gekoppeld) throw fout(409, "De back-up op deze machine wordt al gebruikt. Haal hem weg in de lijst.");
  zetOpslag(svc, null);
}

export function opslagBijCode(svc: ClusterService, code: unknown, nu = Date.now()): Lopend | null {
  const l = leesOpslag(svc);
  if (!l || typeof code !== "string" || !/^[0-9a-f]{64}$/.test(code) || (!l.gekoppeld && nu > l.verloopt)) return null;
  return crypto.timingSafeEqual(Buffer.from(hash(code)), Buffer.from(l.hash)) ? l : null;
}

/** Koos de eigenaar in het profiel voor één back-up? (Zie voorkeur in profiel.ts; die laden kan hier niet, want service.ts gebruikt dit bestand.) */
const eenBackup = (svc: ClusterService) => { try { return (JSON.parse(svc.getSetting("plaats_voorkeur") || "null") as { kopie?: number } | null)?.kopie === 0; } catch { return false; } };

/** Een back-up niet meer gebruiken. Er blijft er altijd één over; koos je niet zelf voor één, dan minstens twee, tenzij je er nooit meer had. */
export async function haalWeg(svc: ClusterService, naam: string) {
  const s = svc.cfg.stores.find((x) => x.name === naam);
  if (!s) throw fout(404, "Deze back-up is er niet meer.");
  if (svc.cfg.stores.length < 2) throw fout(409, "Dit is je enige back-up. Koppel eerst een andere.");
  const over = eenBackup(svc) || svc.cfg.stores.length === 2 ? 1 : 2;
  const los = await svc.unlinkStore(naam, over);
  if (los.test) throw fout(409, "Je cloud test eerst of alles terug te halen is uit een back-up die blijft. Kijk bij Back-uptests hoe ver hij is, en probeer het daarna opnieuw.");
  if (!los.ok) throw fout(409, "Dit kan nog niet: niet alles staat al in je andere back-ups. Probeer het later opnieuw.");
  const l = leesOpslag(svc);
  if (l?.gekoppeld && l.adres && configVan(l).name === naam) zetOpslag(svc, null);
}

export interface Ruimte { vrij: number; totaal: number; versie: string; dagen?: number }
const ruimtes = new WeakMap<ClusterService, Map<string, { at: number; r: Ruimte | null }>>();
const binnen = <T>(p: Promise<T>, ms: number): Promise<T> => new Promise((ja, nee) => { const t = setTimeout(() => nee(new Error("geen antwoord")), ms); void p.then(ja, nee).finally(() => clearTimeout(t)); });
async function vraagStand(c: StoreConfig): Promise<Ruimte> {
  const b = await binnen(makeStore(c).getBuffer(".stand"), 6000);
  if (!b) throw new Error("geen antwoord");
  return JSON.parse(b.toString()) as Ruimte;
}
/** Hoeveel er vrij is op elke eigen machine, en of hij antwoordt. Hooguit een minuut oud. */
export async function standVan(svc: ClusterService, c: StoreConfig, nu = Date.now()): Promise<Ruimte | null> {
  const m = ruimtes.get(svc) ?? new Map<string, { at: number; r: Ruimte | null }>(); ruimtes.set(svc, m);
  const b = m.get(c.name);
  if (b && nu - b.at < 60_000) return b.r;
  const r = await vraagStand(c).catch(() => null); m.set(c.name, { at: nu, r });
  return r;
}

const naPoging = new WeakMap<ClusterService, number>(), bezig = new WeakSet<ClusterService>();
/** Leider, elke paar seconden: is de machine er, dan proberen of bewaren lukt, en dan koppelen. */
export async function opslagRonde(svc: ClusterService, nu = Date.now()): Promise<void> {
  const l = leesOpslag(svc);
  if (l && !opslagFase(l, nu)) return zetOpslag(svc, null);
  if (bezig.has(svc)) return;
  bezig.add(svc);
  try {
    if (l?.gekoppeld) {
      const c = configVan(l), s = svc.cfg.stores.find((x) => x.name === c.name);
      if (!s) return zetOpslag(svc, null);
      const r: { complete: boolean } = await svc.linkBackup(s);
      if (r.complete) { svc.event("store", `De back-up op je eigen machine ${l.naam} is bij`); zetOpslag(svc, null); }
      return;
    }
    if (!l) return await kopieSleutelblad(svc, nu);
    if (!l.gestart || !l.adres || nu - (naPoging.get(svc) ?? 0) < 10_000) return;
    naPoging.set(svc, nu);
    const c = configVan(l), er = await vraagStand(c).then(() => true, () => false);
    const mis = er ? (await (await import("./admin.js")).prepareStore(c)).find((s) => !s.ok) : undefined;
    const nog = leesOpslag(svc);
    if (!svc.raft.isLeader() || nog?.hash !== l.hash) return;
    if (er && !mis) {
      await svc.linkBackup(c);
      return zetOpslag(svc, { ...nog, dicht: false, mis: undefined, gekoppeld: true });
    }
    // Het downloaden duurt even: de eerste minuten is "geen antwoord" gewoon.
    zetOpslag(svc, { ...nog, dicht: !er && nu - l.gestart > 4 * 60_000, mis: mis ? mis.detail ?? mis.label : undefined });
  } finally { bezig.delete(svc); }
}

/**
 * De instellingen waarmee de console je cloud opnieuw opbouwt, en de kluis die alleen met je herstelblad opengaat (console/herstelsleutel.ts), gaan ook naar
 * de eigen machine en naar wat je in de app koppelde. Je cloud kan ze niet zelf maken, wel doorgeven.
 */
const BLADEN = ["admin-config.enc", "kluis.enc"], blad = new WeakMap<ClusterService, number>();
async function kopieSleutelblad(svc: ClusterService, nu: number) {
  const eigen = svc.stores.filter((s) => s.config.eigen || s.config.uitApp), ander = svc.stores.filter((s) => !eigen.includes(s));
  if (!eigen.length || !ander.length || nu - (blad.get(svc) ?? 0) < 6 * 3600e3) return;
  blad.set(svc, nu);
  for (const naam of BLADEN) {
    let b: Buffer | null = null;
    for (const a of ander) if ((b = await a.getBuffer(naam).catch(() => null))) break;
    if (!b) continue;
    const goed = b;
    for (const e of eigen) {
      // Antwoordt de machine niet, dan is het de volgende keer goed.
      const daar = await e.getBuffer(naam).catch((): Buffer => goed);
      if (!daar?.equals(goed)) await e.put(naam, goed).catch(() => {});
    }
  }
}

// ───────── Het script ─────────

export interface OpslagScript { code: string; basis: string; eis: Eis; poort: number; map: string; dagen: number; accessKey: string; secretKey: string; app: string; /** Waar een nieuwere versie vandaan komt. */ nieuwste: string; t?: (s: string) => string }

/** Werkt op een gewone Linux-machine en op een NAS met Docker: er is alleen bash, curl en Docker voor nodig. */
export function opslagScript(o: OpslagScript) {
  const t = o.t ?? ((s: string) => s), zeg = (s: string) => `echo ${q(t(s))}`, m = o.eis.minstens;
  const instelling = JSON.stringify({ bucket: BUCKET, accessKey: o.accessKey, secretKey: o.secretKey, dagen: o.dagen });
  return `#!/bin/bash
# Back-up van je Eigen Cloud op een eigen machine of NAS. Verandert verder niets aan deze machine.
set -uo pipefail
PATH="$PATH:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
mis() { echo; echo "✗ $1"; exit 1; }
main() {
[ "$(id -u)" = 0 ] || mis ${q(t("Voer de opdracht uit als beheerder, met sudo ervoor."))}
${soortMachine(t)}
MAP=${q(o.map)}
[ ! -d "$MAP" ] || [ -e "$MAP/.instelling.json" ] || [ -z "$(ls -A "$MAP")" ] || mis ${q(t("In deze map staat al iets. Kies in de app een nieuwe, lege map."))}
[ ! -e "$MAP/db" ] || mis ${q(t("In deze map staat al een back-up. Kies in de app een nieuwe, lege map."))}
${zeg("Deze machine nakijken…")}
MEM=$(awk '/^MemTotal/ {print int($2/1024)}' /proc/meminfo)
[ "$MEM" -ge ${Math.round(m.ram * 1024 * 0.85)} ] || mis ${q(t(`Te weinig geheugen: er is minstens ${m.ram} GB nodig.`))}
umask 077
mkdir -p "$MAP" || mis ${q(t("Deze map kan niet gemaakt worden. Kies in de app een andere."))}
VRIJ=$(df -Pk "$MAP" | awk 'NR==2 {print int($4/1000000)}')
[ "$VRIJ" -ge ${Math.floor(m.schijf * 0.85)} ] || mis ${q(t(`Te weinig vrije schijfruimte: er is minstens ${m.schijf} GB nodig.`))}
${kaartje(t, '"$MAP"')}
if ! command -v docker >/dev/null; then
  command -v apt-get >/dev/null || mis ${q(t("Op deze machine staat nog geen Docker. Op een NAS installeer je dat uit de winkel van de NAS; het heet daar vaak Container Manager of Container Station. Geef de opdracht daarna opnieuw."))}
  ${zeg("Docker klaarzetten…")}
  curl -fsSL https://get.docker.com | sh >/dev/null 2>&1
fi
docker info >/dev/null 2>&1 || mis ${q(t("Docker werkt niet op deze machine. Start Docker en geef de opdracht daarna opnieuw."))}
docker rm -f eigen-opslag >/dev/null 2>&1
if command -v ss >/dev/null && ss -Hltn "sport = :${o.poort}" | grep -q .; then echo "✗ ${o.poort}"; mis ${q(t("Deze poort is al in gebruik door een ander programma op deze machine. Zet dat uit of gebruik een andere machine."))}; fi
${zeg("Eigen Cloud downloaden. Dit duurt een paar minuten…")}
docker pull -q ${q(o.app)} >/dev/null || mis ${q(t("Downloaden lukte niet. Geef de opdracht over een paar minuten opnieuw."))}
printf '%s' ${q(instelling)} > "$MAP/.instelling.json"
cat > "$MAP/.beheer.sh" <<'EOF'
#!/bin/bash
# Back-up van je Eigen Cloud: "bijwerken" haalt de nieuwste versie op, "bewaren 90" houdt oude back-ups 90 dagen, "stop" zet hem uit. Je back-up blijft altijd staan.
PATH="$PATH:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
MAP=${q(o.map)}
start() { docker rm -f eigen-opslag >/dev/null 2>&1; docker run -d --name eigen-opslag --restart unless-stopped --cap-drop ALL --security-opt no-new-privileges:true --read-only --log-opt max-size=5m --log-opt max-file=2 -p ${o.poort}:7947 -v "$MAP:/opslag" "$1" node dist/opslag/main.js >/dev/null; }
case "\${1:-}" in
  start) start "$2";;
  bijwerken) docker pull -q ${q(o.nieuwste)} && start ${q(o.nieuwste)};;
  bewaren)
    case "\${2:-}" in ''|*[!0-9]*|?????*) N=0;; *) N=$((10#$2));; esac
    [ "$N" -ge 30 ] || { echo ${q(t("Geef een aantal dagen van 30 of meer."))}; exit 1; }
    sed -i 's/"dagen":[0-9]*/"dagen":'"$N/" "$MAP/.instelling.json" && docker restart eigen-opslag >/dev/null;;
  stop) docker rm -f eigen-opslag;;
  *) echo "sudo bash $MAP/.beheer.sh bijwerken | bewaren 90 | stop";;
esac
EOF
bash "$MAP/.beheer.sh" start ${q(o.app)} || mis ${q(t("Starten lukte niet. Kijk wat er misgaat met: sudo docker logs eigen-opslag"))}
if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then ufw allow ${o.poort}/tcp >/dev/null; fi
${zeg("Gestart. Wachten tot je cloud hem ziet…")}
VORIG=""
for _ in $(seq 1 720); do
  S=$(curl -fsS -4 --max-time 10 -H 'x-code: ${o.code}' ${q(`${o.basis}/api/aansluiten/opslag/stand`)} 2>/dev/null)
  FASE=\${S%%|*}; TEKST=\${S#*|}
  if [ -n "$S" ] && [ "$TEKST" != "$VORIG" ]; then echo "$TEKST"; VORIG=$TEKST; fi
  [ "$FASE" = vullen ] && exit 0
  [ "$FASE" = verlopen ] && exit 1
  sleep 10
done
}
main </dev/null
`;
}
