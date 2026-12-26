/** Bij "status" met een leessleutel: hoe elke server ervoor staat en wat er gebeurde. Alleen lezen; scripts/mijn-cloud.ts versleutelt het. */
type Vraag = (ip: string, host: string, pad: string, body?: unknown, token?: string) => Promise<{ status: number; json: any }>;

export async function standVoorEigenaar(vraag: Vraag, ip: string, host: string, wachtwoord: string, nu = Date.now()): Promise<string[]> {
  const token = (await vraag(ip, host, "/api/login", { password: wachtwoord }).catch(() => null))?.json?.token as string | undefined;
  if (!token) return ["Inloggen met CLOUD_WACHTWOORD lukt niet; de stand is niet te lezen"];
  try {
    const lees = async (pad: string) => (await vraag(ip, host, pad, undefined, token).catch(() => null))?.json;
    const s = await lees("/api/cluster/status"), h = await lees("/api/health?fresh=1"), tijd = (ts: number) => new Date(ts).toISOString().slice(5, 19);
    return [
      `nu ${tijd(nu)}, stand ${s?.lastSeq}, ronde ${s?.term}`,
      ...(s?.nodes ?? []).filter((n: any) => n.status !== "removed").map((n: any) => `${n.place} ${n.id}: ${n.status}${n.isLeader ? ", leidt" : ""}, versie ${s.update?.nodes?.[n.id]?.version ?? "?"}, contact ${n.lastContact ? `${Math.round((nu - n.lastContact) / 1000)} s geleden` : "nog niet"}, achter ${n.lag ?? "?"}`),
      ...(s?.stores ?? []).map((x: any) => `opslag ${x.name}: ${x.uploadedSeq == null ? "?" : s.lastSeq - x.uploadedSeq} achter`),
      ...(h?.checks ?? []).filter((c: any) => c.status === "fail" || c.status === "warn").map((c: any) => `${c.status} ${c.id}: ${c.title}. ${c.detail}`),
      ...(s?.jobs ?? []).slice(0, 8).map((j: any) => `taak ${tijd(j.created)}-${tijd(j.updated)} ${j.type} ${j.status}${j.error ? ` ${j.error}` : ""}`),
      ...(s?.events ?? []).map((e: any) => `${tijd(e.ts)} ${e.level === "info" ? "" : `${e.level} `}${e.message}`),
    ];
  } finally { await vraag(ip, host, "/api/logout", {}, token).catch(() => {}); }
}
