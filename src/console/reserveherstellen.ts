import crypto from "node:crypto";
import net, { isIP } from "node:net";
import { updaterScript } from "../cluster/cloudinit.js";
import { sleep } from "../cluster/adapters/http.js";
import type { ObjectStore } from "../cluster/stores.js";
import { grens } from "../grens.js";

export interface HerstelOpdracht { app: string; caddy: string | null; versie: string; verslagen: string[]; root?: string; /** Waar bezoekers heen kunnen zolang de cloud hier nog niet antwoordt. */ door?: { ip: string; host: string } }

/** Wat er van buiten aan de server te zien is: per poort open, dicht (server leeft, programma niet) of stil. */
export async function poorten(ip: string, lijst: number[]) {
  const een = (port: number) => new Promise<string>((res) => {
    const s = net.connect({ host: ip, port, timeout: 5000 });
    s.on("connect", () => { s.destroy(); res("open"); }).on("timeout", () => { s.destroy(); res("stil"); }).on("error", (e) => res((e as NodeJS.ErrnoException).code === "ECONNREFUSED" ? "dicht" : "stil"));
  });
  return (await Promise.all(lijst.map(async (p) => `${p} ${await een(p)}`))).join(", ");
}

/** Komt een verslag langs deze weg echt aan? Zo niet, dan zegt een ontbrekend verslag niets over de server. */
export async function verslagWeg(stores: ObjectStore[]) {
  const store = stores.find((s) => s.presignPut), k = "herstel/proef.txt", url = store?.presignPut?.(k, 600);
  if (!store || !url) return "geen opslag";
  const inhoud = Buffer.from(`proef ${Date.now()}`);
  const r = await fetch(url, { signal: grens(), method: "PUT", body: inhoud, headers: { "content-md5": crypto.createHash("md5").update(inhoud).digest("base64") } });
  const terug = await store.getBuffer(k).catch((e: Error) => Buffer.from(e.message));
  return `schrijven ${r.status}${r.ok ? "" : ` ${(await r.text()).slice(0, 200)}`}, teruglezen ${terug?.equals(inhoud) ? "klopt" : "klopt niet"}`;
}

const VAST = /^[a-z0-9./:_-]+@sha256:[0-9a-f]{64}$/;

/**
 * Draait op de server zelf, als je cloud daar niet opkomt: stuurt een verslag, zet de nieuwste versie erop en start opnieuw. Er gaat niets van
 * jou weg. Alleen halve mappen van een onderbroken terughaalactie (restore-…, delen-…) worden opgeruimd; dat zijn kopieën uit de opslag. Oude
 * databases in orphans/ blijven staan.
 */
