/**
 * Een eigen account bij UpCloud voor de servers van je cloud (developers.upcloud.com/1.3/3-accounts, subaccounts). Het kan bij servers, schijven en netwerken, en
 * niet bij de opslag met je back-ups. Een token van je hoofdaccount kan overal bij; dat hoeft dan niet meer op je servers te staan.
 *
 * UpCloud zegt niet vooraf wat een account mag. Daarom proberen we het: ziet het nieuwe account je servers en geen opslag, dan is het goed, en anders gaat het weg.
 */
import crypto from "node:crypto";
import { api, sleep } from "./http.js";
import type { BeperktAccount } from "./types.js";
import { upcAuth, upcBase } from "./upcloud-api.js";

const kop = (f: Record<string, string>) => ({ authorization: upcAuth(f), "content-type": "application/json" });
/** Aan de naam is te zien voor welke cloud het is; het laatste stuk is elke keer anders. */
const begin = (cluster: string) => `eigencloud${crypto.createHash("sha256").update(cluster).digest("hex").slice(0, 8)}`;

/** Logt je cloud in met zo'n eigen account? */
export const isServerAccount = (f: Record<string, string>) => !f.token && /^eigencloud[0-9a-f]{14}$/.test(f.username ?? "");

export async function serverAccount(velden: Record<string, string>, cluster: string, wachtMs = 5000): Promise<BeperktAccount> {
  const base = upcBase(velden), h = kop(velden), lees = async (pad: string, f = velden) => (await api(`${base}${pad}`, { headers: kop(f) })).json;
  const lijst = async (f: Record<string, string>) => ((await lees("/server", f))?.servers?.server ?? []).map((s: { uuid: string }) => s.uuid).sort() as string[];
  const weg = (naam: string) => api(`${base}/account/sub/${encodeURIComponent(naam)}`, { method: "DELETE", headers: h, okStatus: [404] }).then(() => {});
  try {
    const hoofd = (await lees("/account"))?.account?.username as string, d = (await lees(`/account/details/${encodeURIComponent(hoofd)}`))?.account ?? {};
    const username = `${begin(cluster)}${crypto.randomBytes(3).toString("hex")}`, password = `Aa1${crypto.randomBytes(24).toString("base64url")}`, nieuw = { username, password };
    await api(`${base}/account/sub`, { method: "POST", headers: h, body: JSON.stringify({ sub_account: {
      username, password, first_name: "Eigen", last_name: "Cloud", email: d.email, phone: d.phone, currency: d.currency ?? "EUR", language: d.language ?? "en", timezone: d.timezone ?? "Europe/Amsterdam",
      allow_api: "yes", allow_gui: "no", roles: { role: ["technical"] },
      server_access: { server: [{ uuid: "*", storage: "yes" }] }, storage_access: { storage: ["*"] }, network_access: { network: ["*"] }, tag_access: { tag: [] },
      ip_filters: { ip_filter: [] }, // zonder weigert UpCloud het; leeg is overal vandaan
    } }) });
    try {
      // Een nieuw account werkt soms pas na even wachten.
      const moet = JSON.stringify(await lijst(velden));
      for (let i = 1; JSON.stringify(await lijst(nieuw).catch(() => null)) !== moet; i++) { if (i >= 24) throw new Error("Het nieuwe account ziet je servers bij UpCloud niet. Er is niets veranderd."); await sleep(wachtMs); }
      const opslag = await api(`${base}/object-storage-2?limit=100`, { headers: kop(nieuw), okStatus: [401, 403, 404] });
      if (opslag.status < 400 && (!Array.isArray(opslag.json) || opslag.json.length)) throw new Error("Het nieuwe account kan bij UpCloud toch bij je opslag. Er is niets veranderd.");
    } catch (e) { await weg(username).catch(() => {}); throw e; }
    return { velden: nieuw, terug: () => weg(username), klaar: async () => {
      const er = ((await lees("/account/list"))?.accounts?.account ?? []) as { username: string }[];
      for (const x of er) if (x.username.startsWith(begin(cluster)) && x.username !== username) await weg(x.username);
    } };
  } catch (e) {
    if (/ → 40[13] /.test((e as Error).message)) throw new Error("UpCloud weigert deze sleutel hiervoor. Vul een token in van je hoofdaccount. Er is niets veranderd.");
    throw e;
  }
}
