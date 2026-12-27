/**
 * Verkeer naar buiten en tussen de servers. Alles wat `undici` nodig heeft, haalt het hier: vanaf versie 8 kiest dat uit zichzelf
 * HTTP/2 als de ander dat kan. Wij houden het bij HTTP/1.1: zo is alles met echte servers en opslag beproefd, en één haperende
 * verbinding houdt dan nooit meerdere vragen tegelijk op.
 */
import { Agent, setGlobalDispatcher } from "undici";

export { FormData, fetch, request } from "undici";

export const maakAgent = (opties: Agent.Options = {}) => new Agent({ ...opties, allowH2: false });
setGlobalDispatcher(maakAgent());