export function herstelScript(o: HerstelOpdracht) {
  if (![o.app, ...(o.caddy ? [o.caddy] : [])].every((x) => VAST.test(x)) || !/^[\w.-]+$/.test(o.versie) || o.verslagen.some((u) => /['\s]/.test(u)) || (o.door && !(isIP(o.door.ip) === 4 && /^[a-z0-9.-]+$/.test(o.door.host)))) throw new Error("Ongeldige herstelopdracht");
  return `#!/bin/bash
# Eigen Cloud — een server herstellen waarvan de cloud niet opkomt. Wist geen gegevens.
# Kladbestanden in het geheugen (/run): is de schijf vol, dan komt het verslag er toch.
set -uo pipefail
[ -w /run ] && export TMPDIR=/run
ROOT="\${EIGEN_ROOT:-${o.root ?? "/opt/eigen"}}"; COMPOSE="$ROOT/docker-compose.yml"; DATA="$ROOT/data"
APP='${o.app}'; CADDY='${o.caddy ?? ""}'; VERSION='${o.versie}'
STAPPEN=$(mktemp); stap() { echo "$(date -u +%T) $*" >> "$STAPPEN"; }
verslag() {
  local f; f=$(mktemp)
  {
    echo "== stappen"; cat "$STAPPEN"
    echo "== schijf en geheugen"; df -h / "$ROOT" 2>&1; free -m 2>&1; uptime
    echo "== data"; (cd "$DATA" && ls -la && du -sh ./* ./orphans/* 2>/dev/null | sort -h | tail -25) 2>&1
    echo "== containers"; docker ps -a 2>&1; docker inspect -f '{{.Name}} herstart {{.RestartCount}} oom {{.State.OOMKilled}} code {{.State.ExitCode}} sinds {{.State.StartedAt}}' $(docker ps -aq) 2>&1
    echo "== kernel"; dmesg 2>/dev/null | grep -iE "out of memory|oom-kill|killed process|I/O error|no space" | tail -15
    echo "== logboek"; (cd "$ROOT" && docker compose logs --no-color --tail 70 app 2>&1 | cut -c1-300)
  } > "$f" 2>&1
  curl -fsS --max-time 60 -X PUT -H "Content-MD5: $(openssl dgst -md5 -binary "$f" | base64)" -T "$f" "$1" >/dev/null 2>&1
  rm -f "$f"
}
verslag '${o.verslagen[0]}'
ALLOWED=$(head -n1 "$ROOT/update-allowed" 2>/dev/null)
mag() { [[ -n "$ALLOWED" && "$1" == "$ALLOWED"* ]]; }
if ! mag "$APP" || { [ -n "$CADDY" ] && ! mag "$CADDY"; }; then stap "image niet toegestaan"; verslag '${o.verslagen[1]}'; exit 0; fi
# Eerst ruimte maken: met een volle schijf start Docker niet.
docker info >/dev/null 2>&1 && (cd "$ROOT" && docker compose stop -t 20 app) >/dev/null 2>&1; stap "app gestopt"
find "$DATA" -mindepth 1 -maxdepth 1 -type d \\( -name 'restore-??????' -o -name 'delen-??????' \\) -exec rm -rf {} + ; stap "halve terughaalmappen opgeruimd"
apt-get clean >/dev/null 2>&1; journalctl --vacuum-size=50M >/dev/null 2>&1; stap "vrij: $(df --output=avail -h "$ROOT" | tail -n1)"
docker info >/dev/null 2>&1 || systemctl restart docker >/dev/null 2>&1
for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 3; done
docker info >/dev/null 2>&1 && stap "docker draait" || stap "docker start niet: $(journalctl -u docker -n 5 --no-pager 2>&1 | cut -c1-300)"
${o.door ? doorsturen(o.door) : ""}
docker image prune -af >/dev/null 2>&1
# Een server houdt het updatescript waarmee hij gemaakt is; van binnenuit kan de cloud dat niet vernieuwen. Een oud script laat elke oude versie staan.
if [ -f "$ROOT/eigen-update.sh" ]; then
  cat > "$ROOT/eigen-update.sh.nieuw" <<'UPDATER'
${updaterScript()}
UPDATER
  chmod 700 "$ROOT/eigen-update.sh.nieuw" && bash -n "$ROOT/eigen-update.sh.nieuw" && mv -f "$ROOT/eigen-update.sh.nieuw" "$ROOT/eigen-update.sh" && stap "updatescript vernieuwd" || stap "updatescript vernieuwen mislukt"
fi
# Wisselgeheugen: een piek maakt de server dan traag in plaats van dat hij stopt.
VRIJ=$(df --output=avail -k "$ROOT" | tail -n1)
if [ "\${EIGEN_ZONDER_SWAP:-0}" != 1 ] && [ -z "$(swapon --show --noheadings 2>/dev/null)" ] && [ "$VRIJ" -gt 10000000 ]; then
  { [ -f /swapfile ] || { fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile; }; } >/dev/null 2>&1 && swapon /swapfile 2>/dev/null && stap "2 GB wisselgeheugen aan"
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
if docker pull -q "$APP" >/dev/null 2>&1 && { [ -z "$CADDY" ] || docker pull -q "$CADDY" >/dev/null 2>&1; }; then
  cp "$COMPOSE" "$COMPOSE.prev"
  sed -i -E "s|^(    image: ).*(  # eigen-app)$|\\1$APP\\2|" "$COMPOSE"
  [ -n "$CADDY" ] && sed -i -E "s|^(    image: ).*(  # eigen-caddy)$|\\1$CADDY\\2|" "$COMPOSE"
  stap "versie $VERSION staat klaar"
else stap "downloaden van versie $VERSION mislukt; de vorige start weer"; fi
UIT=$(cd "$ROOT" && docker compose up -d 2>&1) && stap "gestart" || stap "starten mislukt: $(tail -n 5 <<< "$UIT" | cut -c1-300)"
ok=0
for _ in $(seq 1 \${EIGEN_KEREN:-240}); do curl -fsS --max-time 3 http://127.0.0.1:3000/healthz >/dev/null 2>&1 && { ok=1; break; }; sleep 5; done
[ "$ok" = 1 ] && stap "je cloud antwoordt" || stap "je cloud antwoordt nog niet"
verslag '${o.verslagen[1]}'
`;
}

/**
 * Bezoekers gaan zolang naar de andere server; staat de cloud hier weer aan, dan schrijft hij dit bestand zelf opnieuw. Host moet mee, anders
 * herkent de andere server de site niet. X-Eigen-Door houdt een lus tegen, en laat de console zien wat déze server antwoordt.
 */
const doorsturen = (d: { ip: string; host: string }) => `if grep -q '^	reverse_proxy 127\\.0\\.0\\.1:3000$' "$DATA/Caddyfile" 2>/dev/null; then
  DOOR=$(mktemp); cat > "$DOOR" <<'EOF'
	@door not header X-Eigen-Door *
	handle @door {
		reverse_proxy https://${d.ip}:443 {
			header_up Host {host}
			header_up X-Eigen-Door 1
			transport http {
				tls_server_name ${d.host}
			}
		}
	}
	handle {
		reverse_proxy 127.0.0.1:3000
	}
EOF
  sed -i -e "/^\treverse_proxy 127\\.0\\.0\\.1:3000$/{r $DOOR" -e 'd}' "$DATA/Caddyfile" && stap "bezoekers gaan zolang naar de andere server"
  (cd "$ROOT" && docker compose up -d --no-deps caddy) >/dev/null 2>&1
fi`;

/** Cloud-init voert bootcmd bij elke start uit, ook op een server die al bestaat. Het werk zelf gaat los verder, zodat de server gewoon opstart. */
export const herstelUserData = (script: string) => `#cloud-config\nbootcmd:\n  - [ bash, -c, "echo ${Buffer.from(script).toString("base64")} | base64 -d > /run/eigen-herstel.sh && systemd-run --no-block --on-active=20 bash /run/eigen-herstel.sh" ]\n`;

/** Zet de opdracht klaar, start de server opnieuw en wacht op het verslag en op antwoord. */
export async function herstelServer(o: {
  app: string; caddy: string | null; versie: string; stores: ObjectStore[]; zet(userData: string): Promise<void>; herstart(): Promise<void>; wis(): Promise<void>;
  door?: HerstelOpdracht["door"]; leeft(): Promise<boolean>; log(s: string): void; wachtMs: number; maxWachtMs: number;
}): Promise<{ ok: boolean; verslag: string[] }> {
  const id = crypto.randomBytes(6).toString("hex"), sleutels = [`herstel/${id}-1.txt`, `herstel/${id}-2.txt`];
  const store = o.stores.find((s) => s.presignPut), verslagen = store ? sleutels.map((k) => store.presignPut!(k, 7200)) : [];
  if (!store || verslagen.some((u) => !u)) throw new Error("Er is geen opslag waar het verslag in kan; er is niets veranderd");
  await o.zet(herstelUserData(herstelScript({ app: o.app, caddy: o.caddy, versie: o.versie, verslagen: verslagen as string[], door: o.door })));
  const verslag: string[] = [], gelezen = new Set<string>();
  const lees = async () => {
    for (const k of sleutels) {
      const b = gelezen.has(k) ? null : await store.getBuffer(k).catch(() => null);
      if (b) { gelezen.add(k); verslag.push(`── verslag ${k.at(-5)}`, ...b.toString("utf8").split("\n")); o.log(`✓ De server stuurde verslag ${gelezen.size} van 2`); }
    }
  };
  let ok = false;
  try {
    await o.herstart();
    for (const eind = Date.now() + o.maxWachtMs; Date.now() < eind; await sleep(o.wachtMs)) {
      await lees();
      // Vóór het eerste verslag kan de vorige start nog antwoorden.
      if (gelezen.size === 2) { ok = await o.leeft(); break; }
    }
  } finally { await o.wis().catch(() => {}); }
  return { ok, verslag };
}
