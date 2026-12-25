import { test } from "node:test";
import assert from "node:assert/strict";
import { privateIp } from "../src/net.js";
import { haalOp, veiligAdres } from "../src/veiligophalen.js";

test("eigen netwerk herkennen, ook verpakt in een IPv6-adres", () => {
  for (const ip of ["0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "fc00::1", "fd00:ec2::254", "fe80::1", "fe80::1%eth0", "fe90::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a00:1", "::FFFF:A9FE:A9FE", "::7f00:1", "64:ff9b::a9fe:a9fe", "64:ff9b::10.0.0.1", "64:ff9b:1::1", "2002:7f00:1::", "2002:c0a8:101::1"]) assert.equal(privateIp(ip), true, ip);
  for (const ip of ["1.1.1.1", "100.128.0.1", "172.32.0.1", "192.0.2.1", "223.255.255.255", "2a01:4f8::1", "2606:4700::1111", "::ffff:1.1.1.1", "::ffff:101:101", "64:ff9b::1.1.1.1", "2002:101:101::1", "geen adres", ""]) assert.equal(privateIp(ip), false, ip);
});

test("een ingevuld adres in het eigen netwerk wordt niet opgehaald", async () => {
  for (const a of ["https://127.0.0.1/", "https://127.1/", "https://2130706433/", "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://[::ffff:10.0.0.1]:8443/x", "https://[64:ff9b::169.254.169.254]/", "https://localhost/", "https://nas.local/", "https://cloud/", "file:///etc/passwd", "https://ik:geheim@site.nl/"]) assert.throws(() => veiligAdres(a), { statusCode: 400 }, a);
  // Een gewone naam die naar deze computer wijst: pas bij het opzoeken te zien.
  await assert.rejects(haalOp("https://localhost./"), { statusCode: 400 });
  assert.equal(veiligAdres("https://1.1.1.1/x").href, "https://1.1.1.1/x");
});
