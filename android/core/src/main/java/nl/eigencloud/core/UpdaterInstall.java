package nl.eigencloud.core;

/**
 * De updater die cloud-init op elke server zet (letterlijk gelijk aan updaterInstall/updaterScript in
 * src/cluster/cloudinit.ts; FormatsGoldenTest bewaakt dat). Gegenereerd uit de TypeScript-versie.
 */
final class UpdaterInstall {
    private UpdaterInstall() {}

    private static final String TEMPLATE = "printf '%s\\n' '@@PREFIX@@' > /opt/eigen/update-allowed\n"
            + "cat > /opt/eigen/eigen-update.sh <<'UPDATER'\n"
            + "#!/bin/bash\n"
            + "# Eigen Cloud — server bijwerken naar een vaste versie, met automatisch terugzetten als hij niet gezond terugkomt.\n"
            + "set -uo pipefail\n"
            + "ROOT=\"${EIGEN_ROOT:-/opt/eigen}\"\n"
            + "REQ=\"$ROOT/data/update-request.json\"; RES=\"$ROOT/data/update-result.json\"; COMPOSE=\"$ROOT/docker-compose.yml\"\n"
            + "PORT=\"${CLUSTER_PORT:-7946}\"; HEALTH_SECONDS=\"${EIGEN_UPDATE_HEALTH_SECONDS:-300}\"\n"
            + "[ -f \"$REQ\" ] || exit 0\n"
            + "field() { python3 -c 'import json,sys; v=json.load(open(sys.argv[1])).get(sys.argv[2]); print(\"\" if v is None else v)' \"$REQ\" \"$1\"; }\n"
            + "ID=$(field id); APP=$(field app); CADDY=$(field caddy); VERSION=$(field version); SAVE_APP=$(field saveApp); SAVE_CADDY=$(field saveCaddy)\n"
            + "[ -n \"$ID\" ] || exit 0\n"
            + "if [ -f \"$RES\" ] && python3 -c 'import json,sys; sys.exit(0 if json.load(open(sys.argv[1])).get(\"id\")==sys.argv[2] else 1)' \"$RES\" \"$ID\"; then exit 0; fi\n"
            + "result() { # result <ok> <rolledBack> <saved> <bericht>\n"
            + "  python3 - \"$RES\" \"$ID\" \"$VERSION\" \"$1\" \"$2\" \"$3\" \"$4\" <<'PY'\n"
            + "import json, sys, time, os\n"
            + "f, i, v, ok, rb, saved, msg = sys.argv[1:8]\n"
            + "tmp = f + \".tmp\"\n"
            + "json.dump({\"id\": i, \"version\": v, \"ok\": ok == \"1\", \"rolledBack\": rb == \"1\", \"saved\": saved == \"1\", \"error\": msg or None, \"at\": int(time.time() * 1000)}, open(tmp, \"w\"))\n"
            + "os.replace(tmp, f)\n"
            + "PY\n"
            + "}\n"
            + "ALLOWED=$(head -n1 \"$ROOT/update-allowed\" 2>/dev/null)\n"
            + "valid() { [[ -n \"$ALLOWED\" && \"$1\" == \"$ALLOWED\"* && \"$1\" =~ ^[a-z0-9./:_-]+@sha256:[0-9a-f]{64}$ ]]; }\n"
            + "valid \"$APP\" || { result 0 0 0 \"app-image niet toegestaan: $APP\"; exit 0; }\n"
            + "HAS_CADDY=0; grep -q '# eigen-caddy$' \"$COMPOSE\" && HAS_CADDY=1\n"
            + "if [ \"$HAS_CADDY\" = 1 ]; then valid \"$CADDY\" || { result 0 0 0 \"caddy-image niet toegestaan: $CADDY\"; exit 0; }; fi\n"
            + "# Elke versie is een eigen image. Alles wat niet draait mag weg; zonder -a blijven ze staan en loopt de schijf vol.\n"
            + "docker image prune -af >/dev/null 2>&1 || true\n"
            + "docker pull -q \"$APP\" >/dev/null || { result 0 0 0 \"downloaden van $APP mislukt\"; exit 0; }\n"
            + "if [ \"$HAS_CADDY\" = 1 ]; then docker pull -q \"$CADDY\" >/dev/null || { result 0 0 0 \"downloaden van $CADDY mislukt\"; exit 0; }; fi\n"
            + "cp \"$COMPOSE\" \"$COMPOSE.prev\"\n"
            + "sed -i -E \"s|^(    image: ).*(  # eigen-app)$|\\1$APP\\2|\" \"$COMPOSE\"\n"
            + "[ \"$HAS_CADDY\" = 1 ] && sed -i -E \"s|^(    image: ).*(  # eigen-caddy)$|\\1$CADDY\\2|\" \"$COMPOSE\"\n"
            + "(cd \"$ROOT\" && docker compose up -d) >/dev/null 2>&1\n"
            + "HEALTH_URL=\"${HEALTH_URL:-http://127.0.0.1:$PORT/cluster/health}\"; CADDY_HEALTH_URL=\"${CADDY_HEALTH_URL-http://127.0.0.1:3000/healthz}\"\n"
            + "healthy() {\n"
            + "  local body\n"
            + "  body=$(curl -fsS --max-time 3 \"$HEALTH_URL\" 2>/dev/null) || return 1\n"
            + "  python3 -c 'import json,sys; sys.exit(0 if json.loads(sys.argv[1]).get(\"version\")==sys.argv[2] else 1)' \"$body\" \"$VERSION\" || return 1\n"
            + "  if [ \"$HAS_CADDY\" = 1 ] && [ -n \"$CADDY_HEALTH_URL\" ]; then curl -fsS --max-time 3 \"$CADDY_HEALTH_URL\" >/dev/null 2>&1 || return 1; fi\n"
            + "}\n"
            + "ok=0\n"
            + "for _ in $(seq 1 $((HEALTH_SECONDS / 3))); do if healthy; then ok=1; break; fi; sleep 3; done\n"
            + "if [ \"$ok\" != 1 ]; then\n"
            + "  cp \"$COMPOSE.prev\" \"$COMPOSE\"\n"
            + "  (cd \"$ROOT\" && docker compose up -d) >/dev/null 2>&1\n"
            + "  result 0 1 0 \"nieuwe versie kwam niet gezond op; vorige versie teruggezet\"\n"
            + "  exit 0\n"
            + "fi\n"
            + "saved=0\n"
            + "if [ -n \"$SAVE_APP\" ]; then\n"
            + "  # Kopie in je eigen opslag: nieuwe servers kunnen dan ook zonder de registry starten.\n"
            + "  T=$(mktemp -d)\n"
            + "  if docker tag \"$APP\" \"eigen-cloud:$VERSION\" && docker save \"eigen-cloud:$VERSION\" | gzip -1 > \"$T/app.tgz\" && curl -fsS -X PUT -T \"$T/app.tgz\" \"$SAVE_APP\" >/dev/null; then saved=1; fi\n"
            + "  if [ \"$saved\" = 1 ] && [ -n \"$SAVE_CADDY\" ] && [ \"$HAS_CADDY\" = 1 ]; then\n"
            + "    { docker tag \"$CADDY\" \"eigen-caddy:$VERSION\" && docker save \"eigen-caddy:$VERSION\" | gzip -1 > \"$T/caddy.tgz\" && curl -fsS -X PUT -T \"$T/caddy.tgz\" \"$SAVE_CADDY\" >/dev/null; } || saved=0\n"
            + "  fi\n"
            + "  rm -rf \"$T\"\n"
            + "fi\n"
            + "result 1 0 \"$saved\" \"\"\n"
            + "docker image prune -af >/dev/null 2>&1 || true\n"
            + "UPDATER\n"
            + "chmod 700 /opt/eigen/eigen-update.sh\n"
            + "echo 'CLUSTER_PORT=65431' > /opt/eigen/update.env\n"
            + "cat > /etc/systemd/system/eigen-update.path <<'EOF'\n"
            + "[Path]\n"
            + "PathModified=/opt/eigen/data/update-request.json\n"
            + "[Install]\n"
            + "WantedBy=multi-user.target\n"
            + "EOF\n"
            + "cat > /etc/systemd/system/eigen-update.service <<'EOF'\n"
            + "[Unit]\n"
            + "Description=Eigen Cloud bijwerken\n"
            + "[Service]\n"
            + "Type=oneshot\n"
            + "EnvironmentFile=/opt/eigen/update.env\n"
            + "ExecStart=/opt/eigen/eigen-update.sh\n"
            + "EOF\n"
            + "systemctl daemon-reload && systemctl enable --now eigen-update.path\n"
            + "echo '{\"v\":" + HostLock.LEVEL + ",\"slot\":'\"${SLOT:-false}\"'}' > /opt/eigen/data/updater.json";

    /** Alleen het updatescript (updaterScript in cloudinit.ts), ook gebruikt op de server van een Dienst. */
    static String script() {
        int a = TEMPLATE.indexOf("<<'UPDATER'\n") + "<<'UPDATER'\n".length();
        return TEMPLATE.substring(a, TEMPLATE.indexOf("\nUPDATER\n", a));
    }

    /** Het installatiestuk voor de user-data (prefix = toegestane registry-map, bijv. "ghcr.io/renevanes/"). */
    static String text(String prefix, String clusterPort) {
        return TEMPLATE.replace("@@PREFIX@@", prefix).replace("CLUSTER_PORT=65431", "CLUSTER_PORT=" + clusterPort);
    }
}
