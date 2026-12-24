import { describe, expect, it } from "vitest";
import { isPublicAddress, refusePrivateAddresses } from "../src/crawler/address.js";

describe("isPublicAddress", () => {
  it.each(["8.8.8.8", "172.15.255.255", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "2a00:1450:4001::200e"])("%s is public", (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
  it.each([
    "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "127.9.9.9", "169.254.169.254", "172.16.0.1", "172.31.255.255",
    "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "fe80::1", "fe80::1%eth0", "fc00::1", "fd12::1", "ff02::1", "2001:db8::1", "2002:7f00:1::",
    "::ffff:127.0.0.1", "::ffff:8.8.8.8", "64:ff9b::7f00:1",
  ])("%s is not", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
});

describe("refusePrivateAddresses", () => {
  it.each(["http://localhost/", "http://127.0.0.1:8080/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "http://[::ffff:10.0.0.1]/"])(
    "refuses %s",
    async (url) => expect(await refusePrivateAddresses(url)).toContain("private"),
  );
  it("allows public addresses and leaves unknown hosts to the browser", async () => {
    expect(await refusePrivateAddresses("https://8.8.8.8/")).toBeUndefined();
    expect(await refusePrivateAddresses("https://does-not-exist.invalid/")).toBeUndefined();
  });
});
