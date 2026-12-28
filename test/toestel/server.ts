/** De echte cloud (zoals test/browser/server.ts) voor de proef op een Android-toestel: zie telefoon.ts. DATA_DIR blijft staan, zodat hij kan herstarten. */
process.env.NODE_ENV = "test"; process.env.EIGEN_STIJLEN = "uit"; // alleen de stijlen die bij de cloud zitten, niets uit de echte winkel
process.env.MAIL_FROM = "rene@toestel.test"; process.env.MAIL_DOMAINS = "toestel.test"; process.env.HOSTNAME_FQDN = "cloud.toestel.test";
const { buildApp } = await import("../../src/server.js");
const { setPassword, passwordHashOf } = await import("../../src/auth.js");
const { storeRawMessage } = await import("../../src/mail/store.js");
const { nieuweMail } = await import("../../src/meldingen/mail.js");
if (!passwordHashOf(1)) setPassword(process.env.TOESTEL_WACHTWOORD!);
const app = await buildApp();
/** Er komt mail binnen, met hetzelfde seintje als bij de echte ontvangst (src/mail/inbound.ts). */
app.post<{ Body: { subject: string; date?: number } }>("/__test/mail", async (req) => {
  const { subject, date = Date.now() } = req.body;
  const id = await storeRawMessage(Buffer.from(`From: Piet Proef <piet@elders.test>\r\nTo: rene@toestel.test\r\nSubject: ${subject}\r\nMessage-ID: <${Date.now()}-${Math.random()}@elders.test>\r\nDate: ${new Date(date).toUTCString()}\r\n\r\nHallo\r\n`));
  if (id) nieuweMail([{ userId: 1, id }]);
  return { id };
});
await app.listen({ port: Number(process.env.TOESTEL_POORT), host: "127.0.0.1" });
process.on("SIGTERM", () => process.exit(0));
