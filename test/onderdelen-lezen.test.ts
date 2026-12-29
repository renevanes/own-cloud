/** Elke lezer (src/cluster/onderdelen/bij) met een antwoord zoals de documentatie van die aanbieder het beschrijft. Geen internet. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { leesAws, leesAzure, leesGoogle } from "../src/cluster/onderdelen/bij/groot.js";
import { leesDesecDns } from "../src/cluster/onderdelen/bij/dns.js";
import { leesExoscale } from "../src/cluster/onderdelen/bij/exoscale.js";
import { leesHetzner } from "../src/cluster/onderdelen/bij/hetzner.js";
import { leesOpenstack } from "../src/cluster/onderdelen/bij/openstack.js";
import { leesOvh } from "../src/cluster/onderdelen/bij/ovh.js";
import { REST, leesIonos } from "../src/cluster/onderdelen/bij/rest.js";
import { leesScaleway } from "../src/cluster/onderdelen/bij/scaleway.js";
import { leesUpcloud } from "../src/cluster/onderdelen/bij/upcloud.js";
import { geheimenIn, plat, schoon, WEG } from "../src/cluster/onderdelen/schoon.js";
import { LeesFout, regel, serverNummer, verzamel, type Gelezen, type Haal, type Soort } from "../src/cluster/onderdelen/soorten.js";

/** `echt` heeft in elk geval alles wat in `hoop` staat. */
const bevat = (echt: unknown, hoop: object) => assert.partialDeepStrictEqual(echt, hoop);
/** Antwoorden op pad, zonder wat er achter het vraagteken staat. Wat er niet bij staat geeft 404: dat heeft deze aanbieder niet. */
const nep = (paden: Record<string, unknown>): Haal => async (pad) => {
const p = pad.split("?")[0]; if (!(p in paden)) throw new LeesFout("weg", 404);
const a = paden[p]; if (a instanceof Error) throw a; return structuredClone(a);
};
const een = (g: Gelezen, soort: Soort, nummer?: string) => { const x = g.onderdelen.find((o) => o.soort === soort && (!nummer || o.nummer === nummer)); if (!x) throw new Error(`geen ${soort} ${nummer ?? ""}: ${g.onderdelen.map((o) => `${o.soort} ${o.nummer}`).join(", ")} ${JSON.stringify(g.gemist)}`); return x; };

test("Hetzner: server met alles eraan, een losse schijf, en wat de sleutel niet mag zien", async () => {
  const g = await verzamel((lees) => leesHetzner(nep({
    "/servers": { servers: [{ id: 42, name: "eigen-a", status: "running", created: "2026-12-01T10:00:00Z", labels: { cluster: "thuis", node: "n1" }, location: { name: "fsn1", city: "Falkenstein" }, server_type: { name: "cx23", cores: 2, memory: 4, prices: [{ location: "fsn1", price_monthly: { gross: "4.2350" } }] }, primary_disk_size: 40,
      volumes: [7], public_net: { ipv4: { ip: "1.2.3.4", dns_ptr: "mail.x.nl" }, ipv6: { ip: "2a01::/64" }, firewalls: [{ id: 9, status: "applied" }] }, image: { description: "Ubuntu 24.04" }, protection: { delete: false }, included_traffic: 20 * 1024 ** 4 }] },
    "/volumes": { volumes: [{ id: 7, name: "vast", size: 10, server: 42, location: { name: "fsn1" }, status: "available" }, { id: 8, name: "los", size: 50, server: null, location: { name: "fsn1" }, status: "available" }] },
    "/firewalls": { firewalls: [{ id: 9, name: "eigen-cloud", rules: [{ direction: "in", protocol: "tcp", port: "443" }], applied_to: [{ type: "server", server: { id: 42 } }] }] },
    "/primary_ips": { primary_ips: [{ id: 5, ip: "1.2.3.4", type: "ipv4", assignee_id: 42, assignee_type: "server", auto_delete: true, name: "ip", dns_ptr: [{ dns_ptr: "mail.x.nl" }] }] },
    "/ssh_keys": new LeesFout("nee", 403),
  }), lees));
  const s = een(g, "server");
  bevat(s, { nummer: "42", stand: "aan", type: "cx23", cpus: 2, ramGb: 4, gb: 40, maand: 4.24, regio: "fsn1", labels: { cluster: "thuis", node: "n1" }, feiten: { ipv4: ["1.2.3.4"], "verkeer-inbegrepen": "20 TB", besturing: "Ubuntu 24.04", datacenter: "Falkenstein" } });
  assert.deepEqual(s.aan, [{ soort: "schijf", nummer: "7" }, { soort: "firewall", nummer: "9" }]);
  bevat(een(g, "schijf", "8"), { stand: "los", gb: 50 });
  assert.deepEqual(een(g, "firewall").feiten!.regels, ["in|ja|tcp|443"]);
  bevat(een(g, "adres"), { stand: "vast", naam: "1.2.3.4", feiten: { "wis-mee": true } });
  // Geen load balancers of zones: dat is geen gemis. Een sleutel die niet mag kijken wel.
  assert.deepEqual(g.gemist, [{ soort: "sleutel", waarom: "mag-niet" }]);
});

