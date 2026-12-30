import type { ClusterConfig } from "./config.js";
import { getAdapter } from "./adapters.js";
import { dnsFields } from "./dns.js";
import { kopieOpdracht, naarKopie, type Kopie } from "./programma.js";

/**
 * Zonder SSH-sleutel geeft Hetzner root een wachtwoord dat meteen verlopen is. Dan weigert Ubuntu gebruikers te wijzigen en breekt
 * apt af bij chrony. Niemand logt met dat wachtwoord in, dus het gaat eraf.
 */
const ROOT_WACHTWOORD = `usermod -p '*' root && chage -d "$(date +%F)" root || true`;

/** De containers van een server, in /opt/eigen/docker-compose.yml. Bij een aanbieder en op een eigen server hetzelfde: het bijwerken rekent op deze regels. */
export function composeVan(c: ClusterConfig, kind: "data" | "witness", appImage: string, caddyImage: string) {
  const domain = c.domain ?? "example.nl";
  const appService = `  app:
    image: ${appImage}  # eigen-app
    restart: unless-stopped
    network_mode: host
${CONTAINER_LOCK}
    env_file: /opt/eigen/bootstrap.env
    environment:
      - DATA_DIR=/data
      - HTTP_PORT=3000
      - SMTP_PORT=25
      - IMAP_PORT=993
      - SUBMISSION_PORT=465
      - CLUSTER_PORT=${c.clusterPort}
      - TLS_CERT_FILE=/caddy/caddy/certificates/acme-v02.api.letsencrypt.org-directory/mail.${domain}/mail.${domain}.crt
      - TLS_KEY_FILE=/caddy/caddy/certificates/acme-v02.api.letsencrypt.org-directory/mail.${domain}/mail.${domain}.key
    volumes:
      - /opt/eigen/data:/data
      - /opt/eigen/tmp:/tmp
      - /opt/eigen/caddy:/caddy:ro`;

  // De app schrijft na het aansluiten zelf /data/Caddyfile (mét DNS-token); Caddy herlaadt dan automatisch (--watch).
  const caddyService = `  caddy:
    image: ${caddyImage}  # eigen-caddy
    restart: unless-stopped
    network_mode: host
${CONTAINER_LOCK}
    command: caddy run --config /etc/eigen/Caddyfile --adapter caddyfile --watch
    volumes:
      - /opt/eigen/data:/etc/eigen:ro
      - /opt/eigen/caddy:/data`;

  return `services:
${appService}
${kind === "data" ? caddyService : ""}`;
}

/** Mislukt het weghalen van een tijdelijke server, dan staat hij in elk geval uit. Ook als hij tussendoor uit en weer aan is geweest: dan begint het tellen opnieuw. */
const vanzelfUit = (uren: number) => `shutdown -P +${Math.ceil(uren * 60)}
printf '[Unit]\\nDescription=Eigen Cloud: tijdelijke server\\n[Service]\\nType=oneshot\\nExecStart=/usr/sbin/shutdown -P +${Math.ceil(uren * 60)}\\n[Install]\\nWantedBy=multi-user.target\\n' > /etc/systemd/system/eigen-tijdelijk.service
systemctl enable eigen-tijdelijk.service
`;

/**
 * Het opstartscript voor een nieuwe server. Bevat GEEN geheimen van je cloud: alleen een tijdelijke download-URL
 * (verloopt na 2 uur) en een eenmalige join-token. De echte configuratie staat versleuteld in de opslag
 * en wordt na het aansluiten verwijderd — dus ook als de aanbieder de user-data bewaart, lekt er niets bruikbaars.
 * Bij Hetzner, OVHcloud, DigitalOcean, cloudscale.ch en alles met OpenStack zet de adapter er de sleutel van de schijf onder (schijfslot); zonder die schijf heb je daar niets aan.
 */
export function userData(c: ClusterConfig, opts: { nodeId: string; kind: "data" | "witness"; bootstrapUrl: string; joinToken: string; imageUrl?: string; caddyUrl?: string; appImage?: string; caddyImage?: string; /** De kopie in je eigen opslag (programma.ts): als de registry niet antwoordt, of meteen als `appImage` die kopie is. */ kopie?: Kopie | null; /** Een tijdelijke server (oefening/regie.ts): van buiten alleen bereikbaar voor de andere, en na zoveel uur uit. */ oefening?: { uren: number } }) {
  const publiek = opts.kind === "data" && !opts.oefening;
  // Bij een update staat de doelversie vast (image@sha256:…), zodat nieuwe servers precies die versie krijgen.
  const appImage = opts.appImage ?? c.image.ref ?? "eigen-cloud:latest";
  const caddyImage = opts.caddyImage ?? (c.image as { caddyRef?: string }).caddyRef ?? "eigen-caddy:latest";
  const allowedPrefix = updatePrefix(c.image.ref);

  const loadImage = (url: string | undefined, ref: string) =>
    url ? `curl -fsSL --retry 5 "${url}" | gunzip | docker load` : `docker pull ${ref}`;
  const app = loadImage(opts.imageUrl ?? c.image.url, appImage), web = publiek ? loadImage(opts.caddyUrl ?? (c.image as { caddyUrl?: string }).caddyUrl, caddyImage) : "", k = opts.kopie;
  const programma = !k ? `${app}\n${web}` : appImage === k.app ? kopieOpdracht(k) : `{ ${web ? `${app} && ${web}` : app}; } || { ${kopieOpdracht(k)} && ${naarKopie(k)}; }`;

  return `#!/bin/bash
# Eigen Cloud — ${opts.kind}-node ${opts.nodeId} (cluster ${c.cluster})
set -euo pipefail
${opts.oefening ? vanzelfUit(opts.oefening.uren) : ""}export DEBIAN_FRONTEND=noninteractive
${ROOT_WACHTWOORD}
apt-get update -y && apt-get install -y ca-certificates curl ufw chrony unattended-upgrades
systemctl enable --now chrony
${hostLock()}
${opts.oefening ? "rm -f /etc/apt/apt.conf.d/52eigen # niet halverwege opnieuw opstarten\n" : ""}command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh; systemctl restart docker
ufw allow ${c.clusterPort}/tcp
${publiek ? "ufw allow 25/tcp; ufw allow 80/tcp; ufw allow 443/tcp; ufw allow 465/tcp; ufw allow 993/tcp" : ""}
ufw --force enable
${opts.kind === "data" ? schijfslot() : ""}
mkdir -p /opt/eigen/data /opt/eigen/caddy /opt/eigen/tmp && chmod 1777 /opt/eigen/tmp
umask 077
cat > /opt/eigen/bootstrap.env <<'EOF'
NODE_ID=${opts.nodeId}
BOOTSTRAP_URL=${opts.bootstrapUrl}
JOIN_TOKEN=${opts.joinToken}
EOF
${publiek ? `echo ':80 {\n\trespond "eigen-cloud start op" 503\n}' > /opt/eigen/data/Caddyfile` : ""}
cat > /opt/eigen/docker-compose.yml <<'EOF'
${composeVan(c, publiek ? "data" : "witness", appImage, caddyImage)}
EOF
${programma}
cd /opt/eigen && docker compose up -d
${allowedPrefix && !opts.oefening ? updaterInstall(allowedPrefix, c.clusterPort) : "# geen updates op afstand: image zonder registry-pad"}
`;
}

