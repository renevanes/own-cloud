package nl.eigencloud.core;

import java.io.File;
import java.nio.file.Files;
import java.util.List;
import java.util.Map;

/** SmtpCheck against local smtp-server instances (scripts/android-smtp-server.ts; info file via SMTP_INFO). */
public class SmtpTest {
    public static void main(String[] args) {
        T.main("SmtpTest", () -> {
            String infoPath = T.env("SMTP_INFO");
            if (infoPath == null) throw new IllegalStateException("SMTP_INFO niet gezet");
            Map<String, Object> info = Json.parseObject(new String(Files.readAllBytes(new File(infoPath).toPath()), "UTF-8"));
            int plain = Json.num(info, "plain").intValue(), loginOnly = Json.num(info, "loginOnly").intValue(), starttls = Json.num(info, "starttls").intValue();
            String user = "rene@vanes.nl", pass = "geheim wachtwoord/é";

            SmtpCheck.verify("127.0.0.1", plain, user, pass, SmtpCheck.Security.NONE, 5000, null);
            T.check(true, "AUTH PLAIN ok");
            SmtpCheck.verify("127.0.0.1", loginOnly, user, pass, SmtpCheck.Security.NONE, 5000, null);
            T.check(true, "AUTH LOGIN ok");
            T.throwsWith("Inloggen mislukt", () -> SmtpCheck.verify("127.0.0.1", plain, user, "fout", SmtpCheck.Security.NONE, 5000, null), "wrong password (PLAIN)");
            T.throwsWith("Inloggen mislukt", () -> SmtpCheck.verify("127.0.0.1", loginOnly, user, "fout", SmtpCheck.Security.NONE, 5000, null), "wrong password (LOGIN)");
            T.throwsWith("geen STARTTLS", () -> SmtpCheck.verify("127.0.0.1", plain, user, pass, SmtpCheck.Security.STARTTLS, 5000, null), "STARTTLS required in STARTTLS mode");
            T.throwsWith(null, () -> SmtpCheck.verify("127.0.0.1", starttls, user, pass, SmtpCheck.Security.STARTTLS, 5000, null), "untrusted self-signed certificate refused");
            T.throwsWith(null, () -> SmtpCheck.verify("127.0.0.1", 1, user, pass, SmtpCheck.Security.NONE, 2000, null), "connection refused");

            String text = "De verbinding met je mail-relay werkt.\n.regel met punt\nü";
            SmtpCheck.verify("127.0.0.1", plain, user, pass, SmtpCheck.Security.NONE, 5000, new SmtpCheck.Message(user, "melding@example.org", "Test vanuit je Eigen Cloud-beheerconsole é", text));
            List<String> lines = Files.readAllLines(new File(Json.str(info, "messages")).toPath());
            T.eq(1, lines.size(), "one message delivered");
            Map<String, Object> m = Json.parseObject(lines.get(0));
            T.eq(user, m.get("from"), "envelope from");
            T.eq("[\"melding@example.org\"]", Json.stringify(m.get("to")), "envelope to");
            String data = Json.str(m, "data");
            T.check(data.contains("Subject: =?UTF-8?B?" + Bytes.base64(Bytes.utf8("Test vanuit je Eigen Cloud-beheerconsole é")) + "?="), "encoded subject");
            String b64 = data.substring(data.indexOf("\r\n\r\n") + 4).replaceAll("\\s", "");
            T.eq(text, Bytes.utf8(Bytes.fromBase64(b64)), "body decoded");

            // De brug voor de gedeelde code: alleen versleuteld, en een fout komt als tekst terug.
            T.check(Json.str(Rekenbrug.mail("{\"url\":\"smtp://u:p@127.0.0.1:" + plain + "\"}"), "fout").contains("geen STARTTLS"), "bridge: never a password over a plain line");
            T.eq("Ongeldig adres van de mailserver", Rekenbrug.mail("{\"url\":\"http://x\"}").get("fout"), "bridge: other address refused");
        });
    }
}
