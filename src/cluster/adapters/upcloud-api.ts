/** Waar de API van UpCloud staat en hoe je inlogt; voor de servers (upcloud.ts) en de opslag (upcloud-opslag.ts). */

/** Basisadres van de UpCloud-API (in tests een nepserver via EIGEN_UPCLOUD_API). */
export const upcApi = () => (process.env.EIGEN_UPCLOUD_API ?? "https://api.upcloud.com/1.3").replace(/\/+$/, "");
/** Basisadres voor deze velden: `api` (de serverproxy van een Eigen Cloud Dienst) of de echte API. */
export const upcBase = (f: { api?: string }) => (f.api ? f.api.replace(/\/+$/, "") : upcApi());
/** Token (Bearer) of gebruikersnaam en wachtwoord (Basic), zoals UpCloudProvider. */
export const upcAuth = (f: Record<string, string>) => f.token ? `Bearer ${f.token}` : "Basic " + Buffer.from(`${f.username}:${f.password}`).toString("base64");