test("UpCloud: de schijf en het adres staan alleen bij de server", async () => {
  const g = await verzamel((lees) => leesUpcloud(nep({
    "/server": { servers: { server: [{ uuid: "u1" }] } },
    "/server/u1": { server: { uuid: "u1", title: "eigen-b", state: "started", zone: "nl-ams1", plan: "2xCPU-4GB", core_number: "2", memory_amount: "4096", labels: { label: [{ key: "cluster", value: "thuis" }] }, firewall: "on",
      ip_addresses: { ip_address: [{ access: "public", family: "IPv4", address: "5.6.7.8" }, { access: "utility", family: "IPv4", address: "10.1.1.1" }] }, storage_devices: { storage_device: [{ storage: "s1", type: "disk", storage_size: 80, boot_disk: "1" }] } } },
    "/server/u1/firewall_rule": { firewall_rules: { firewall_rule: [{ direction: "in", action: "accept", family: "IPv4", protocol: "tcp", destination_port_start: "80", destination_port_end: "443" }, { direction: "in", action: "drop" }] } },
    "/storage/private": { storages: { storage: [{ uuid: "s1", title: "schijf", type: "normal", size: 80, tier: "maxiops", zone: "nl-ams1", state: "online" }, { uuid: "s2", title: "thuis oude schijf", type: "normal", size: 80, tier: "maxiops", zone: "nl-ams1", state: "online" }] } },
    "/ip_address": { ip_addresses: { ip_address: [{ access: "public", family: "IPv4", address: "5.6.7.8", server: "u1", ptr_record: "a.b", zone: "nl-ams1" }] } },
  }), lees));
  bevat(een(g, "server"), { stand: "aan", cpus: 2, ramGb: 4, gb: 80, feiten: { prive: ["10.1.1.1"], firewall: true, regels: ["in|ja|IPv4 tcp|80-443", "in|nee||"] } });
  bevat(een(g, "schijf", "s1"), { stand: "vast", aan: [{ soort: "server", nummer: "u1" }], feiten: { start: true } });
  assert.equal(een(g, "schijf", "s2").stand, "los");
  bevat(een(g, "adres"), { nummer: "5.6.7.8", feiten: { omgekeerd: ["a.b"] } });
  // Zijn de servers niet te lezen, dan weten we van een schijf niet of iets hem gebruikt. Dus niet "los": die kun je weghalen.
  const half = await verzamel((lees) => leesUpcloud(nep({ "/storage/private": { storages: { storage: [{ uuid: "s1", title: "schijf", type: "normal", size: 80, tier: "maxiops", zone: "nl-ams1", state: "online" }] } }, "/server": new LeesFout("nee", 403) }), lees));
  assert.notEqual(een(half, "schijf").stand, "los");
});