/**
 * Beveiligingsniveau van de server zelf (in updater.json). 1 = van vóór hostLock(); die servers krijgen de strengere
 * instellingen pas als ze opnieuw worden ingericht, want de app kan niets aan de server buiten zijn container wijzigen.
 */
export const HOST_LEVEL = 2;

/**
 * Een container krijgt van alle beheerdersrechten alleen "luisteren op een lage poort" en kan er geen bij krijgen.
 * Wie door een fout in de app binnenkomt, kan daardoor niet bij de rest van de server.
 */
export const CONTAINER_LOCK = `    cap_drop: [ALL]
    cap_add: [NET_BIND_SERVICE]
    security_opt: ["no-new-privileges:true"]`;

/**
 * De server zelf dichtzetten, vóór Docker erop komt:
 *  - SSH uit. Er is geen wachtwoord en meestal geen sleutel, dus niemand gebruikt het. Staat er wel een sleutel van jou
 *    op, dan blijft SSH aan, alleen met die sleutel en met een rem op het aantal pogingen;
 *  - beveiligingsupdates van Ubuntu en Docker vanzelf, met zo nodig 's nachts een herstart (per server een ander
 *    tijdstip, zodat twee servers niet tegelijk weg zijn);
 *  - strengere kernelinstellingen, en logboeken van containers die de schijf niet kunnen vullen.
 */
export function hostLock() {
  return `cat > /etc/sysctl.d/90-eigen.conf <<'EOF'
kernel.dmesg_restrict=1
kernel.kptr_restrict=2
kernel.kexec_load_disabled=1
kernel.unprivileged_bpf_disabled=1
kernel.yama.ptrace_scope=2
net.core.bpf_jit_harden=2
net.ipv4.tcp_syncookies=1
net.ipv4.conf.all.accept_redirects=0
net.ipv4.conf.default.accept_redirects=0
net.ipv4.conf.all.send_redirects=0
net.ipv4.conf.all.accept_source_route=0
net.ipv6.conf.all.accept_redirects=0
net.ipv6.conf.default.accept_redirects=0
EOF
sysctl --system >/dev/null || true
cat > /etc/apt/apt.conf.d/52eigen <<EOF
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Origins-Pattern { "origin=Docker"; };
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-WithUsers "true";
Unattended-Upgrade::Automatic-Reboot-Time "0$((RANDOM % 4)):$((RANDOM % 50 + 10))";
EOF
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'EOF'
{ "log-driver": "local", "log-opts": { "max-size": "10m", "max-file": "3" }, "live-restore": true, "no-new-privileges": true }
EOF
if [ -s /root/.ssh/authorized_keys ]; then
  printf 'PasswordAuthentication no\\nKbdInteractiveAuthentication no\\nPermitRootLogin prohibit-password\\n' > /etc/ssh/sshd_config.d/00-eigen.conf
  systemctl try-restart ssh || true
  ufw limit 22/tcp
else
  systemctl disable --now ssh.socket ssh.service || true
fi`;
}

/** Waar de server zijn sleutel vindt: Scaleway geeft hem apart, bij de andere staat hij als laatste regel in het opstartscript (adapters/slot.ts). */
const SLOT_BRONNEN = "http://169.254.42.42/user_data/eigen-slot http://169.254.169.254/hetzner/v1/userdata http://169.254.169.254/openstack/latest/user_data http://169.254.169.254/metadata/v1/user-data";

