package nl.eigencloud.core;

import java.security.SecureRandom;

/**
 * De versleutelde map op een server waarvan de aanbieder de schijf niet versleutelt: schijfslot() in src/cluster/cloudinit.ts
 * (FormatsGoldenTest bewaakt dat het hetzelfde is). TEXT is gegenereerd uit de TypeScript-versie.
 */
final class Schijfslot {
    private Schijfslot() {}

    /** Een sleutel voor de versleutelde map op een dataserver (adapters/slot.ts). */
    static String sleutel() {
        byte[] b = new byte[32];
        new SecureRandom().nextBytes(b);
        return Bytes.hex(b);
    }

    /** Hetzner en OVHcloud: de sleutel als laatste regel in het opstartscript (metSleutel in adapters/slot.ts). */
    static String metSleutel(String script) { return script.contains("eigen-slot maak") ? script + "\n# eigen-slot " + sleutel() + "\n" : script; }

    static final String TEXT =
            "cat > /usr/local/sbin/eigen-slot <<'SLOT'\n"
            + "#!/bin/bash\n"
            + "# Eigen Cloud: maakt de versleutelde map open. \"eigen-slot maak\" zet het slot er één keer op.\n"
            + "set -uo pipefail\n"
            + "MAP=\"${EIGEN_SLOT_MAP:-/opt/eigen}\"; BRON=\"${EIGEN_SLOT_BRON:-/etc/eigen-slot.url}\"\n"
            + "URLS=\"${EIGEN_SLOT_URL:-http://169.254.42.42/user_data/eigen-slot http://169.254.169.254/hetzner/v1/userdata http://169.254.169.254/openstack/latest/user_data}\"\n"
            + "if [ \"${1:-}\" = opruimen ]; then # de kopieën van cloud-init, met de sleutel erin\n"
            + "  C=\"${EIGEN_SLOT_CLOUDINIT:-}\"\n"
            + "  touch \"$C/etc/cloud/cloud-init.disabled\" || exit 1 # eerst uit: vindt cloud-init zijn map leeg terug, dan richt hij de server opnieuw in\n"
            + "  find \"$C/var/lib/cloud/instances/\" -type f -exec shred -u {} +\n"
            + "  rm -rf \"$C/var/lib/cloud/instances\" \"$C/var/lib/cloud/instance\" \"$C\"/run/cloud-init/instance-data*.json\n"
            + "  sync; [ -n \"$C\" ] || fstrim / || true\n"
            + "  exit 0\n"
            + "fi\n"
            + "K=$(mktemp /run/eigen-slot.XXXXXX) || exit 1; trap 'rm -f \"$K\"' EXIT\n"
            + "haal() { # de aanbieder geeft hem alleen aan een poort onder 1024, dus alleen aan root\n"
            + "  local h; h=$(curl -fsS --connect-timeout 3 --max-time 5 --local-port 700-1000 \"$1\" 2>/dev/null) || return 1\n"
            + "  h=$(sed -nE 's/^(# eigen-slot )?([0-9a-f]{64})$/\\2/p' <<<\"$h\" | tail -n 1)\n"
            + "  [ -n \"$h\" ] && printf '%b' \"$(sed 's/../\\\\x&/g' <<<\"$h\")\" > \"$K\"\n"
            + "}\n"
            + "sleutel() { # de eerste keer kijken wie hem heeft; daarna weten we het\n"
            + "  local u; for u in $([ -s \"$BRON\" ] && cat \"$BRON\" || echo \"$URLS\"); do haal \"$u\" && { [ -s \"$BRON\" ] || echo \"$u\" > \"$BRON\"; return 0; }; done\n"
            + "  return 1\n"
            + "}\n"
            + "# Niet met \"| grep -q\": stopt grep eerder, dan breekt pipefail een goed antwoord af.\n"
            + "open() { [[ \"$(fscrypt status \"$MAP\" 2>/dev/null)\" == *\"Unlocked: Yes\"* ]]; }\n"
            + "if [ \"${1:-}\" = maak ]; then\n"
            + "  for i in 1 2 3; do sleutel && break; [ \"$i\" = 3 ] && exit 1; sleep 2; done\n"
            + "  mkdir -p \"$MAP\" && FS=$(findmnt -no TARGET -T \"$MAP\") && DEV=$(findmnt -no SOURCE -T \"$MAP\") && [ \"$(findmnt -no FSTYPE -T \"$MAP\")\" = ext4 ] || exit 1\n"
            + "  command -v fscrypt >/dev/null || apt-get install -y fscrypt || exit 1\n"
            + "  tune2fs -O encrypt \"$DEV\" || exit 1\n"
            + "  [ -f /etc/fscrypt.conf ] || fscrypt setup --quiet </dev/null || exit 1\n"
            + "  [ -d \"$FS/.fscrypt\" ] || fscrypt setup \"$FS\" --quiet </dev/null || exit 1\n"
            + "  fscrypt encrypt \"$MAP\" --quiet --source=raw_key --name=eigen --key=\"$K\" </dev/null && open\n"
            + "  exit\n"
            + "fi\n"
            + "until open; do sleutel && fscrypt unlock \"$MAP\" --quiet --key=\"$K\" </dev/null; open || sleep 5; done\n"
            + "systemctl try-restart --no-block eigen-update.path 2>/dev/null || true\n"
            + "SLOT\n"
            + "chmod 700 /usr/local/sbin/eigen-slot\n"
            + "SLOT=false\n"
            + "if /usr/local/sbin/eigen-slot maak; then\n"
            + "  SLOT=true\n"
            + "  cat > /etc/systemd/system/eigen-slot.service <<'EOF'\n"
            + "[Unit]\n"
            + "Description=Eigen Cloud: versleutelde map openen\n"
            + "Wants=network-online.target\n"
            + "After=network-online.target\n"
            + "Before=docker.service\n"
            + "[Service]\n"
            + "Type=oneshot\n"
            + "RemainAfterExit=yes\n"
            + "TimeoutStartSec=infinity\n"
            + "ExecStart=/usr/local/sbin/eigen-slot\n"
            + "[Install]\n"
            + "WantedBy=multi-user.target\n"
            + "EOF\n"
            + "  mkdir -p /etc/systemd/system/docker.service.d\n"
            + "  printf '[Unit]\\nRequires=eigen-slot.service\\nAfter=eigen-slot.service\\n' > /etc/systemd/system/docker.service.d/eigen-slot.conf\n"
            + "  systemctl daemon-reload && systemctl enable --now eigen-slot.service\n"
            + "  if grep -q 'user.\\?data$' /etc/eigen-slot.url; then\n"
            + "    cat > /etc/systemd/system/eigen-slot-opruimen.service <<'EOF'\n"
            + "[Unit]\n"
            + "Description=Eigen Cloud: sleutel uit de kopie van het opstartscript halen\n"
            + "After=cloud-final.service\n"
            + "[Service]\n"
            + "Type=oneshot\n"
            + "ExecStart=/usr/local/sbin/eigen-slot opruimen\n"
            + "[Install]\n"
            + "WantedBy=cloud-init.target\n"
            + "EOF\n"
            + "    systemctl daemon-reload && systemctl enable eigen-slot-opruimen.service && systemctl start --no-block eigen-slot-opruimen.service\n"
            + "  fi\n"
            + "fi";
}