test("Scaleway: per zone, met de server die bewaard is na een wissel", async () => {
  const i = "/instance/v1/zones/nl-ams-1", b = "/block/v1/zones/nl-ams-1";
  const g = await verzamel((lees) => leesScaleway(nep({
    [`${i}/servers`]: { servers: [{ id: "s1", name: "eigen", state: "running", commercial_type: "DEV1-S", tags: ["cluster=thuis", "node=n2"], volumes: { 0: { id: "v1", size: 25e9 } }, public_ips: [{ id: "ip1", address: "9.9.9.1", family: "inet" }], security_group: { id: "g1" } },
      { id: "s2", name: "oud", state: "stopped", tags: ["bewaard:cluster=thuis"], volumes: {}, public_ips: [] }] },
    [`${i}/ips`]: { ips: [{ id: "ip1", address: "9.9.9.1", server: { id: "s1" }, type: "routed_ipv4" }, { id: "ip2", address: "9.9.9.2", server: null, type: "routed_ipv4" }] },
    [`${b}/volumes`]: { volumes: [{ id: "v1", name: "boot", type: "sbs_5k", size: 25e9, status: "in_use", specs: { perf_iops: 5000 }, references: [{ product_resource_type: "instance_server", product_resource_id: "s1" }] }] },
  }), lees, ["nl-ams-1"]));
  bevat(een(g, "server", "nl-ams-1/s1"), { type: "DEV1-S", gb: 25, stand: "aan", regio: "nl-ams-1", feiten: { ipv4: ["9.9.9.1"] } });
  assert.deepEqual(een(g, "server", "nl-ams-1/s2").labels, { cluster: "thuis", bewaard: "ja" });
  assert.equal(een(g, "adres", "nl-ams-1/ip2").stand, "los");
  assert.equal(een(g, "schijf").feiten!.snelheid, "5000 IOPS");
  assert.equal(serverNummer("nl-ams-1/s1/ip1"), "nl-ams-1/s1");
});

test("Exoscale: namen met streepjes, en een firewall die in elke zone dezelfde is", async () => {
  const haal = nep({
    "/instance-type": { "instance-types": [{ id: "t", family: "standard", size: "small", cpus: 2, memory: 2 * 1024 ** 3 }] }, "/instance": { instances: [{ id: "i1", "elastic-ips": [{ id: "e1" }] }] },
    "/instance/i1": { id: "i1", name: "eigen", state: "running", "instance-type": { id: "t" }, "disk-size": 25, "public-ip": "3.3.3.3", "security-groups": [{ id: "g" }], "elastic-ips": [{ id: "e1" }] },
    "/security-group": { "security-groups": [{ id: "g", name: "eigen-cloud", rules: [{ "flow-direction": "ingress", protocol: "tcp", "start-port": 25, "end-port": 25 }] }] }, "/elastic-ip": { "elastic-ips": [{ id: "e1", ip: "4.4.4.4" }] },
  });
  const g = await verzamel((lees) => leesExoscale((_zone, pad) => haal(pad), lees, ["de-fra-1", "at-vie-1"]));
  bevat(een(g, "server", "de-fra-1/i1"), { type: "standard.small", cpus: 2, ramGb: 2, gb: 25 });
  assert.deepEqual(g.onderdelen.filter((o) => o.soort === "firewall").map((o) => o.nummer), ["g"]);
  assert.ok(een(g, "server", "at-vie-1/i1").aan!.some((x) => isDeepStrictEqual(x, { soort: "firewall", nummer: "g" })));
  assert.equal(een(g, "adres", "de-fra-1/e1").stand, "vast");
});

