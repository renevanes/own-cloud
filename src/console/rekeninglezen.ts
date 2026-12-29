/**
 * 'verbruik-lezen': laat je cloud bij Scaleway zien wat je verbruikt (src/cluster/verbruik.ts). De sleutel van je cloud mag alleen servers
 * en schijven maken (reserve.ts). Hier komt een los beleid naast met alleen BillingReadOnly: lezen, niets betalen of wijzigen. Dat recht
 * bestaat bij Scaleway alleen voor de hele organisatie (scaleway.com/en/docs/iam/reference-content/permission-sets). Het oude beleid
 * blijft zoals het is, en dit beleid weghalen bij Scaleway zet het weer uit.
 *
 * Het logboek van deze actie is openbaar: geen bedragen.
 */
import { sleep } from "../cluster/adapters/http.js";
import { good, look } from "../cluster/adapters/check.js";
import { scwApi } from "../cluster/adapters/scaleway-api.js";
import { scw } from "./extras.js";

export const VERBRUIK = "eigen-cloud-verbruik";
const q = encodeURIComponent;

/** Het beleid bij deze toepassing zetten, als het er nog niet is. */
export async function zetVerbruikBeleid(geheim: string, org: string, app: string) {
  const al = await scw("GET", `/iam/v1alpha1/policies?organization_id=${q(org)}&application_ids=${q(app)}`, geheim);
  if ((al?.policies ?? []).some((x: { application_id?: string; name?: string }) => x.application_id === app && x.name === VERBRUIK)) return;
  await scw("POST", "/iam/v1alpha1/policies", geheim, { name: VERBRUIK, organization_id: org, application_id: app, description: "Alleen verbruik en facturen lezen", rules: [{ permission_set_names: ["BillingReadOnly"], organization_id: org }] });
}

/** `cloud`: de sleutel waar je cloud zelf mee werkt. We kijken met die sleutel na of het echt mag. */
export async function laatVerbruikLezen(x: { geheim: string; project: string; cloud: string | undefined; app: string; log: (s: string) => void; wachtMs: number }) {
  if (!x.cloud) throw new Error("Je cloud heeft nog geen sleutel van Scaleway. Kies eerst 'reserve-upcloud' of 'reserve'; er is niets veranderd.");
  const mag = () => look(`${scwApi()}/billing/v2beta1/consumptions?project_id=${q(x.project)}&billing_period=${new Date().toISOString().slice(0, 7)}&page_size=1`, { "x-auth-token": x.cloud! }).then((r) => good(r.status));
  if (await mag()) return x.log("✓ Je cloud mag je verbruik bij Scaleway al lezen; er is niets veranderd");
  const org = (await scw("GET", `/account/v3/projects/${q(x.project)}`, x.geheim))?.organization_id as string;
  const app = ((await scw("GET", `/iam/v1alpha1/applications?organization_id=${q(org)}&name=${q(x.app)}`, x.geheim))?.applications ?? []).find((a: { name: string }) => a.name === x.app)?.id as string | undefined;
  if (!app) throw new Error("De sleutel van je cloud hoort niet bij een eigen toepassing bij Scaleway; er is niets veranderd.");
  await zetVerbruikBeleid(x.geheim, org, app);
  for (let i = 0; !(await mag()); i++) {
    if (i >= 24) throw new Error("Het recht staat erbij, maar Scaleway laat je verbruik nog niet zien. Meestal komt dat vanzelf goed.");
    await sleep(x.wachtMs);
  }
  x.log("✓ Je cloud mag je verbruik bij Scaleway nu lezen, en verder niets extra. Binnen een uur staat het bij Kosten");
}
