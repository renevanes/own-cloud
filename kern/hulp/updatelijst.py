#!/usr/bin/env python3
"""De ondertekende updatelijst (update.json) die de Updater van de kern leest. Tools roept dit aan vanuit build.sh.

  python3 kern/hulp/updatelijst.py --merk renes-tools --app Tools --naam 1.2 --code 3 --niveau 4 --map update \\
      --web index.html [--start start.html] --apk Renes-Tools.apk --apk-url 'https://…/Renes-Tools-{code}-{sha12}.apk' \\
      [--changelog changelog.json] --p12 keys/release.p12 --pass keys/keystore.pass [--werk build]

De bestanden (--web, --start, --apk) staan in --map. Ondertekend wordt "<merk>-web2", versiecode, niveau en de
controlegetallen (zie Updater.sigMessage2), met de sleutel waarmee ook de APK ondertekend is: de app controleert met
haar eigen certificaat. De sleutel gaat via een pijp naar openssl, nooit als bestand op schijf. Daarna controleert
het script de handtekening zelf met het certificaat. --apk-url mag {code} en {sha12} bevatten.
"""
import argparse, base64, hashlib, json, os, re, subprocess, sys


def sha(p):
    with open(p, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def bericht(merk, code, niveau, web, start, apk):
    """Precies gelijk aan Updater.sigMessage2 in de kern."""
    return "%s-web2\n%d\n%d\n%s\n%s\n%s\n" % (merk, code, niveau, web.lower(), start.lower(), apk.lower())


def maak(o):
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}", o.merk):
        sys.exit("merk: kleine letters, cijfers en -")
    if not re.fullmatch(r"\d{1,4}(\.\d{1,4}){0,3}", o.naam):
        sys.exit("versienaam: alleen cijfers en punten")
    d = lambda n: os.path.join(o.map, n)
    m = {"app": o.app, "versionName": o.naam, "versionCode": o.code, "nativeLevel": o.niveau,
         "web": o.web, "webSha256": sha(d(o.web))}
    if o.start:
        m["start"] = o.start
        m["startSha256"] = sha(d(o.start))
    else:
        m["startSha256"] = ""
    m["apkSha256"] = sha(d(o.apk))
    m["apkBytes"] = os.path.getsize(d(o.apk))
    if o.changelog:
        with open(o.changelog, encoding="utf-8") as f:
            m["changelog"] = json.load(f)[:20]
    m["apkUrl"] = o.apk_url.replace("{code}", str(o.code)).replace("{sha12}", m["apkSha256"][:12])
    if not m["apkUrl"].startswith("https://"):
        sys.exit("apk-url: alleen https")
    msg = bericht(o.merk, o.code, o.niveau, m["webSha256"], m["startSha256"], m["apkSha256"]).encode()
    ks = ["-passin", "file:" + o.wachtwoord]
    key = subprocess.run(["openssl", "pkcs12", "-in", o.p12, *ks, "-nocerts", "-nodes"], capture_output=True, check=True).stdout
    r, w = os.pipe()
    os.write(w, key)
    os.close(w)
    try:
        sig = subprocess.run(["openssl", "dgst", "-sha256", "-sign", "/dev/fd/%d" % r], input=msg, capture_output=True,
                             check=True, pass_fds=(r,)).stdout
    finally:
        os.close(r)
    m["webSig2"] = base64.b64encode(sig).decode()
    # Zelfcontrole met het certificaat, zoals de app doet
    cert = subprocess.run(["openssl", "pkcs12", "-in", o.p12, *ks, "-nokeys", "-clcerts"], capture_output=True, check=True).stdout
    pub = subprocess.run(["openssl", "x509", "-pubkey", "-noout"], input=cert, capture_output=True, check=True).stdout
    os.makedirs(o.werk, exist_ok=True)
    with open(os.path.join(o.werk, "web-sign.pub"), "wb") as f:
        f.write(pub)
    with open(os.path.join(o.werk, "web-sign.sig"), "wb") as f:
        f.write(sig)
    subprocess.run(["openssl", "dgst", "-sha256", "-verify", os.path.join(o.werk, "web-sign.pub"), "-signature",
                    os.path.join(o.werk, "web-sign.sig")], input=msg, check=True, capture_output=True)
    if not o.start:
        del m["startSha256"]
    with open(d("update.json"), "w", encoding="utf-8") as f:
        json.dump(m, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    for n in ("merk", "app", "naam", "map", "web", "apk", "apk-url", "p12"):
        a.add_argument("--" + n, required=True)
    a.add_argument("--pass", dest="wachtwoord", required=True)
    a.add_argument("--code", type=int, required=True)
    a.add_argument("--niveau", type=int, required=True)
    a.add_argument("--start")
    a.add_argument("--changelog")
    a.add_argument("--werk", default="build")
    maak(a.parse_args())
