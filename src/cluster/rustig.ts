/**
 * De rustige lijn voor klanten: hun cloud neemt een versie pas als die een week goed draait (scripts/rustig.py, BROKER.md).
 * Los van updates.ts, omdat ook de console dit gebruikt en die de instellingen van een draaiende cloud niet mag laden.
 */
import { huurt } from "./huurt.js";
import type { ClusterService } from "./service.js";

export function parseRef(ref: string) {
  const m = /^([a-z0-9.-]+\.[a-z]{2,}(?::\d+)?)\/([a-z0-9._/-]+?)(?::([A-Za-z0-9._-]+))?(?:@(sha256:[0-9a-f]{64}))?$/.exec(ref);
  if (!m) return null;
  return { registry: m[1], repo: m[2], tag: m[3] ?? "latest", digest: m[4] ?? null };
}

/** De naam in de registry van de versie die al een week goed draait. */
export const RUSTIG = "rustig";
/** Een cloud die bij een aanbieder hoort, wacht tot een versie een week goed draait. */
export const rustigeLijn = (svc: ClusterService) => huurt(svc.getSetting("dienst_report"));

/** De images voor de eerste server van een nieuwe klant. Bij een bestaande cloud niet: die kan al een nieuwere versie draaien. */
export function rustigeImages(image: { ref?: string; caddyRef?: string }, settings?: Record<string, string>) {
  const app = parseRef(image.ref ?? ""), caddy = parseRef(image.caddyRef ?? "");
  if (!huurt(settings?.dienst_report) || !app || !caddy) return {};
  return { appImage: `${app.registry}/${app.repo}:${RUSTIG}`, caddyImage: `${caddy.registry}/${caddy.repo}:${RUSTIG}` };
}
