package nl.eigencloud.core;

import java.io.File;
import java.nio.file.Files;
import java.util.Map;

/** De kluis: maken, openen, bewaren, op slot, open met de sleutel van de vingerafdruk of de herstelsleutel, en het bestand zelf. */
public class VaultTest {
    public static void main(String[] args) {
        T.main("VaultTest", () -> {
            File dir = new File(T.buildDir(), "java-out");
            dir.mkdirs();
            File f = new File(dir, "kluis.json");
            f.delete();
            Map<String, Object> cfg = Json.map(T.golden(), "sampleConfig");

            Vault v = new Vault(f);
            T.check(!v.exists(), "no vault yet");
            T.throwsWith("minstens 12 tekens", () -> v.create("kort", cfg), "short passphrase refused");
            String pass = "een lange wachtwoordzin ü";
            long t0 = System.currentTimeMillis();
            v.create(pass, cfg);
            System.out.println("  (PBKDF2 310000 iteraties: " + (System.currentTimeMillis() - t0) + " ms)");
            T.check(v.exists() && v.isUnlocked(), "created and unlocked");
            Map<String, Object> file = Json.parseObject(new String(Files.readAllBytes(f.toPath()), "UTF-8"));
            T.eq("[v, kdf, iter, salt, data]", file.keySet().toString(), "file keys");
            T.eq(310000L, file.get("iter"), "iterations");
            T.eq(16, Bytes.fromBase64(Json.str(file, "salt")).length, "salt length");

            byte[] key = v.exportKey();
            v.lock();
            T.check(!v.isUnlocked() && v.config() == null, "locked");
            T.throwsWith("op slot", v::save, "save while locked");
            T.throwsWith("Wachtwoordzin klopt niet", () -> v.unlock("verkeerde wachtwoordzin"), "wrong passphrase");
            v.unlock(pass);
            T.eq(Json.stringify(cfg), Json.stringify(v.config()), "unlock gives the config back");

            v.config().put("extra", "waarde");
            v.save();
            v.lock();
            v.unlockWithKey(key);
            T.eq("waarde", v.config().get("extra"), "unlockWithKey after save");
            T.throwsWith("Sleutel past niet", () -> new Vault(f).unlockWithKey(new byte[32]), "wrong key");

            // Two parts of the app saving at the same moment must not fail, and must never lose the vault file
            java.util.concurrent.atomic.AtomicInteger failed = new java.util.concurrent.atomic.AtomicInteger();
            Thread[] savers = new Thread[4];
            for (int i = 0; i < savers.length; i++) {
                savers[i] = new Thread(() -> { for (int n = 0; n < 100; n++) try { v.save(); } catch (Exception e) { failed.incrementAndGet(); } });
                savers[i].start();
            }
            for (Thread t : savers) t.join();
            T.eq(0, failed.get(), "saving at the same moment works");
            T.check(f.isFile(), "vault file still there after saving at the same moment");
            new Vault(f).unlockWithKey(key);

            // Vault without passphrase: the recovery key opens it (the app adds the fingerprint)
            File kf = new File(dir, "kluis-sleutel.json");
            kf.delete();
            Map<String, Object> kcfg = Json.copy(cfg);
            Vault kv = new Vault(kf);
            kv.create(null, kcfg, true);
            T.check(kv.lockedWithKey(), "key-locked vault reports it");
            T.check(!v.lockedWithKey(), "passphrase vault does not");
            byte[] kkey = kv.exportKey();
            kv.lock();
            T.check(new Vault(kf).lockedWithKey(), "flag readable while locked");
            T.throwsWith("niet je herstelsleutel", () -> kv.unlock("vier losse woorden hier"), "wrong key text");
            String mk = Json.str(kcfg, "masterKey");
            String typed = " " + mk.replaceAll("(.{8})", "$1 ").toUpperCase().replace('0', 'O').replace('1', 'l') + " ";
            kv.unlock(typed);
            T.eq(mk, Json.str(kv.config(), "masterKey"), "unlock with sloppily typed recovery key");
            kv.config().put("extra", 1L);
            kv.save();
            T.check(new Vault(kf).lockedWithKey(), "flag kept after save");
            kv.lock();
            kv.unlockWithKey(kkey);
            T.eq(1L, kv.config().get("extra"), "fingerprint key still opens it");
            T.eq("0a1b1c1d", Vault.normKey(" OA-iB Lc ld "), "normKey");

            // A new recovery sheet with a key of its own: from then on that one opens the vault, the old one no longer does
            String paper = mk.replaceAll("[0-7]", "8").replaceAll("[a-c]", "d");
            T.check(!paper.equals(mk), "another key");
            Map<String, Object> console = Json.asMap(kv.config().get("console"));
            if (console == null) kv.config().put("console", console = Json.obj());
            console.put("herstel", Json.obj("sleutel", paper, "at", 1L));
            kv.save();
            T.check(!java.util.Arrays.equals(kkey, kv.exportKey()), "the fingerprint has to be linked again");
            kv.lock();
            T.throwsWith("niet je herstelsleutel", () -> kv.unlock(mk), "the old sheet no longer opens it");
            kv.unlock(paper);
            T.eq(mk, Json.str(kv.config(), "masterKey"), "same cloud, new sheet");
            byte[] pkey = kv.exportKey();
            kv.save();
            T.check(java.util.Arrays.equals(pkey, kv.exportKey()), "an ordinary save keeps the key");
            Vault nv = new Vault(new File(dir, "kluis-blad.json"));
            nv.create(null, Json.copy(kv.config()), true);
            nv.lock();
            nv.unlock(paper);
            T.check(nv.isUnlocked(), "a vault made with a sheet opens with that sheet");

            // Een kluis zoals die nu op telefoons staat, blijft te openen (gemaakt met Node, scripts/golden.ts)
            Map<String, Object> vast = Json.map(T.golden(), "kluis");
            File vf = new File(dir, "kluis-vast.json");
            Files.write(vf.toPath(), Bytes.utf8(Json.stringify(vast.get("bestand"))));
            Vault vv = new Vault(vf);
            vv.unlock(Json.str(vast, "passphrase"));
            T.eq(Json.stringify(vast.get("inhoud")), Json.stringify(vv.config()), "een bestaande kluis gaat open");

            // Het adres van een mailserver zoals de console het bewaart
            SmtpCheck.Relay back = SmtpCheck.parseRelayUrl("smtp://rene%40vanes.nl:p%40ss%3Awo%20rd%2F%C3%A9@smtp.example.org:587");
            T.eq("rene@vanes.nl|p@ss:wo rd/é|587|false", back.user + "|" + back.password + "|" + back.port + "|" + back.secure, "relay URL parsed back");
        });
    }
}