/**
 * De map met alle gegevens versleutelen, bij een aanbieder die de schijf zelf niet versleutelt (Scaleway, en elke adapter met `metSleutel`). Dat gebeurt met
 * fscrypt van ext4, dus zonder vaste maat vooraf. De sleutel staat niet op de schijf, maar bij de aanbieder in de gegevens van de server: die geeft
 * hij alleen aan deze ene server. Zo start de server zonder hulp weer op, en is een losse schijf of een kopie ervan onleesbaar. Wie op de
 * draaiende server binnenkomt, en de aanbieder zelf, houdt dit niet tegen (TRUST.md).
 *
 * Geeft de aanbieder geen sleutel, of lukt het versleutelen niet, dan gaat het inrichten gewoon door; de server meldt dan dat het slot ontbreekt.
 * Na een herstart begint Docker pas als de map open is: anders zou de cloud met een lege map beginnen.
 *
 * Stond de sleutel in het opstartscript, dan zette cloud-init daar bij de eerste start een kopie van op de schijf. Zodra cloud-init klaar is
 * ruimt "eigen-slot opruimen" die op en gaat cloud-init uit: anders schrijft hij hem bij elke herstart opnieuw. Het netwerk staat dan al vast in
 * /etc/netplan. Te testen met EIGEN_SLOT_MAP, _URL, _BRON en _CLOUDINIT.
 */
export function schijfslot() {
  return `cat > /usr/local/sbin/eigen-slot <<'SLOT'
#!/bin/bash
# Eigen Cloud: maakt de versleutelde map open. "eigen-slot maak" zet het slot er één keer op.
set -uo pipefail
MAP="\${EIGEN_SLOT_MAP:-/opt/eigen}"; BRON="\${EIGEN_SLOT_BRON:-/etc/eigen-slot.url}"
URLS="\${EIGEN_SLOT_URL:-${SLOT_BRONNEN}}"
if [ "\${1:-}" = opruimen ]; then # de kopieën van cloud-init, met de sleutel erin
  C="\${EIGEN_SLOT_CLOUDINIT:-}"
  touch "$C/etc/cloud/cloud-init.disabled" || exit 1 # eerst uit: vindt cloud-init zijn map leeg terug, dan richt hij de server opnieuw in
  find "$C/var/lib/cloud/instances/" -type f -exec shred -u {} +
  rm -rf "$C/var/lib/cloud/instances" "$C/var/lib/cloud/instance" "$C"/run/cloud-init/instance-data*.json
  sync; [ -n "$C" ] || fstrim / || true
  exit 0
fi
K=$(mktemp /run/eigen-slot.XXXXXX) || exit 1; trap 'rm -f "$K"' EXIT
haal() { # de aanbieder geeft hem alleen aan een poort onder 1024, dus alleen aan root
  local h; h=$(curl -fsS --connect-timeout 3 --max-time 5 --local-port 700-1000 "$1" 2>/dev/null) || return 1
  h=$(sed -nE 's/^(# eigen-slot )?([0-9a-f]{64})$/\\2/p' <<<"$h" | tail -n 1)
  [ -n "$h" ] && printf '%b' "$(sed 's/../\\\\x&/g' <<<"$h")" > "$K"
}
sleutel() { # de eerste keer kijken wie hem heeft; daarna weten we het
  local u; for u in $([ -s "$BRON" ] && cat "$BRON" || echo "$URLS"); do haal "$u" && { [ -s "$BRON" ] || echo "$u" > "$BRON"; return 0; }; done
  return 1
}
# Niet met "| grep -q": stopt grep eerder, dan breekt pipefail een goed antwoord af.
open() { [[ "$(fscrypt status "$MAP" 2>/dev/null)" == *"Unlocked: Yes"* ]]; }
if [ "\${1:-}" = maak ]; then
  for i in 1 2 3; do sleutel && break; [ "$i" = 3 ] && exit 1; sleep 2; done
  mkdir -p "$MAP" && FS=$(findmnt -no TARGET -T "$MAP") && DEV=$(findmnt -no SOURCE -T "$MAP") && [ "$(findmnt -no FSTYPE -T "$MAP")" = ext4 ] || exit 1
  command -v fscrypt >/dev/null || apt-get install -y fscrypt || exit 1
  tune2fs -O encrypt "$DEV" || exit 1
  [ -f /etc/fscrypt.conf ] || fscrypt setup --quiet </dev/null || exit 1
  [ -d "$FS/.fscrypt" ] || fscrypt setup "$FS" --quiet </dev/null || exit 1
  fscrypt encrypt "$MAP" --quiet --source=raw_key --name=eigen --key="$K" </dev/null && open
  exit
fi
until open; do sleutel && fscrypt unlock "$MAP" --quiet --key="$K" </dev/null; open || sleep 5; done
systemctl try-restart --no-block eigen-update.path 2>/dev/null || true
SLOT
chmod 700 /usr/local/sbin/eigen-slot
SLOT=false
if /usr/local/sbin/eigen-slot maak; then
  SLOT=true
  cat > /etc/systemd/system/eigen-slot.service <<'EOF'
[Unit]
Description=Eigen Cloud: versleutelde map openen
Wants=network-online.target
After=network-online.target
Before=docker.service
[Service]
Type=oneshot
RemainAfterExit=yes
TimeoutStartSec=infinity
ExecStart=/usr/local/sbin/eigen-slot
[Install]
WantedBy=multi-user.target
EOF
  mkdir -p /etc/systemd/system/docker.service.d
  printf '[Unit]\\nRequires=eigen-slot.service\\nAfter=eigen-slot.service\\n' > /etc/systemd/system/docker.service.d/eigen-slot.conf
  systemctl daemon-reload && systemctl enable --now eigen-slot.service
  if grep -q 'user.\\?data$' /etc/eigen-slot.url; then
    cat > /etc/systemd/system/eigen-slot-opruimen.service <<'EOF'
[Unit]
Description=Eigen Cloud: sleutel uit de kopie van het opstartscript halen
After=cloud-final.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/eigen-slot opruimen
[Install]
WantedBy=cloud-init.target
EOF
    systemctl daemon-reload && systemctl enable eigen-slot-opruimen.service && systemctl start --no-block eigen-slot-opruimen.service
  fi
fi`;
}