test("OpenStack: formaten en firewalls komen uit een andere lijst, en een netwerk van de aanbieder telt niet mee", async () => {
  const haal = nep({
    "/servers/detail": { servers: [{ id: "s", name: "eigen", status: "ACTIVE", flavor: { id: "f" }, metadata: { cluster: "thuis" }, addresses: { net: [{ addr: "8.1.1.1", version: 4 }, { addr: "10.0.0.2", version: 4 }] }, security_groups: [{ name: "eigen-cloud" }], "os-extended-volumes:volumes_attached": [{ id: "v" }] }] },
    "/flavors/detail": { flavors: [{ id: "f", name: "b2-7", vcpus: 2, ram: 7168, disk: 50 }] }, "/security-groups": { security_groups: [{ id: "g", name: "eigen-cloud", security_group_rules: [{ direction: "ingress", ethertype: "IPv4", protocol: "tcp", port_range_min: 80, port_range_max: 443 }] }] },
    "/volumes/detail": { volumes: [{ id: "v", name: "", size: 20, status: "in-use", attachments: [{ server_id: "s" }], bootable: "true" }] }, "/networks": { networks: [{ id: "n1", name: "van mij" }, { id: "n2", name: "extern", "router:external": true }] },
  });
  const g = await verzamel((lees) => leesOpenstack((_d, _r, pad) => haal(pad), lees, ["AMS"]));
  bevat(een(g, "server"), { nummer: "AMS/s", type: "b2-7", cpus: 2, ramGb: 7, feiten: { ipv4: ["8.1.1.1"], prive: ["10.0.0.2"] }, labels: { cluster: "thuis" } });
  assert.deepEqual(een(g, "server").aan, [{ soort: "schijf", nummer: "AMS/v" }, { soort: "firewall", nummer: "AMS/g" }]);
  assert.equal(g.onderdelen.filter((o) => o.soort === "netwerk").length, 1);
  assert.deepEqual(g.gemist, []);
});

test("OVHcloud, IONOS en deSEC", async () => {
  const p = "/cloud/project/p1";
  const o = await verzamel((lees) => leesOvh(nep({ [`${p}/instance`]: [{ id: "i", name: "eigen", status: "ACTIVE", region: "GRA11", flavorId: "f", ipAddresses: [{ ip: "2.2.2.2", type: "public", version: 4 }] }], [`${p}/flavor`]: [{ id: "f", name: "d2-4", vcpus: 2, ram: 4000, disk: 50 }], [`${p}/volume`]: [{ id: "v", name: "v", size: 10, status: "available", region: "GRA11", attachedTo: [] }] }), lees, "p1"));
  bevat(een(o, "server"), { stand: "aan", type: "d2-4", feiten: { ipv4: ["2.2.2.2"] } }); assert.equal(een(o, "schijf").stand, "los");
  const i = await verzamel((lees) => leesIonos(nep({
    "/datacenters": { items: [{ id: "dc", metadata: { state: "AVAILABLE" }, properties: { name: "eigen", location: "de/fra", description: "eigen-cloud cluster=thuis node=n3" } }] },
    "/datacenters/dc/servers": { items: [{ id: "srv", properties: { name: "eigen", cores: 2, ram: 4096, vmState: "RUNNING", type: "ENTERPRISE" }, entities: { volumes: { items: [{ id: "vol", properties: { size: 25 } }] }, nics: { items: [{ properties: { ips: ["6.6.6.6"] } }] } } }] },
    "/datacenters/dc/volumes": { items: [{ id: "vol", properties: { size: 25, type: "SSD", bootServer: "srv", name: "schijf" } }] }, "/ipblocks": { items: [{ id: "blok", properties: { ips: ["6.6.6.6"], location: "de/fra", name: "eigen-cloud thuis n3", ipConsumers: [{ datacenterId: "dc", serverId: "srv" }] } }] },
  }), lees));
  bevat(een(i, "server"), { nummer: "dc", regio: "de-fra", gb: 25, ramGb: 4, labels: { cluster: "thuis", node: "n3" }, feiten: { ipv4: ["6.6.6.6"] } });
  bevat(een(i, "adres"), { stand: "vast", aan: [{ soort: "server", nummer: "dc" }] }); assert.deepEqual(een(i, "schijf").aan, [{ soort: "server", nummer: "dc" }]);
  const d = await verzamel((lees) => leesDesecDns(nep({ "/domains/": [{ name: "x.nl", created: "2026-01-01T00:00:00Z" }, { name: "ander.nl" }], "/domains/x.nl/rrsets/": [{ subname: "cloud", type: "A", records: ["1.2.3.4"] }] }), lees, "x.nl"));
  assert.deepEqual(een(d, "dns", "x.nl").feiten!.records, ["cloud A 1.2.3.4"]); assert.equal(een(d, "dns", "ander.nl").feiten!.records, undefined);
});

