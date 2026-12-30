import type { FastifyInstance } from "fastify";
import { gaVerder } from "../druk.js";
import { requireOwner } from "../auth.js";
import { setSetting } from "../db.js";
import { AANBIEDERS, aanbieder } from "./aanbieders.js";
import { bron, bronnen, clearError, forget, friendly, hasLogin, isBusy, kickKopie, MAX_BRONNEN, newBron, probe, saveBronnen, saveToken, stand, type Bron } from "./kopie.js";
import { gmailConfig } from "../gmail/sync.js";
import { OWNER_ID } from "../users.js";
import { maakPostvak } from "../postvakken/routes.js";
import { postvakVoor } from "../postvakken/toegang.js";
import { APP_ID, microsoftAppId, pollLogin, startLogin } from "./microsoft.js";
import { kiesPeriode, periodeVan, type PeriodeVraag } from "./periode.js";
import { schatBron } from "./schatting.js";

const EMAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;
/** Google en Apple tonen een app-wachtwoord met spaties of streepjes; alleen de spaties tellen niet mee. */
const clean = (provider: string, p: string) => (["gmail", "yahoo", "fastmail", "icloud"].includes(provider) ? p.replace(/\s+/g, "") : p);

const view = (b: Bron) => {
  const s = stand(b.id);
  return {
    id: b.id, provider: b.provider, address: b.address, host: b.provider === "anders" ? b.host : undefined, on: b.on, days: b.days, since: b.since, periode: periodeVan(b), folder: b.folder, folders: b.folders, apart: !!b.postvak, once: !!b.once, login: hasLogin(b),
    status: { running: isBusy(b.id), imported: s.counts.imported, failed: s.counts.failed, lastRun: s.lastRun, lastOk: s.lastOk, error: s.error, finished: s.finished ?? null, loginAgain: !!s.loginAgain, progress: s.progress },
  };
};
const overview = () => ({
  // Gmail staat in dit scherm apart, omdat het ook een eigen koppeling heeft.
  providers: AANBIEDERS.filter((a) => a.id !== "gmail").map(({ host: _h, ...a }) => a),
  microsoftReady: !!microsoftAppId(),
  sources: bronnen().map(view),
});

/** Lopende inlogpogingen bij Microsoft; na een kwartier zijn ze vanzelf ongeldig. */
interface Login { deviceCode: string; clientId: string; address: string; source?: string; interval: number; next: number; expires: number; busy?: boolean }
const logins = new Map<string, Login>();

