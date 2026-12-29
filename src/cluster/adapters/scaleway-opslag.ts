/**
 * Een opslagplaats bij Scaleway met alles eromheen: een eigen project, een toepassing die alleen daar iets mag, en een sleutel daarvoor. De sterke
 * sleutel van de eigenaar maakt het en wordt niet bewaard. Een back-up mag met de nieuwe sleutel gelezen en aangevuld worden, niet gewist: wie op een
 * server inbreekt, kan hem dus niet weggooien. In een werkopslag moet je cloud wel kunnen wissen; daarom kan die sleutel niet bij de back-ups.
 */
import { scw, scwKeys, scwProject } from "./scaleway-api.js";
import type { OpslagMaken } from "./types.js";

const q = encodeURIComponent;
const SOORT = {
  backup: { naam: "eigen-cloud-kopie", over: "Back-up van je eigen cloud", beleid: "Alleen lezen en toevoegen, niet verwijderen", rechten: ["ObjectStorageReadOnly", "ObjectStorageObjectsWrite"] },
  replica: { naam: "eigen-cloud-werk", over: "Werkopslag van je eigen cloud", beleid: "Alleen de werkopslag, niet de back-ups", rechten: ["ObjectStorageFullAccess"] },
};

/** Een nieuwe sleutel voor de toepassing `naam`, die alleen `rechten` heeft in dit ene project. Wat er al is, wordt gebruikt; `regel` is de naam daarvan. */
export async function beperkteSleutel(geheim: string, org: string, x: { naam: string; regel: string; over: string; beleid: string; rechten: string[]; project: string }) {
  const apps = await scw("GET", `/iam/v1alpha1/applications?organization_id=${q(org)}&name=${q(x.naam)}`, geheim);
  const app: string = (apps?.applications ?? []).find((a: { name: string }) => a.name === x.naam)?.id
    ?? (await scw("POST", "/iam/v1alpha1/applications", geheim, { name: x.naam, organization_id: org, description: x.over })).id;
  const beleid = await scw("GET", `/iam/v1alpha1/policies?organization_id=${q(org)}&application_ids=${q(app)}`, geheim);
  if (!(beleid?.policies ?? []).some((p: { application_id?: string; name?: string }) => p.application_id === app && p.name === x.regel)) {
    await scw("POST", "/iam/v1alpha1/policies", geheim, { name: x.regel, organization_id: org, application_id: app, description: x.beleid, rules: [{ permission_set_names: x.rechten, project_ids: [x.project] }] });
  }
  const k = await scw("POST", "/iam/v1alpha1/api-keys", geheim, { application_id: app, default_project_id: x.project, description: x.over });
  return { app, accessKey: k.access_key as string, secretKey: k.secret_key as string };
}

export const scalewayMaakt: OpslagMaken = {
  velden: [
    { key: "accessKey", label: "Toegangssleutel", help: "Bij Scaleway heet dit Access key." },
    { key: "secretKey", label: "Geheime sleutel", secret: true, help: "Bij Scaleway heet dit Secret key." },
  ],
  async maak(velden, w) {
    const eigen = scwKeys(velden), geheim = eigen.secretKey, s = SOORT[w.doel];
    try {
      const org = (await scw("GET", `/account/v3/projects/${q(await scwProject(eigen.accessKey, geheim))}`, geheim))?.organization_id as string;
      const lijst = await scw("GET", `/account/v3/projects?organization_id=${q(org)}&name=${q(s.naam)}`, geheim);
      const project: string | undefined = (lijst?.projects ?? []).find((p: { name: string }) => p.name === s.naam)?.id
        ?? (await scw("POST", "/account/v3/projects", geheim, { name: s.naam, organization_id: org, description: s.over })).id;
      if (!project) throw new Error("Scaleway gaf geen project terug. Er is niets gekoppeld.");
      const { accessKey, secretKey } = await beperkteSleutel(geheim, org, { ...s, project, regel: `${s.naam}-${project}` }); // haalde je het project ooit weg, dan hoort er een nieuwe regel bij het nieuwe
      // Met @ erachter werkt een sleutel in een ander project dan zijn eigen (scaleway.com/en/docs/iam/api-cli/using-api-key-object-storage).
      const beheer = w.doel === "backup" ? { accessKey: `${eigen.accessKey}@${project}`, secretKey: geheim } : undefined;
      return { endpoint: w.plek.endpoint, region: w.plek.id, accessKey, secretKey, beheer };
    } catch (e) {
      if ((e as { status?: number }).status === 403) throw new Error("Deze sleutel mag bij Scaleway geen project en geen eigen sleutel maken. Maak hem voor jezelf en niet voor een toepassing. Er is niets gekoppeld.");
      throw e;
    }
  },
  async eigenaar(velden, sleutel) {
    const eigen = scwKeys(velden), [kort, vast] = sleutel.split("@");
    // De back-up staat in het project van de sleutel van je cloud. Kent Scaleway die niet meer, dan staat hij waarschijnlijk in dat van jezelf.
    const project = vast ?? await scw("GET", `/iam/v1alpha1/api-keys/${q(kort)}`, eigen.secretKey).then((k) => k?.default_project_id as string | undefined, (e: { status?: number }) => { if (e.status === 403 || e.status === 404) return undefined; throw e; });
    return { accessKey: project ? `${eigen.accessKey}@${project}` : eigen.accessKey, secretKey: eigen.secretKey };
  },
};
