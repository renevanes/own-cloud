/** `fetch` met een grens: een aanbieder die niets meer zegt mag een taak niet minutenlang vasthouden. */
export const WACHT_MS = 30_000;
export const haal = (url: string | URL, init: RequestInit = {}, wacht = WACHT_MS) => fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(wacht) });