export function kopieRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  const bad = (error: string, code = 400) => Object.assign(new Error(error), { statusCode: code });
  const need = (id: string) => { const b = bron(id); if (!b) throw bad("Dit postvak staat er niet meer", 404); return b; };
  const newAddress = (raw: string) => {
    const address = raw.trim().toLowerCase();
    if (!EMAIL.test(address)) throw bad("Dat is geen geldig e-mailadres");
    if (bronnen().some((b) => b.address === address)) throw bad("Dit postvak staat er al bij");
    if (gmailConfig().mode === "naast" && gmailConfig().address === address) throw bad("Dit postvak is al gekoppeld bij Instellingen → Gmail");
    if (bronnen().length >= MAX_BRONNEN) throw bad(`Je kunt hooguit ${MAX_BRONNEN} postvakken kopiëren`);
    return address;
  };
  const attempt = async (b: Bron, token?: string) => { try { return await probe(b, token); } catch (e) { throw bad(friendly(e, b)); } };

  app.get("/api/mail-kopie", async () => overview());

  // Toevoegen begint nog niet met kopiëren: eerst kies je map en periode.
  app.post<{ Body: { provider: string; address: string; password: string; host?: string } }>("/api/mail-kopie", async (req) => {
    const a = aanbieder(req.body.provider);
    if (!a || a.login !== "wachtwoord") throw bad("Kies je aanbieder");
    const address = newAddress(req.body.address), host = a.host ?? (req.body.host ?? "").trim().toLowerCase();
    if (!HOST.test(host)) throw bad("Vul de naam van de mailserver in, bijvoorbeeld imap.aanbieder.nl");
    const password = clean(a.id, req.body.password);
    if (!password) throw bad("Vul het wachtwoord in");
    const b = await attempt(newBron(a.id, address, host, password));
    newAddress(address); // intussen niet al via een ander scherm toegevoegd
    saveBronnen([...bronnen(), b]);
    return { ...overview(), added: b.id };
  });

  app.patch<{ Params: { id: string }; Body: { on?: boolean; apart?: boolean; once?: boolean; members?: number[]; folder?: string; password?: string } & PeriodeVraag }>("/api/mail-kopie/:id", async (req) => {
    const { on, apart, once, members, days, periode, folder, password } = req.body;
    let b = need(req.params.id);
    kiesPeriode({ days, periode }, b); // klopt de periode niet, dan verandert er niets
    if (folder && !b.folders.includes(folder)) throw bad("Deze map bestaat niet");
    if (password) {
      if (aanbieder(b.provider)?.login !== "wachtwoord") throw bad("Bij Microsoft log je opnieuw in");
      b = await attempt({ ...b, password: clean(b.provider, password) });
    }
    if (on && !hasLogin(b)) throw bad(aanbieder(b.provider)?.login === "microsoft" ? "Log eerst opnieuw in bij Microsoft" : "Vul eerst het wachtwoord opnieuw in");
    const moves = apart !== undefined && apart !== !!b.postvak;
    const box = !moves ? b.postvak : apart ? (postvakVoor(b.address) ?? maakPostvak({ name: b.address.slice(0, 60), kind: "kopie", address: b.address, members: members?.length ? members : [OWNER_ID] })) : undefined;
    const change = (x: Bron): Bron => ({
      ...x, user: b.user, password: b.password, folders: b.folders, on: on ?? x.on, folder: folder ?? x.folder, once: once ?? x.once,
      ...(moves ? { postvak: box, was: x.postvak ?? OWNER_ID } : {}),
      ...kiesPeriode({ days, periode }, x),
    });
    need(b.id);
    saveBronnen(bronnen().map((x) => (x.id === b.id ? change(x) : x)));
    if (password || on) clearError(b.id);
    if (bron(b.id)?.on) void kickKopie([b.id]);
    return overview();
  });

  /** Hoeveel mail een andere periode of map oplevert, voordat je hem kiest. */
  app.post<{ Params: { id: string }; Body: PeriodeVraag & { folder?: string } }>("/api/mail-kopie/:id/schatting", async (req) => {
    const b = need(req.params.id), folder = req.body.folder ?? b.folder, { since } = kiesPeriode(req.body, b);
    if (folder && !b.folders.includes(folder)) throw bad("Deze map bestaat niet");
    try { return await schatBron(b, { since, folder }); } catch (e) { throw (e as { statusCode?: number }).statusCode ? e : bad(friendly(e, b)); }
  });

  // Alleen het kopiëren stopt; wat er al staat blijft staan.
  app.delete<{ Params: { id: string } }>("/api/mail-kopie/:id", async (req) => { need(req.params.id); forget(req.params.id); return overview(); });

  app.post<{ Params: { id: string }; Querystring: { wait?: string } }>("/api/mail-kopie/:id/nu", async (req) => {
    if (!need(req.params.id).on) throw bad("Het kopiëren staat uit");
    gaVerder(["mailkopie"]); // wie hier zelf om vraagt, wil niet dat het stil blijft staan
    const p = kickKopie([req.params.id]);
    if (req.query.wait) await p;
    return overview();
  });

  // ───────── Inloggen bij Microsoft ─────────

  app.post<{ Body: { address: string; appId?: string; source?: string } }>("/api/mail-kopie/microsoft", async (req) => {
    const { source, appId } = req.body;
    const address = source ? need(source).address : newAddress(req.body.address);
    if (appId?.trim() && !APP_ID.test(appId.trim())) throw bad("Dat is geen app-ID. Het ziet eruit als 1a2b3c4d-1234-1234-1234-1a2b3c4d5e6f.");
    const clientId = appId?.trim() || microsoftAppId();
    if (!clientId) throw bad("Vul eerst het app-ID van Microsoft in");
    let l;
    try { l = await startLogin(clientId); } catch (e) { throw bad((e as Error).message); }
    if (appId?.trim()) setSetting("mailkopie_microsoft_app", clientId);
    for (const [k, v] of logins) if (v.expires < Date.now()) logins.delete(k);
    const id = newBron("microsoft", address, "").id;
    logins.set(id, { deviceCode: l.deviceCode, clientId, address, source, interval: l.interval, next: Date.now() + l.interval * 1000, expires: l.expires });
    return { login: id, code: l.code, url: l.url, expires: l.expires };
  });

  /** Het scherm vraagt dit steeds opnieuw, tot je bij Microsoft klaar bent. */
  app.post<{ Params: { login: string } }>("/api/mail-kopie/microsoft/:login", async (req) => {
    const l = logins.get(req.params.login);
    if (!l || l.expires < Date.now()) { logins.delete(req.params.login); throw bad("De code is verlopen. Vraag een nieuwe aan.", 410); }
    if (l.busy || Date.now() < l.next) return { waiting: true };
    l.busy = true;
    try {
      const t = await pollLogin(l.clientId, l.deviceCode);
      if (t === "langzamer") l.interval += 5;
      l.next = Date.now() + l.interval * 1000;
      if (t === null || t === "langzamer") return { waiting: true };
      logins.delete(req.params.login); // een code werkt maar één keer
      const old = l.source ? need(l.source) : undefined;
      const b = await attempt(old ?? newBron("microsoft", newAddress(l.address), aanbieder("microsoft")!.host!), t.access);
      if (old) { need(old.id); saveBronnen(bronnen().map((x) => (x.id === old.id ? { ...x, folders: b.folders } : x))); }
      else { newAddress(l.address); saveBronnen([...bronnen(), b]); }
      saveToken(b.id, t);
      clearError(b.id);
      if (old?.on) void kickKopie([old.id]);
      return { ...overview(), added: b.id };
    } catch (e) {
      const m = e as Error & { statusCode?: number; loginAgain?: boolean };
      if (m.loginAgain) logins.delete(req.params.login);
      throw m.statusCode ? m : bad(m.message);
    } finally { l.busy = false; }
  });
}