test("de vier met een eenvoudige API", async () => {
  const lees = async (id: string, paden: Record<string, unknown>) => verzamel((l) => REST[id](nep(paden), l));
  const c = await lees("cloudscale", { "/servers": [{ uuid: "a", name: "eigen", status: "running", flavor: { slug: "flex-4-1", vcpu_count: 1, memory_gb: 4 }, zone: { slug: "rma1" }, volumes: [{ uuid: "v", size_gb: 10 }], interfaces: [{ type: "public", addresses: [{ version: 4, address: "7.7.7.7" }] }], tags: { cluster: "thuis" } }], "/floating-ips": [{ network: "8.8.8.8/32", server: null }] });
  bevat(een(c, "server"), { type: "flex-4-1", ramGb: 4, gb: 10, regio: "rma1", labels: { cluster: "thuis" }, feiten: { ipv4: ["7.7.7.7"] } }); bevat(een(c, "adres"), { naam: "8.8.8.8", stand: "los" });
  const d = await lees("digitalocean", { "/droplets": { droplets: [{ id: 1, name: "eigen", status: "active", size_slug: "s-1vcpu-2gb", memory: 2048, vcpus: 1, disk: 50, region: { slug: "ams3" }, tags: ["cluster:thuis"], networks: { v4: [{ type: "public", ip_address: "1.1.1.2" }, { type: "private", ip_address: "10.0.0.1" }] }, volume_ids: ["v"] }], links: {} }, "/volumes": { volumes: [{ id: "v", name: "v", size_gigabytes: 5, droplet_ids: [1] }] } });
  bevat(een(d, "server"), { nummer: "1", type: "s-1vcpu-2gb", ramGb: 2, regio: "ams3", labels: { cluster: "thuis" }, feiten: { ipv4: ["1.1.1.2"], prive: ["10.0.0.1"] } }); assert.deepEqual(een(d, "schijf").aan, [{ soort: "server", nummer: "1" }]);
  const v = await lees("vultr", { "/instances": { instances: [{ id: "x", label: "eigen", status: "active", power_status: "running", plan: "vc2-1c-2gb", ram: 2048, vcpu_count: 1, disk: 55, region: "ams", main_ip: "2.2.2.3", tags: [] }] }, "/blocks": { blocks: [{ id: "b", label: "", size_gb: 40, attached_to_instance: "" }] } });
  bevat(een(v, "server"), { stand: "aan", type: "vc2-1c-2gb", naam: "eigen" }); assert.equal(een(v, "schijf").stand, "los");
  const a = await lees("akamai", { "/linode/instances": { data: [{ id: 3, label: "eigen", status: "running", type: "g6-standard-1", region: "nl-ams", ipv4: ["3.3.3.4", "192.168.1.2"], ipv6: "2a01::1/128", specs: { vcpus: 1, memory: 2048, disk: 51200 }, created: "2026-12-01T10:00:00" }], page: 1, pages: 1 }, "/networking/ips": { data: [{ address: "3.3.3.4", public: true, type: "ipv4", linode_id: 3, rdns: "x.y" }], page: 1, pages: 1 } });
  bevat(een(a, "server"), { gb: 50, ramGb: 2, feiten: { ipv4: ["3.3.3.4"], ipv6: ["2a01::1"], prive: ["192.168.1.2"] } }); assert.deepEqual(een(a, "adres").aan, [{ soort: "server", nummer: "3" }]);
});

