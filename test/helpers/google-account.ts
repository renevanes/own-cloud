/** De agenda's, contacten en taken van een nagebootst Google-account. Hangt aan google-drive.ts, die ook bijhoudt of iemand iets probeert te wijzigen. */
type Los = Record<string, unknown>;
export interface NepAgenda { id: string; summary: string; accessRole: string; primary?: boolean; selected?: boolean; backgroundColor?: string; items: Map<string, Los & { nr: number }> }
type Geef = (status: number, o: unknown) => void;

export function nepAccount() {
  let nr = 0; const tijd = () => new Date(Date.parse("2026-01-01T00:00:00Z") + ++nr * 1000).toISOString();
  const s = { agendas: new Map<string, NepAgenda>(), lijsten: new Map<string, { title: string; taken: Map<string, Los> }>(), mensen: new Map<string, Los & { nr: number }>(), groepen: new Map<string, string>(), /** Deze API staat uit. */ uit: "", /** De plek waar we waren geldt niet meer. */ verlopen: false, vragen: [] as string[] };
  const agenda = (id: string, summary: string, o: Partial<NepAgenda> = {}) => { s.agendas.set(id, { id, summary, accessRole: "owner", selected: true, backgroundColor: "#16a765", ...o, items: new Map() }); };
  /** Een afspraak zetten of wijzigen; met `status: "cancelled"` is hij weg. */
  const afspraak = (bij: string, id: string, v: Los) => { const l = s.agendas.get(bij)!.items; l.set(id, { id, iCalUID: `${id}@google.com`, status: "confirmed", ...l.get(id), ...v, nr: ++nr }); };
  const taak = (lijst: string, id: string, v: Los) => { const l = s.lijsten.get(lijst)!.taken; l.set(id, { id, status: "needsAction", ...l.get(id), ...v, updated: tijd() }); };
  const lijst = (id: string, title: string) => { s.lijsten.set(id, { title, taken: new Map() }); };
  /** `id` is het nummer dat ook een Android-telefoon ziet. */
  const mens = (id: string, v: Los) => { s.mensen.set(id, { resourceName: `people/c${BigInt(`0x${id}`)}`, metadata: { sources: [{ type: "CONTACT", id }] }, ...s.mensen.get(id), ...v, nr: ++nr }); };
  const mensWeg = (id: string) => mens(id, { metadata: { deleted: true, sources: [{ type: "CONTACT", id }] } });

  /** Geeft true als dit verzoek hier hoort. */
  function antwoord(u: URL, geef: Geef): boolean {
    const q = u.searchParams, wat = u.pathname.startsWith("/calendar/v3/") ? "agenda" : u.pathname.startsWith("/tasks/v1/") ? "taken" : u.pathname.startsWith("/v1/") ? "contacten" : ""; if (!wat) return false;
    s.vragen.push(`${wat} ${u.pathname.split("/").at(-1)}${q.has("syncToken") || q.has("updatedMin") ? " bij" : ""}`);
    if (s.uit === wat) { geef(403, { error: { code: 403, status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } }); return true; }
    const blad = <T,>(l: T[], per: number) => { const van = Number(q.get("pageToken") ?? 0), eind = van + per; return { deel: l.slice(van, eind), meer: eind < l.length ? { nextPageToken: String(eind) } : null }; };
    const sinds = q.get("syncToken"); if (sinds && s.verlopen) { geef(410, { error: { code: 410, errors: [{ reason: "fullSyncRequired" }] } }); return true; }
    if (wat === "agenda") {
      if (u.pathname.endsWith("/calendarList")) { geef(200, { items: [...s.agendas.values()].map(({ items: _, ...a }) => a) }); return true; }
      const a = s.agendas.get(decodeURIComponent(u.pathname.split("/")[4])); if (!a) { geef(404, { error: { code: 404 } }); return true; }
      const { deel, meer } = blad([...a.items.values()].filter((e) => (sinds ? e.nr > Number(sinds) : e.status !== "cancelled" || e.recurringEventId)), 2);
      geef(200, { timeZone: "Europe/Amsterdam", defaultReminders: [{ method: "popup", minutes: 30 }], items: deel.map(({ nr: _, ...e }) => e), ...(meer ?? { nextSyncToken: String(nr) }) }); return true;
    }
    if (wat === "taken") {
      if (u.pathname.endsWith("/lists")) { geef(200, { items: [...s.lijsten].map(([id, l]) => ({ id, title: l.title })) }); return true; }
      const l = s.lijsten.get(decodeURIComponent(u.pathname.split("/")[4])); if (!l) { geef(404, { error: { code: 404 } }); return true; }
      const { deel, meer } = blad([...l.taken.values()].filter((t) => !q.get("updatedMin") || (t.updated as string) >= q.get("updatedMin")!), 2); geef(200, { items: deel, ...meer }); return true;
    }
    if (u.pathname.endsWith("/contactGroups")) { geef(200, { contactGroups: [{ resourceName: "contactGroups/myContacts", name: "myContacts", groupType: "SYSTEM_CONTACT_GROUP" }, ...[...s.groepen].map(([resourceName, name]) => ({ resourceName, name, groupType: "USER_CONTACT_GROUP" }))] }); return true; }
    const { deel, meer } = blad([...s.mensen.values()].filter((m) => (sinds ? m.nr > Number(sinds) : !(m.metadata as { deleted?: boolean }).deleted)), 2);
    geef(200, { connections: deel.map(({ nr: _, ...m }) => m), ...(meer ?? { nextSyncToken: String(nr) }) }); return true;
  }
  return { staat: s, agenda, afspraak, lijst, taak, mens, mensWeg, antwoord };
}
