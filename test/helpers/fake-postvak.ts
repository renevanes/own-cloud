import http from "node:http";
import type { AddressInfo } from "node:net";

const hoodiecrow = (await import("hoodiecrow-imap")).default as (o: unknown) => any;

export const mailtje = (id: string, subject: string, extra = "") =>
  `Message-ID: <${id}@elders.test>\r\n${extra}From: Piet <piet@voorbeeld.nl>\r\nTo: rene@outlook.com\r\nSubject: ${subject}\r\nDate: Mon, 01 Jan 2024 10:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${subject}, de inhoud.\r\n`;

/** Een gewoon postvak (IMAP) zoals dat van Outlook of KPN: mappen in plaats van labels. */
export async function fakePostvak(user: string, o: { password?: string; accessToken?: string; plugins?: string[] }) {
  const oud = new Date(Date.now() - 200 * 864e5), nu = new Date();
  const imap = hoodiecrow({
    plugins: ["ID", "SASL-IR", "SPECIAL-USE", "UIDPLUS", "ENABLE", "XOAUTH2", "LITERALPLUS", ...(o.plugins ?? ["CONDSTORE"])],
    users: { [user]: { password: o.password ?? "niet-te-raden", xoauth2: o.accessToken ? { accessToken: o.accessToken, sessionTimeout: 3600_000 } : undefined } },
    storage: {
      INBOX: { messages: [
        { raw: mailtje("i1", "Oude inbox"), flags: ["\\Seen"], internaldate: oud },
        { raw: mailtje("i2", "Nieuwe inbox"), flags: [], internaldate: nu },
      ] },
      "": { separator: "/", folders: {
        Verzonden: { "special-use": "\\Sent", messages: [{ raw: mailtje("s1", "Zelf verstuurd"), flags: ["\\Seen"], internaldate: nu }] },
        Prullenbak: { "special-use": "\\Trash", messages: [{ raw: mailtje("t1", "Weggegooid"), internaldate: nu }] },
        Ongewenst: { "special-use": "\\Junk", messages: [{ raw: mailtje("j1", "Reclame"), internaldate: nu }] },
        Familie: { messages: [{ raw: mailtje("f1", "Verjaardag oma"), flags: ["\\Seen", "\\Flagged"], internaldate: oud }] },
      } },
    },
  });
  await new Promise<void>((r) => imap.listen(0, "127.0.0.1", () => r()));
  return { imap, address: `127.0.0.1:${imap.address().port}`, close: () => new Promise((r) => imap.close(r)) };
}

/** Het inloggen met een apparaatcode bij Microsoft, volgens v2-oauth2-device-code. */
export async function fakeMicrosoft(accessToken: string) {
  const state = { approved: false, declined: false, revoked: false, refresh: "ververs-1", refreshed: 0, interval: 0, calls: [] as Record<string, string>[] };
  const srv = http.createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const f = Object.fromEntries(new URLSearchParams(raw)); state.calls.push(f);
    const send = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    const ok = () => send(200, { token_type: "Bearer", expires_in: 3600, access_token: accessToken, refresh_token: state.refresh });
    if (f.client_id !== "11111111-2222-3333-4444-555555555555") return send(400, { error: "unauthorized_client", error_description: "AADSTS700016: not found" });
    if (req.url === "/devicecode") return send(200, { device_code: "apparaat-geheim", user_code: "ABCD1234", verification_uri: "https://microsoft.com/devicelogin", expires_in: 900, interval: state.interval || 1 });
    if (f.grant_type === "refresh_token") {
      if (state.revoked || f.refresh_token !== state.refresh) return send(400, { error: "invalid_grant" });
      state.refresh = `ververs-${++state.refreshed + 1}`;
      return ok();
    }
    if (state.declined) return send(400, { error: "authorization_declined" });
    return state.approved && f.device_code === "apparaat-geheim" ? ok() : send(400, { error: "authorization_pending" });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  return { state, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => new Promise((r) => srv.close(r)) };
}
