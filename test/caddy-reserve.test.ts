/** Certificaten met twee dataservers achter één naam, zonder DNS-koppeling: een vraag die verkeerd uitkomt, gaat door naar de andere. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { caddyfile } from "../src/cluster/cloudinit.js";

const cfg = (dns: unknown[] = []) => ({ domain: "mijn.voorbeeld.nl", dns }) as unknown as Parameters<typeof caddyfile>[0];

test("caddyfile: de certificaatvraag gaat één keer door naar de andere server", () => {
  const met = caddyfile(cfg(), ["192.0.2.7"])!;
  assert.match(met, /http:\/\/cloud\.mijn\.voorbeeld\.nl, http:\/\/mail\.mijn\.voorbeeld\.nl \{/);
  assert.match(met, /path \/\.well-known\/acme-challenge\/\*\n\t\tnot header X-Eigen-Door \*/);
  assert.match(met, /reverse_proxy 192\.0\.2\.7:80 \{\n\t\t\theader_up X-Eigen-Door 1/);
  assert.match(met, /disable_tlsalpn_challenge/);
  assert.ok(!caddyfile(cfg())!.includes("acme-challenge"), "met één server blijft alles zoals het was");
  assert.ok(!caddyfile(cfg([{ type: "hetzner", name: "h", token: "t" }]), ["192.0.2.7"])!.includes("acme-challenge"), "met DNS-sleutel niet nodig");
});

test("caddyfile: antwoordt de cloud op deze server niet, dan komt het antwoord van de andere", () => {
  for (const dns of [[], [{ type: "hetzner", name: "h", token: "t" }]]) {
    const met = caddyfile(cfg(dns), ["192.0.2.7", "192.0.2.9"])!;
    assert.match(met, /trusted_proxies static 192\.0\.2\.7 192\.0\.2\.9/);
    assert.match(met, /health_uri \/healthz\?klaar=1/);
    assert.match(met, /not header X-Eigen-Door \*/, "geen lus als geen van beide werkt");
    assert.match(met, /reverse_proxy https:\/\/192\.0\.2\.7:443 https:\/\/192\.0\.2\.9:443 \{/);
    assert.match(met, /tls_server_name cloud\.mijn\.voorbeeld\.nl/);
  }
  assert.doesNotMatch(caddyfile(cfg())!, /handle_errors|trusted_proxies/, "met één server valt er niets door te sturen");
});