test("AWS, Azure en Google", async () => {
  const aws: Record<string, any[]> = {
    DescribeInstances: [{ instancesSet: [{ instanceId: "i-1", instanceType: "t3a.medium", instanceState: { name: "running" }, launchTime: "2026-12-01T00:00:00Z", ipAddress: "3.1.1.1", privateIpAddress: "172.31.0.4", placement: { availabilityZone: "eu-central-1a" }, blockDeviceMapping: [{ ebs: { volumeId: "vol-1" } }], groupSet: [{ groupId: "sg-1" }], tagSet: [{ key: "cluster", value: "thuis" }, { key: "Name", value: "eigen" }] }] }],
    DescribeInstanceTypes: [{ instanceType: "t3a.medium", vCpuInfo: { defaultVCpus: "2" }, memoryInfo: { sizeInMiB: "4096" } }], DescribeVolumes: [{ volumeId: "vol-1", size: "30", volumeType: "gp3", status: "in-use", encrypted: "true", attachmentSet: [{ instanceId: "i-1", deleteOnTermination: "true" }] }],
    DescribeSecurityGroups: [{ groupId: "sg-1", groupName: "eigen-cloud", ipPermissions: [{ ipProtocol: "tcp", fromPort: "443", toPort: "443" }], ipPermissionsEgress: [{ ipProtocol: "-1" }] }], DescribeAddresses: [{ allocationId: "eip", publicIp: "3.9.9.9" }],
  };
  const w = await verzamel((lees) => leesAws(async (_r, actie) => aws[actie] ?? [], lees, ["eu-central-1"]));
  bevat(een(w, "server"), { nummer: "eu-central-1/i-1", naam: "eigen", cpus: 2, ramGb: 4, stand: "aan" }); bevat(een(w, "schijf"), { gb: 30, stand: "vast", feiten: { versleuteld: true, "wis-mee": true } });
  assert.deepEqual(een(w, "firewall").feiten!.regels, ["in|ja|tcp|443", "uit|ja||"]); assert.equal(een(w, "adres").stand, "los");

  const g = "/subscriptions/x/resourceGroups/Eigen-Cloud-thuis-n1/providers", az: Record<string, any[]> = {
    "/providers/Microsoft.Compute/virtualMachines": [{ id: `${g}/Microsoft.Compute/virtualMachines/eigen`, name: "eigen", location: "westeurope", tags: { cluster: "thuis" }, properties: { hardwareProfile: { vmSize: "Standard_B2ats_v2" }, storageProfile: { osDisk: { diskSizeGB: 32, managedDisk: { id: `${g}/Microsoft.Compute/disks/os` } } }, instanceView: { statuses: [{ code: "PowerState/running" }] } } }],
    "/providers/Microsoft.Compute/disks": [{ id: `${g}/Microsoft.Compute/disks/os`, name: "os", managedBy: `${g}/Microsoft.Compute/virtualMachines/eigen`, properties: { diskSizeGB: 32, diskState: "Attached" }, sku: { name: "StandardSSD_LRS" } }],
    "/providers/Microsoft.Network/networkInterfaces": [{ id: `${g}/Microsoft.Network/networkInterfaces/nic`, properties: { virtualMachine: { id: `${g}/Microsoft.Compute/virtualMachines/eigen` } } }],
    "/providers/Microsoft.Network/publicIPAddresses": [{ id: `${g}/Microsoft.Network/publicIPAddresses/ip`, name: "ip", properties: { ipAddress: "20.1.1.1", ipConfiguration: { id: `${g}/Microsoft.Network/networkInterfaces/nic/ipConfigurations/een` } } }],
  };
  const z = await verzamel((lees) => leesAzure(async (pad) => az[pad.split("?")[0]] ?? [], lees));
  bevat(een(z, "server"), { nummer: "eigen-cloud-thuis-n1", stand: "aan", type: "Standard_B2ats_v2", aan: [{ soort: "schijf", nummer: "eigen-cloud-thuis-n1/os" }] });
  bevat(een(z, "adres"), { naam: "20.1.1.1", aan: [{ soort: "server", nummer: "eigen-cloud-thuis-n1" }] });

  const u = "https://compute.googleapis.com/compute/v1/projects/p", goog: Record<string, any[]> = {
    instances: [{ name: "eigen", zone: `${u}/zones/europe-west4-a`, status: "RUNNING", machineType: `${u}/zones/europe-west4-a/machineTypes/e2-small`, disks: [{ source: `${u}/zones/europe-west4-a/disks/eigen`, diskSizeGb: "25" }], networkInterfaces: [{ network: `${u}/global/networks/default`, networkIP: "10.1.0.2", accessConfigs: [{ natIP: "34.1.1.1" }] }], metadata: { items: [{ key: "startup-script", value: "geheim=1" }] } }],
    disks: [{ name: "eigen", zone: `${u}/zones/europe-west4-a`, sizeGb: "25", status: "READY", type: `${u}/zones/europe-west4-a/diskTypes/pd-balanced`, users: [`${u}/zones/europe-west4-a/instances/eigen`] }], firewalls: [{ name: "eigen-cloud", network: `${u}/global/networks/default`, direction: "INGRESS", allowed: [{ IPProtocol: "tcp", ports: ["25", "443"] }] }],
  };
  const n = await verzamel((lees) => leesGoogle(async (wat) => goog[wat] ?? [], async (wat) => goog[wat] ?? [], lees));
  bevat(een(n, "server"), { nummer: "europe-west4-a/eigen", type: "e2-small", gb: 25, feiten: { ipv4: ["34.1.1.1"] } }); assert.ok(een(n, "server").aan!.some((x) => isDeepStrictEqual(x, { soort: "schijf", nummer: "europe-west4-a/eigen" })));
  assert.deepEqual(een(n, "firewall").feiten!.regels, ["in|ja|tcp|25, 443"]);
  // Het opstartscript van een server staat bij Google als naam en waarde naast elkaar.
  assert.ok(!JSON.stringify(schoon(een(n, "server").ruw)).includes("geheim=1"));
});