/** Alleen images uit dezelfde registry-map mogen via een update binnenkomen (bijv. "ghcr.io/renevanes/"). */
export function updatePrefix(ref: string | undefined): string | null {
  const m = /^([a-z0-9.-]+\.[a-z]{2,}(?::\d+)?\/(?:[a-z0-9._-]+\/)*)[a-z0-9._-]+(?:[:@].*)?$/.exec(ref ?? "");
  return m ? m[1] : null;
}

/**
 * Updates op de server zelf, zonder SSH: de app schrijft een verzoek in /opt/eigen/data/update-request.json; systemd
 * ziet dat en draait eigen-update.sh. Dat haalt de nieuwe images op (alleen vaste versies uit de eigen registry-map),
 * start ze, controleert of de server gezond terugkomt en zet anders de vorige versie terug.
 */
export function updaterInstall(prefix: string, clusterPort: number) {
  return `printf '%s\\n' '${prefix}' > /opt/eigen/update-allowed
cat > /opt/eigen/eigen-update.sh <<'UPDATER'
${updaterScript()}
UPDATER
chmod 700 /opt/eigen/eigen-update.sh
echo 'CLUSTER_PORT=${clusterPort}' > /opt/eigen/update.env
cat > /etc/systemd/system/eigen-update.path <<'EOF'
[Path]
PathModified=/opt/eigen/data/update-request.json
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/eigen-update.service <<'EOF'
[Unit]
Description=Eigen Cloud bijwerken
[Service]
Type=oneshot
EnvironmentFile=/opt/eigen/update.env
ExecStart=/opt/eigen/eigen-update.sh
EOF
systemctl daemon-reload && systemctl enable --now eigen-update.path
echo '{"v":${HOST_LEVEL},"slot":'"\${SLOT:-false}"'}' > /opt/eigen/data/updater.json`;
}

/**
 * De scripts hieronder draaien als beheerder van de server, maar schrijven in de map van de app. Ze maken daar altijd een nieuw bestand en
 * volgen nooit een verwijzing die er al stond: zo blijft de rest van de server buiten bereik van de app.
 */
const PY_NIEUW = `def nieuw(pad):
    try:
        os.unlink(pad)
    except FileNotFoundError:
        pass
    return os.fdopen(os.open(pad, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644), "w")`;

/** Het updatescript op de server (bash + python3, dat bij cloud-init altijd aanwezig is). Te testen met EIGEN_ROOT. */
export function updaterScript() {
  return `#!/bin/bash
# Eigen Cloud — server bijwerken naar een vaste versie, met automatisch terugzetten als hij niet gezond terugkomt.
set -uo pipefail
ROOT="\${EIGEN_ROOT:-/opt/eigen}"
REQ="$ROOT/data/update-request.json"; RES="$ROOT/data/update-result.json"; COMPOSE="$ROOT/docker-compose.yml"
PORT="\${CLUSTER_PORT:-7946}"; HEALTH_SECONDS="\${EIGEN_UPDATE_HEALTH_SECONDS:-300}"
[ -f "$REQ" ] || exit 0
field() { python3 -c 'import json,sys; v=json.load(open(sys.argv[1])).get(sys.argv[2]); print("" if v is None else v)' "$REQ" "$1"; }
ID=$(field id); APP=$(field app); CADDY=$(field caddy); VERSION=$(field version); SAVE_APP=$(field saveApp); SAVE_CADDY=$(field saveCaddy)
[ -n "$ID" ] || exit 0
if [ -f "$RES" ] && python3 -c 'import json,sys; sys.exit(0 if json.load(open(sys.argv[1])).get("id")==sys.argv[2] else 1)' "$RES" "$ID"; then exit 0; fi
result() { # result <ok> <rolledBack> <saved> <bericht>
  python3 - "$RES" "$ID" "$VERSION" "$1" "$2" "$3" "$4" <<'PY'
import json, sys, time, os
f, i, v, ok, rb, saved, msg = sys.argv[1:8]
tmp = f + ".tmp"
${PY_NIEUW}
with nieuw(tmp) as uit:
    json.dump({"id": i, "version": v, "ok": ok == "1", "rolledBack": rb == "1", "saved": saved == "1", "error": msg or None, "at": int(time.time() * 1000)}, uit)
os.replace(tmp, f)
PY
}
ALLOWED=$(head -n1 "$ROOT/update-allowed" 2>/dev/null)
valid() { [[ -n "$ALLOWED" && "$1" == "$ALLOWED"* && "$1" =~ ^[a-z0-9./:_-]+@sha256:[0-9a-f]{64}$ ]]; }
valid "$APP" || { result 0 0 0 "app-image niet toegestaan: $APP"; exit 0; }
url() { [[ "$1" =~ ^https?://[^[:space:]]+$ ]]; }
url "$SAVE_APP" || SAVE_APP=""
url "$SAVE_CADDY" || SAVE_CADDY=""
HAS_CADDY=0; grep -q '# eigen-caddy$' "$COMPOSE" && HAS_CADDY=1
if [ "$HAS_CADDY" = 1 ]; then valid "$CADDY" || { result 0 0 0 "caddy-image niet toegestaan: $CADDY"; exit 0; }; fi
# Elke versie is een eigen image. Alles wat niet draait mag weg; zonder -a blijven ze staan en loopt de schijf vol.
docker image prune -af >/dev/null 2>&1 || true
docker pull -q "$APP" >/dev/null || { result 0 0 0 "downloaden van $APP mislukt"; exit 0; }
if [ "$HAS_CADDY" = 1 ]; then docker pull -q "$CADDY" >/dev/null || { result 0 0 0 "downloaden van $CADDY mislukt"; exit 0; }; fi
cp "$COMPOSE" "$COMPOSE.prev"
sed -i -E "s|^(    image: ).*(  # eigen-app)$|\\1$APP\\2|" "$COMPOSE"
[ "$HAS_CADDY" = 1 ] && sed -i -E "s|^(    image: ).*(  # eigen-caddy)$|\\1$CADDY\\2|" "$COMPOSE"
(cd "$ROOT" && docker compose up -d) >/dev/null 2>&1
HEALTH_URL="\${HEALTH_URL:-http://127.0.0.1:$PORT/cluster/health}"; CADDY_HEALTH_URL="\${CADDY_HEALTH_URL-http://127.0.0.1:3000/healthz}"
healthy() {
  local body
  body=$(curl -fsS --max-time 3 "$HEALTH_URL" 2>/dev/null) || return 1
  python3 -c 'import json,sys; sys.exit(0 if json.loads(sys.argv[1]).get("version")==sys.argv[2] else 1)' "$body" "$VERSION" || return 1
  if [ "$HAS_CADDY" = 1 ] && [ -n "$CADDY_HEALTH_URL" ]; then curl -fsS --max-time 3 "$CADDY_HEALTH_URL" >/dev/null 2>&1 || return 1; fi
}
ok=0
for _ in $(seq 1 $((HEALTH_SECONDS / 3))); do if healthy; then ok=1; break; fi; sleep 3; done
if [ "$ok" != 1 ]; then
  cp "$COMPOSE.prev" "$COMPOSE"
  (cd "$ROOT" && docker compose up -d) >/dev/null 2>&1
  result 0 1 0 "nieuwe versie kwam niet gezond op; vorige versie teruggezet"
  exit 0
fi
saved=0
if [ -n "$SAVE_APP" ]; then
  # Kopie in je eigen opslag: nieuwe servers kunnen dan ook zonder de registry starten.
  T=$(mktemp -d)
  if docker tag "$APP" "eigen-cloud:$VERSION" && docker save "eigen-cloud:$VERSION" | gzip -1 > "$T/app.tgz" && curl -fsS -X PUT -T "$T/app.tgz" "$SAVE_APP" >/dev/null; then saved=1; fi
  if [ "$saved" = 1 ] && [ -n "$SAVE_CADDY" ] && [ "$HAS_CADDY" = 1 ]; then
    { docker tag "$CADDY" "eigen-caddy:$VERSION" && docker save "eigen-caddy:$VERSION" | gzip -1 > "$T/caddy.tgz" && curl -fsS -X PUT -T "$T/caddy.tgz" "$SAVE_CADDY" >/dev/null; } || saved=0
  fi
  rm -rf "$T"
fi
result 1 0 "$saved" ""
docker image prune -af >/dev/null 2>&1 || true`;
}

