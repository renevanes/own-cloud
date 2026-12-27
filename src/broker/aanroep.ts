/** Eén vraag aan een aanbieder van buiten, met de fout die daarbij hoort. */

export class ApiError extends Error {
  constructor(readonly service: string, readonly status: number, message: string, readonly body?: unknown) { super(message); }
  /** Blijvend mis: opnieuw proberen helpt niet (4xx behalve 401/408/425/429). */
  get permanent() { return this.status >= 400 && this.status < 500 && ![401, 408, 425, 429].includes(this.status); }
}
/** Een netwerkfout of 5xx is tijdelijk; ApiError.permanent bepaalt de rest. */
export const isPermanent = (e: unknown) => e instanceof ApiError && e.permanent;
export async function call(service: string, url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown; raw?: string }) {
  const headers: Record<string, string> = { accept: "application/json", ...init.headers };
  let body: string | undefined = init.raw;
  if (init.body !== undefined) { body = JSON.stringify(init.body); headers["content-type"] = "application/json"; }
  let r: Response;
  try {
    r = await fetch(url, { method: init.method ?? "GET", headers, body, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new ApiError(service, 0, `${service} niet bereikbaar: ${(e as Error).message}`);
  }
  const text = await r.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* geen JSON */ }
  if (!r.ok) {
    const msg = json?.detail ?? json?.desc ?? json?.message ?? json?.error?.message ?? json?.title ?? (typeof json === "object" && json ? JSON.stringify(json).slice(0, 200) : text.slice(0, 200));
    throw new ApiError(service, r.status, `${service} ${r.status}: ${msg}`, json ?? text);
  }
  return { status: r.status, json };
}
