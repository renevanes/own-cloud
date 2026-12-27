/** Een nagebootst Outlook-account (Microsoft Graph): agenda's, contacten en To Do, naast de nagebootste OneDrive. Let op dezelfde dingen als de echte: wat je mag, bladen, en dat een reeks zijn uitzonderingen alleen los geeft. */
import type { Afspraak } from "../../src/bijhouden/microsoft.js";
import { nepOneDrive, type Erbij } from "./onedrive.js";

type Ding = Record<string, unknown> & { id: string };
type Bewaard = Afspraak & { lastModifiedDateTime: string; changeKey: string };
const DAG = 864e5, GEEN = "MailboxNotEnabledForRESTAPI";
export async function nepOutlook(blad = 2) {
  let n = 0, klok = Date.parse("2026-01-01T00:00:00Z"); const tik = () => new Date((klok += 60_000)).toISOString(), nr = (soort: string) => `AAMk${soort}${++n}=`;
  const s = { agendas: [] as Ding[], afspraken: new Map<string, Bewaard[]>(), mappen: [] as Ding[], mensen: new Map<string, Ding[]>([["", []]]), fotos: new Map<string, Buffer>(), lijsten: [] as Ding[], taken: new Map<string, { log: string[]; er: Map<string, Ding> }>(), anders: 0, vragen: [] as string[],
    /** druk = 429, geenAgenda, geenTaken = dat heeft dit account niet, verlopen = 410 op de plek waar we waren, telt = $count kan niet */ storing: "" as "" | "druk" | "geenAgenda" | "geenTaken" | "verlopen" | "telt" };
  const erbij: Erbij = (u, req, rechten, geef, res) => {
    const m = /^\/v1\.0\/me\/(calendars?|contacts|contactFolders|todo)(?:\/(.*))?$/.exec(u.pathname); if (!m) return false;
    const soort = m[1], rest = (m[2] ?? "").split("/").filter(Boolean).map(decodeURIComponent), q = u.searchParams, nee = (status: number, code: string, kop = {}) => { geef(status, { error: { code, message: code } }, kop); return true; };
    s.vragen.push(`${soort}/${rest.join("/")}`);
    if (!rechten.includes(soort === "todo" ? "Tasks.Read" : soort.startsWith("calendar") ? "Calendars.Read" : "Contacts.Read")) return nee(403, "ErrorAccessDenied");
    if (s.storing === "druk") return nee(429, "ApplicationThrottled", { "retry-after": "120" });
    if ((s.storing === "geenAgenda" && soort !== "todo") || (s.storing === "geenTaken" && soort === "todo")) return nee(404, GEEN);
    if (q.get("$count") && s.storing === "telt") return nee(400, "ErrorInvalidRequest");
    const kies = (o: object) => { const w = q.get("$select")?.split(","); return w ? Object.fromEntries(Object.entries(o).filter(([k]) => w.includes(k) || k === "id" || k[0] === "@")) : o; };
    const lijst = (l: object[]) => {
      const van = Number(q.get("$skip") ?? 0), per = Math.min(blad, Number(q.get("$top") ?? 10)), alle = q.get("$orderby") === "lastModifiedDateTime desc" ? [...l].sort((a, b) => String((b as Ding).lastModifiedDateTime).localeCompare(String((a as Ding).lastModifiedDateTime))) : l, verder = new URL(u); verder.searchParams.set("$skip", String(van + per));
      geef(200, { ...(q.get("$count") === "true" ? { "@odata.count": l.length } : {}), value: alle.slice(van, van + per).map(kies), ...(van + per < l.length ? { "@odata.nextLink": verder.href } : {}) }); return true;
    };
    const utc = /outlook\.timezone="UTC"/.test(String(req.headers.prefer)), tekst = /body-content-type="text"/.test(String(req.headers.prefer));
    const afspraak = (e: Bewaard) => { const { cancelledOccurrences: _a, exceptionOccurrences: _b, ...o } = e; if (!utc) throw new Error("Vraag de tijden in UTC"); return { ...o, body: { contentType: tekst ? "text" : "html", content: e.body?.content ?? "" } }; };
    if (soort === "calendar") { geef(200, kies(s.agendas[0])); return true; }
    if (soort === "calendars") {
      if (!rest.length) return lijst(s.agendas);
      const l = s.afspraken.get(rest[0]); if (!l) return nee(404, "ErrorItemNotFound");
      if (rest[1] === "events" && rest[2]) { const e = l.find((x) => x.id === rest[2]); if (!e) return nee(404, "ErrorItemNotFound"); geef(200, { ...kies(afspraak(e)), cancelledOccurrences: e.cancelledOccurrences ?? [], ...(q.get("$expand") === "exceptionOccurrences" ? { exceptionOccurrences: (e.exceptionOccurrences ?? []) } : {}) }); return true; }
      if (rest[1] === "events") return lijst(l.map(afspraak));
      const van = Date.parse(q.get("startDateTime")!), tot = Date.parse(q.get("endDateTime")!); if (rest[1] !== "calendarView" || !(tot - van <= 1825 * DAG)) return nee(400, "ErrorInvalidRequest");
      // Elke keer los: tien van elke reeks, min wat verviel.
      return lijst(l.flatMap((e) => (e.type === "seriesMaster" ? Array.from({ length: 10 - (e.cancelledOccurrences?.length ?? 0) }, (_, i) => ({ id: `${e.id}.${i}`, changeKey: (e.exceptionOccurrences?.[i] as Bewaard | undefined)?.changeKey ?? e.changeKey })) : [{ id: e.id, changeKey: e.changeKey }])));
    }
    if (soort === "contactFolders") { if (!rest.length) return lijst(s.mappen); const l = s.mensen.get(rest[0]); return l && rest[1] === "contacts" ? lijst(l) : nee(404, "ErrorItemNotFound"); }
    if (soort === "contacts") {
      if (!rest.length) return lijst(s.mensen.get("")!);
      const f = s.fotos.get(rest[0]); if (rest.slice(1).join("/") !== "photo/$value" || !f) return nee(404, "ErrorItemNotFound"); res.writeHead(200, { "content-type": "image/jpeg" }).end(f); return true;
    }
    if (rest[0] !== "lists") return nee(400, "invalidRequest");
    if (rest.length === 1) return lijst(s.lijsten);
    const t = s.taken.get(rest[1]); if (!t || rest.slice(2).join("/") !== "tasks/delta") return nee(404, "itemNotFound");
    const token = q.get("$deltatoken"), hier = `${u.origin}${u.pathname}`, eind = `${hier}?$deltatoken=${t.log.length}`;
    if (token) { if (s.storing === "verlopen") return nee(410, "syncStateNotFound"); geef(200, { value: [...new Set(t.log.slice(Number(token)))].map((id) => t.er.get(id) ?? { id, "@removed": { reason: "deleted" } }), "@odata.deltaLink": eind }); return true; }
    const van = Number(q.get("$skiptoken") ?? 0), alle = [...t.er.values()], stappen = q.get("$expand") === "checklistItems" || q.has("$skiptoken");
    geef(200, { value: alle.slice(van, van + blad).map((x) => (stappen ? x : { ...x, checklistItems: undefined })), ...(van + blad < alle.length ? { "@odata.nextLink": `${hier}?$skiptoken=${van + blad}` } : { "@odata.deltaLink": eind }) }); return true;
  };
  const nep = await nepOneDrive(1000, (u, req, rechten, geef, res) => { if (req.method !== "GET") { s.anders++; geef(403, { error: { code: "ErrorAccessDenied" } }); return true; } return erbij(u, req, rechten, geef, res); });
  const agenda = (name: string, o: object = {}) => { const id = nr("a"); s.agendas.push({ id, name, owner: { name: "Ik", address: "ik@outlook.test" }, isDefaultCalendar: !s.agendas.length, canEdit: true, hexColor: "", ...o }); s.afspraken.set(id, []); return id; };
  const utc = (t: string) => ({ dateTime: `${new Date(t).toISOString().slice(0, 19)}.0000000`, timeZone: "UTC" });
  /** `van` en `tot` met tijdzone, of alleen een datum voor een hele dag. */
  const afspraak = (inAgenda: string, subject: string, van: string, tot: string, o: Partial<Afspraak> = {}) => {
    const id = nr("e"), e: Bewaard = { id, iCalUId: `0400${id}`, type: o.recurrence ? "seriesMaster" : "singleInstance", subject, body: { content: "" }, location: { displayName: "" }, start: utc(van), end: utc(tot), isAllDay: van.length === 10, isCancelled: false, recurrence: null, responseStatus: { response: "organizer" }, isReminderOn: false, reminderMinutesBeforeStart: 15, originalStartTimeZone: "W. Europe Standard Time", lastModifiedDateTime: tik(), changeKey: `k${++n}`, ...o };
    s.afspraken.get(inAgenda)!.push(e); return e;
  };
  const wijzig = (o: { id: string }, v: object) => Object.assign(o, v, { lastModifiedDateTime: tik(), changeKey: `k${++n}` });
  /** Eén keer uit een reeks verzetten: aan de reeks zelf is dat niet te zien. */
  const keer = (e: Bewaard, originalStart: string, o: { subject?: string; van: string; tot: string; response?: string }) => { (e.exceptionOccurrences ??= []).push({ ...e, exceptionOccurrences: undefined, cancelledOccurrences: undefined, recurrence: null, id: nr("x"), iCalUId: `anders${++n}`, type: "exception", subject: o.subject ?? e.subject, originalStart: new Date(originalStart).toISOString(), start: utc(o.van), end: utc(o.tot), responseStatus: { response: o.response ?? "organizer" }, changeKey: `k${++n}` } as Bewaard); };
  const vervalt = (e: Bewaard, dag: string) => { (e.cancelledOccurrences ??= []).push(`OID.${e.id}.${dag}`); };
  const contact = (o: object, map = "") => { const c = { id: nr("c"), lastModifiedDateTime: tik(), ...o }; s.mensen.get(map)!.push(c); return c; };
  const adresboek = (displayName: string) => { const id = nr("m"); s.mappen.push({ id, displayName }); s.mensen.set(id, []); return id; };
  const lijst = (displayName: string, o: object = {}) => { const id = nr("l"); s.lijsten.push({ id, displayName, isOwner: true, wellknownListName: s.lijsten.length ? "none" : "defaultList", ...o }); s.taken.set(id, { log: [], er: new Map() }); return id; };
  const taak = (in_: string, title: string, o: object = {}, id = nr("t")) => { const t = s.taken.get(in_)!; t.er.set(id, { status: "notStarted", body: { content: "", contentType: "text" }, ...t.er.get(id), id, title, ...o }); t.log.push(id); return id; };
  const taakWeg = (in_: string, id: string) => { const t = s.taken.get(in_)!; t.er.delete(id); t.log.push(id); };
  return { ...nep, outlook: s, agenda, afspraak, wijzig, keer, vervalt, contact, adresboek, lijst, taak, taakWeg };
}