// ───────── De Eigen Cloud Dienst van een aanbieder, op één eigen server ─────────

export interface DienstInit {
  /** Hostnaam van de Dienst, bijv. "dienst.vanes.nl" (Caddy haalt het certificaat met HTTP-01). */
  host: string;
  /** Mailadres voor Let's Encrypt (de eigenaar). */
  email: string;
  /** Inhoud van /srv/dienst/dienst.env (BROKER_*, MOLLIE_*, …), in deze volgorde. */
  env: [string, string][];
  /** Images om te starten (tag of vaste versie) en de tags waarop de dagelijkse controle naar nieuwe versies kijkt. */
  appImage: string;
  caddyImage: string;
  appRef: string;
  caddyRef: string;
  /**
   * Ook de gratis-adressendienst (node dist/adressen/main.js, zelfde image) op deze server: eigen hostnaam bij Caddy,
   * /srv/dienst/adressen.env (ADRES_*) en zijn database in /srv/dienst/adressen (de Dienst neemt hem mee in zijn back-up).
   */
  adressen?: { host: string; env: [string, string][] };
}

/** Eén waarde in dienst.env: letterlijk (de Dienst leest het bestand zelf), dus zonder regelovergangen. */
export function dienstEnvFile(env: [string, string][]) {
  for (const [k, v] of env) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(k)) throw new Error(`Ongeldige naam ${k}`);
    if (/[\r\n]/.test(v)) throw new Error(`${k} mag geen regelovergang bevatten`);
  }
  return env.map(([k, v]) => `${k}=${v}`).join("\n");
}

/**
 * Het opstartscript voor de server van een Dienst. Anders dan bij een cloud staan de geheimen hier wél in (in
 * /srv/dienst/dienst.env, alleen leesbaar voor root): de server hoort alleen bij de aanbieder zelf, en de console haalt
 * de user-data bij Scaleway weg zodra de Dienst bereikbaar is. Docker, de Dienst (`node dist/broker/main.js`), Caddy
 * met HTTPS (HTTP-01), de updater (dezelfde als op een cloud) en een dagelijkse controle op een nieuwe versie.
 */