test("van een geheim blijft alleen staan dat het er is: wat zo heet, en wat je cloud zelf als geheim kent", () => {
  const geheim = geheimenIn({ hetzner: { token: "abcdefghijklmnop1234", image: "ubuntu-24.04-heel-lang" } }, [{ secretKey: "zzzzzzzzzzzzzzzzzzzz", bucket: "mijn-hele-lange-bucket" }]);
  assert.deepEqual([...geheim], ["abcdefghijklmnop1234", "zzzzzzzzzzzzzzzzzzzz"]);
  const x = schoon({ naam: "a", root_password: "hallo", "user-data": "#cloud-config", description: "sleutel abcdefghijklmnop1234", public_key: "ssh-ed25519 AAAA", vnc: { host: "h", password: "x" }, leeg: null, pem: "-----BEGIN RSA PRIVATE KEY-----\nx", items: [{ key: "adminPassword", value: "x1" }, { key: "cluster", value: "thuis" }] }, geheim) as Record<string, any>;
  bevat(x, { naam: "a", root_password: WEG, "user-data": WEG, description: WEG, public_key: "ssh-ed25519 AAAA", vnc: WEG, leeg: null, pem: WEG, items: [{ key: "adminPassword", value: WEG }, { key: "cluster", value: "thuis" }] });
  assert.deepEqual(plat({ a: { b: 1, c: ["x", "y"], d: [{ e: true }], leeg: [] } }), [["a.b", "1"], ["a.c", "x, y"], ["a.d.1.e", "true"]]);
  assert.equal(regel("in", true, "tcp", 443), "in|ja|tcp|443");
});
