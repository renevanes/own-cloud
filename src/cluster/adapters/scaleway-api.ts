/** De API van Scaleway met de sleutel van de eigenaar: project, sleutels en rechten. Zonder bestanden of instellingen, zodat het ook op de telefoon draait. */

/** Basisadres van de Scaleway-API (in tests een nepserver via EIGEN_SCW_API). */
export const scwApi = () => (process.env.EIGEN_SCW_API ?? "https://api.scaleway.com").replace(/\/$/, "");

/** Verzoek aan de Scaleway-API met een geheime sleutel; fouten als Nederlandse melding (met `status`). Ook voor aanbieder worden. */
export async function scw(method: string, pathname: string, secretKey: string, body?: unknown) {
  let r: Response;
  try {
    r = await fetch(`${scwApi()}${pathname}`, { method, headers: { "x-auth-token": secretKey, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    throw new Error(`Scaleway is niet bereikbaar (${(e as Error).message})`);
  }
  const t = await r.text();
  let j: unknown;
  try { j = t ? JSON.parse(t) : null; } catch { j = { error: t.slice(0, 200) }; }
  if (r.status === 401) throw Object.assign(new Error("Scaleway accepteert deze sleutel niet. Kopieer de geheime sleutel opnieuw (hij wordt maar één keer getoond)."), { status: 401 });
  if (r.status === 403) throw Object.assign(new Error(`Deze sleutel mag dit niet bij Scaleway (${String((j as { message?: string })?.message ?? "geen toegang")})`), { status: 403 });
  if (!r.ok) throw Object.assign(new Error(`Scaleway antwoordt ${r.status}: ${String((j as { message?: string })?.message ?? JSON.stringify(j)).slice(0, 160)}`), { status: r.status });
  return j as any;
}

/** Sleutels uit wat de gebruiker plakte: spaties en aanhalingstekens eraf, en de vorm controleren. */
export function scwKeys(b: { accessKey?: string; secretKey?: string }) {
  const clean = (v?: string) => (v ?? "").trim().replace(/^["']|["']$/g, "").replace(/\s+/g, "");
  const accessKey = clean(b.accessKey).toUpperCase(), secretKey = clean(b.secretKey).toLowerCase();
  if (!/^SCW[A-Z0-9]{17}$/.test(accessKey)) throw new Error("De toegangssleutel begint met SCW en heeft 20 tekens");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(secretKey)) throw new Error("De geheime sleutel ziet eruit als 8-4-4-4-12 tekens met streepjes");
  return { accessKey, secretKey };
}

/** Het project waar de sleutel bij hoort (het standaardproject van de sleutel). */
export async function scwProject(accessKey: string, secretKey: string, projectId?: string) {
  if (projectId && /^[0-9a-f-]{36}$/.test(projectId.trim())) return projectId.trim();
  const k = await scw("GET", `/iam/v1alpha1/api-keys/${encodeURIComponent(accessKey)}`, secretKey).catch((e) => {
    if ((e as { status?: number }).status === 403 || (e as { status?: number }).status === 404) throw new Error("Kon het project van deze sleutel niet opzoeken. Maak de sleutel aan voor jezelf (niet voor een applicatie), of vul het project-ID in.");
    throw e;
  });
  if (k?.secret_key && k.secret_key !== secretKey) throw new Error("Deze geheime sleutel hoort niet bij deze toegangssleutel");
  const id = k?.default_project_id as string | undefined;
  if (!id) throw new Error("Deze sleutel heeft geen standaardproject. Vul het project-ID in (Scaleway-console → Project → Instellingen).");
  return id;
}