export function dienstUserData(o: DienstInit) {
  if (!/^[a-z0-9.-]+$/.test(o.host) || !/^[^\s@'"]+@[^\s@'"]+$/.test(o.email)) throw new Error("Ongeldig adres of e-mailadres");
  const ad = o.adressen;
  if (ad && !/^[a-z0-9.-]+$/.test(ad.host)) throw new Error("Ongeldige hostnaam voor de adressendienst");
  const prefix = updatePrefix(o.appRef);
  return `#!/bin/bash
# Eigen Cloud Dienst — ${o.host}
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
${ROOT_WACHTWOORD}
apt-get update -y && apt-get install -y ca-certificates curl ufw chrony python3 unattended-upgrades
systemctl enable --now chrony
${hostLock()}
command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh; systemctl restart docker
ufw allow 80/tcp; ufw allow 443/tcp
ufw --force enable
umask 077
mkdir -p /srv/dienst/data /srv/dienst/caddy${ad ? " /srv/dienst/adressen" : ""}
cat > /srv/dienst/dienst.env <<'EOF'
${dienstEnvFile(o.env)}
EOF
chmod 600 /srv/dienst/dienst.env
${ad ? `cat > /srv/dienst/adressen.env <<'EOF'
${dienstEnvFile(ad.env)}
EOF
chmod 600 /srv/dienst/adressen.env
` : ""}printf '%s\\n' '${o.appRef}' '${o.caddyRef}' > /srv/dienst/update-refs
cat > /srv/dienst/Caddyfile <<'EOF'
{
\temail ${o.email}
}
${o.host} {
\tencode zstd gzip
\treverse_proxy 127.0.0.1:4100
}
${ad ? `${ad.host} {
\tencode zstd gzip
\treverse_proxy 127.0.0.1:4200
}
` : ""}EOF
cat > /srv/dienst/docker-compose.yml <<'EOF'
services:
  app:
    image: ${o.appImage}  # eigen-app
    restart: unless-stopped
    network_mode: host
${CONTAINER_LOCK}
    command: ["node", "dist/broker/main.js"]
    stop_grace_period: 2m
    environment:
      - BROKER_ENV_FILE=/etc/dienst/dienst.env
      - BROKER_DATA_DIR=/data
      - BROKER_HOST=127.0.0.1
      - BROKER_PORT=4100
      - BROKER_TRUST_PROXY=loopback
    volumes:
      - /srv/dienst/data:/data
      - /srv/dienst/dienst.env:/etc/dienst/dienst.env:ro
${ad ? `      - /srv/dienst/adressen:/adressen
  adressen:
    image: ${o.appImage}  # eigen-app
    restart: unless-stopped
    network_mode: host
${CONTAINER_LOCK}
    command: ["node", "dist/adressen/main.js"]
    env_file: /srv/dienst/adressen.env
    environment:
      - ADRES_DATA_DIR=/data
      - ADRES_HOST=127.0.0.1
      - ADRES_PORT=4200
      - ADRES_TRUST_PROXY=loopback
      - ADRES_LOKAAL_SLEUTEL=/dienst/aanbieder.key
      - ADRES_WACHT_OP=/dienst/dienst.sqlite
    volumes:
      - /srv/dienst/adressen:/data
      - /srv/dienst/data:/dienst:ro
` : ""}  caddy:
    image: ${o.caddyImage}  # eigen-caddy
    restart: unless-stopped
    network_mode: host
${CONTAINER_LOCK}
    command: caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
    volumes:
      - /srv/dienst/Caddyfile:/etc/caddy/Caddyfile:ro
      - /srv/dienst/caddy:/data
EOF
docker pull ${o.appImage}
docker pull ${o.caddyImage}
cd /srv/dienst && docker compose up -d
${prefix ? dienstUpdaterInstall(prefix) : "# geen updates op afstand: image zonder registry-pad"}
`;
}

/** Updater (zelfde script als op een cloud, met de gezondheid van de Dienst) en de dagelijkse controle op een nieuwe versie. */
export function dienstUpdaterInstall(prefix: string) {
  return `printf '%s\\n' '${prefix}' > /srv/dienst/update-allowed
cat > /srv/dienst/eigen-update.sh <<'UPDATER'
${updaterScript()}
UPDATER
cat > /srv/dienst/dienst-check.sh <<'CHECK'
${dienstCheckScript()}
CHECK
chmod 700 /srv/dienst/eigen-update.sh /srv/dienst/dienst-check.sh
cat > /srv/dienst/update.env <<'EOF'
EIGEN_ROOT=/srv/dienst
HEALTH_URL=http://127.0.0.1:4100/v1/status
CADDY_HEALTH_URL=
EOF
cat > /etc/systemd/system/dienst-update.path <<'EOF'
[Path]
PathModified=/srv/dienst/data/update-request.json
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/dienst-update.service <<'EOF'
[Unit]
Description=Eigen Cloud Dienst bijwerken
[Service]
Type=oneshot
EnvironmentFile=/srv/dienst/update.env
ExecStart=/srv/dienst/eigen-update.sh
EOF
cat > /etc/systemd/system/dienst-check.service <<'EOF'
[Unit]
Description=Eigen Cloud Dienst: nieuwe versie zoeken
[Service]
Type=oneshot
EnvironmentFile=/srv/dienst/update.env
ExecStart=/srv/dienst/dienst-check.sh
EOF
cat > /etc/systemd/system/dienst-check.timer <<'EOF'
[Timer]
OnCalendar=*-*-* 03:30:00
RandomizedDelaySec=1h
Persistent=true
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload && systemctl enable --now dienst-update.path dienst-check.timer
echo '{"v":${HOST_LEVEL}}' > /srv/dienst/data/updater.json`;
}

/**
 * Dagelijks (systemd-timer): kijkt met de code uit het draaiende image (resolveImage in updates.ts) welke versie de tag
 * in de registry heeft. Is die nieuwer dan wat /v1/status meldt, dan komt er een verzoek voor eigen-update.sh, met vaste
 * versies (image@sha256). Een versie die al eens mislukte, wordt niet opnieuw geprobeerd. Te testen met EIGEN_ROOT.
 */
export function dienstCheckScript() {
  return `#!/bin/bash
# Eigen Cloud Dienst — kijken of er een nieuwere versie is; zo ja: een verzoek voor eigen-update.sh.
set -uo pipefail
ROOT="\${EIGEN_ROOT:-/srv/dienst}"; HEALTH_URL="\${HEALTH_URL:-http://127.0.0.1:4100/v1/status}"
REQ="$ROOT/data/update-request.json"; RES="$ROOT/data/update-result.json"; COMPOSE="$ROOT/docker-compose.yml"
APP_REF=$(sed -n 1p "$ROOT/update-refs" 2>/dev/null); CADDY_REF=$(sed -n 2p "$ROOT/update-refs" 2>/dev/null)
[ -n "$APP_REF" ] || exit 0
CUR_IMAGE=$(sed -nE 's|^    image: (.*)  # eigen-app$|\\1|p' "$COMPOSE" | head -n1)
[ -n "$CUR_IMAGE" ] || exit 0
NOW=$(curl -fsS --max-time 5 "$HEALTH_URL" 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin).get("version") or "")') || exit 0
REL=$(docker run --rm --network host --entrypoint node "$CUR_IMAGE" --input-type=module -e 'const { resolveImage } = await import("/app/dist/cluster/updates.js"); const app = await resolveImage(process.argv[1]); const caddy = process.argv[2] ? await resolveImage(process.argv[2]) : null; console.log(JSON.stringify({ version: app.version, app: app.pinned, caddy: caddy ? caddy.pinned : null }));' "$APP_REF" "$CADDY_REF" 2>/dev/null | tail -n1) || exit 0
python3 - "$REL" "$NOW" "$REQ" "$RES" <<'PY'
import json, os, sys, time
rel, now, req, res = sys.argv[1:5]
try:
    r = json.loads(rel)
except Exception:
    sys.exit(0)
def parse(v):
    try:
        return [int(x) for x in str(v).split(".")]
    except Exception:
        return None
new, cur = parse(r.get("version") or ""), parse(now)
if not new or not cur or not r.get("app"):
    sys.exit(0)
n = max(len(new), len(cur))
if new + [0] * (n - len(new)) <= cur + [0] * (n - len(cur)):
    sys.exit(0)
try:
    last = json.load(open(res))
    if last.get("version") == r["version"] and not last.get("ok"):
        sys.exit(0)
except Exception:
    pass
tmp = req + ".tmp"
${PY_NIEUW}
with nieuw(tmp) as uit:
    json.dump({"id": "auto-%s-%d" % (r["version"], int(time.time())), "app": r["app"], "caddy": r.get("caddy"), "version": r["version"]}, uit)
os.replace(tmp, req)
PY`;
}

/**
 * Caddyfile met DNS-01 (werkt ook als cloud.<domein> naar meerdere servers wijst).
 *
 * Zonder DNS-koppeling haalt Caddy het certificaat op via poort 80. Met twee dataservers achter één naam kan die vraag bij de
 * verkeerde server uitkomen; die geeft hem dan door aan `andere` (hun IPv4-adressen). Caddy beantwoordt zijn eigen vragen
 * altijd eerst zelf, en een doorgegeven vraag gaat nooit nog een keer door.
 *
 * Met `andere` gaan ook bezoekers door als de cloud op déze server niet antwoordt (gestopt, bevroren of nog aan het terughalen):
 * zie `opvang`. Zo ziet niemand een fout zolang één van de servers werkt.
 */
export function caddyfile(c: ClusterConfig, andere: string[] = [], mailnamen: string[] = []): string | null {
  if (!c.domain) return null;
  // De eerste DNS-koppeling waarvan de adapter een Caddy-module heeft (deSEC, Hetzner, Scaleway, OVHcloud) én waarvoor
  // de velden compleet zijn. Anders (bijv. Exoscale): geen DNS-01, Caddy valt terug op HTTP-01 (zie PROVIDERS.md).
  let d: ClusterConfig["dns"][number] | undefined;
  let dnsLine = "";
  for (const x of c.dns) {
    const mod = getAdapter(x.type)?.dns?.caddy;
    if (!mod || x.alleenAdressen) continue;
    // Via de Eigen Cloud Dienst: het token werkt alleen bij de dienst, dus certificaten via diens acme-dns-adres.
    const line = x.api && x.acme ? `dns acmedns {\n\t\t\tusername ${x.acme.username}\n\t\t\tpassword ${x.acme.password}\n\t\t\tsubdomain ${x.acme.subdomain}\n\t\t\tserver_url ${x.acme.server_url}\n\t\t}`
      : x.api ? ""
      : mod({ token: String(x.token), ...dnsFields(x) });
    if (x.api || line) { d = x; dnsLine = line; break; }
  }
  const samen = !(d && dnsLine) && andere.length > 0;
  const tls = d && dnsLine ? `\ttls {\n\t\t${dnsLine}\n\t}\n` : samen ? "\ttls {\n\t\tissuer acme {\n\t\t\tdisable_tlsalpn_challenge\n\t\t}\n\t}\n" : "";
  const door = samen ? doorgeven([`cloud.${c.domain}`, `mail.${c.domain}`], andere) : "";
  const vang = andere.length ? opvang(c.domain, andere) : { kop: "", app: "\treverse_proxy 127.0.0.1:3000\n" };
  const mail = mailprogrammas(mailnamen, andere);
  return `{\n\temail postmaster@${c.domain}\n${mail.kop}${vang.kop}}\n${door}cloud.${c.domain}, mail.${c.domain} {\n${tls}\tencode zstd gzip\n\trequest_body {\n\t\tmax_size 8GB\n\t}\n${vang.app}}\n${mail.blok}`;
}

/** Poort 80 voor deze namen: een vraag om een certificaat die hier verkeerd uitkomt, gaat één keer door naar de andere servers. */
const doorgeven = (namen: string[], andere: string[]) => `${namen.map((n) => `http://${n}`).join(", ")} {\n\t@door {\n\t\tpath /.well-known/acme-challenge/*\n\t\tnot header X-Eigen-Door *\n\t}\n\thandle @door {\n\t\treverse_proxy ${andere.map((ip) => `${ip}:80`).join(" ")} {\n\t\t\theader_up X-Eigen-Door 1\n\t\t}\n\t}\n\thandle /.well-known/acme-challenge/* {\n\t\trespond 404\n\t}\n\thandle {\n\t\tredir https://{host}{uri} permanent\n\t}\n}\n`;

/**
 * De namen waar mailprogramma's hun instellingen zoeken, en andere mailservers het beleid voor veilige mail (src/mailprogramma/namen.ts). Alleen die paar adressen; de cloud zelf is er niet
 * te openen. Het certificaat komt pas bij de eerste vraag, en alleen als de cloud zegt dat de naam hierheen wijst. Zo kost een naam die
 * niemand gebruikt niets, en raakt de grens van Let's Encrypt niet op. Altijd over poort 80: een domein van een klant staat niet in onze DNS.
 */
function mailprogrammas(alle: string[], andere: string[]): { kop: string; blok: string } {
  const namen = alle.filter((n) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(n)); // een rare naam mag de webserver nooit tegenhouden
  if (!namen.length) return { kop: "", blok: "" };
  const tls = andere.length ? "\t\ton_demand\n\t\tissuer acme {\n\t\t\tdisable_tlsalpn_challenge\n\t\t}\n" : "\t\ton_demand\n";
  return {
    kop: "\ton_demand_tls {\n\t\task http://127.0.0.1:3000/mailprogramma/mag\n\t}\n",
    blok: `${andere.length ? doorgeven(namen, andere) : ""}${namen.join(", ")} {\n\ttls {\n${tls}\t}\n\trequest_body {\n\t\tmax_size 64KB\n\t}\n\t@vraag path /mail/config-v1.1.xml /.well-known/autoconfig/mail/config-v1.1.xml /.well-known/client-autoconfig.xml /autodiscover/autodiscover.xml /.well-known/mta-sts.txt\n\thandle @vraag {\n\t\treverse_proxy 127.0.0.1:3000\n\t}\n\thandle {\n\t\trespond 404\n\t}\n}\n`,
  };
}

const WACHTPAGINA = `<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="10"><title>Eigen Cloud</title><body style="font:18px/1.5 system-ui,sans-serif;max-width:30em;margin:20vh auto;padding:0 1.5em"><h1 style="font-size:1.4em">Je cloud is zo terug</h1><p>Hij start opnieuw op. Deze pagina probeert het vanzelf nog eens; je hoeft niets te doen.</p><p lang="en">Your cloud is starting up. This page tries again by itself.</p>`;

/**
 * Antwoordt de cloud op deze server niet, dan haalt Caddy het antwoord bij een andere dataserver. Alleen als hij de eigen cloud echt niet
 * kon bereiken: een fout die de cloud zelf geeft, en een verzoek dat halverwege afbrak, gaan nooit een tweede keer.
 * - Elke 5 seconden kijkt hij of de cloud nog bij is (`/healthz?klaar=1`, zie opstart.ts). Oudere versies kennen `klaar` niet en antwoorden gewoon.
 * - X-Eigen-Door houdt een lus tegen als geen van beide werkt. De console stuurt die ook mee, om één bepaalde server te bekijken.
 * - Het adres van de bezoeker komt mee, en telt alleen als het van de andere server komt.
 */
function opvang(domein: string, andere: string[]) {
  const kop = `\tservers {\n\t\ttrusted_proxies static ${andere.join(" ")}\n\t\ttrusted_proxies_strict\n\t}\n`;
  const app = `\treverse_proxy 127.0.0.1:3000 {
\t\theader_up X-Forwarded-For {client_ip}
\t\theader_up -X-Eigen-Door
\t\thealth_uri /healthz?klaar=1
\t\thealth_interval 5s
\t\thealth_timeout 5s
\t\thealth_fails 2
\t}
\thandle_errors {
\t\t@door {
\t\t\texpression \`{err.status_code} == 503 || {err.message}.contains("connection refused")\`
\t\t\tnot header X-Eigen-Door *
\t\t\tnot header X-Eigen-Bezoeker *
\t\t}
\t\thandle @door {
\t\t\treverse_proxy ${andere.map((ip) => `https://${ip}:443`).join(" ")} {
\t\t\t\theader_up Host {host}
\t\t\t\theader_up X-Eigen-Door 1
\t\t\t\tlb_policy first
\t\t\t\tlb_try_duration 3s
\t\t\t\tfail_duration 10s
\t\t\t\ttransport http {
\t\t\t\t\ttls_server_name cloud.${domein}
\t\t\t\t\tdial_timeout 5s
\t\t\t\t}
\t\t\t}
\t\t}
\t\thandle {
\t\t\theader Retry-After 5
\t\t\theader Cache-Control no-store
\t\t\theader Content-Type "text/html; charset=utf-8"
\t\t\trespond \`${WACHTPAGINA}\` 503
\t\t}
\t}
`;
  return { kop, app };
}

/** Tijdelijke download-links voor de images in je eigen opslag (als ze daar staan). */
export async function imageUrls(store: import("./stores.js").ObjectStore) {
  const out: { imageUrl?: string; caddyUrl?: string } = {};
  if (await store.head("images/eigen-cloud.tar.gz").catch(() => false)) out.imageUrl = store.presignGet("images/eigen-cloud.tar.gz", 7200);
  if (await store.head("images/eigen-caddy.tar.gz").catch(() => false)) out.caddyUrl = store.presignGet("images/eigen-caddy.tar.gz", 7200);
  return out;
}
