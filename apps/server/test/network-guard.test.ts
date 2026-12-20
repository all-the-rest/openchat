import { describe, expect, it } from "vitest"
import { assertPublicEndpoint, isPublicIpAddress } from "../src/network-guard"

/**
 * #189: a push endpoint is user-controlled, so the BFF must refuse to reach
 * the deployment's own network through it.
 */
describe("public endpoint guard", () => {
  it("classifies IPv4 and IPv6 addresses", () => {
    for (const address of [
      "8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "::ffff:808:808",
    ]) {
      expect(isPublicIpAddress(address)).toBe(true)
    }
    for (const address of [
      "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254",
      "172.16.0.1", "192.168.1.1", "224.0.0.1", "::", "::1", "fd00::1",
      "fe80::1", "::ffff:127.0.0.1",
      // The same peer in other spellings: classification is binary, not textual.
      "::ffff:7f00:1", "0:0:0:0:0:ffff:7f00:1", "::ffff:a00:1", "::7f00:1",
    ]) {
      expect(isPublicIpAddress(address)).toBe(false)
    }
    expect(isPublicIpAddress("not-an-ip")).toBe(false)
  })

  it("rejects non-https, embedded credentials, unresolvable and private hosts", async () => {
    await expect(assertPublicEndpoint("http://push.test/a", async () => ["8.8.8.8"]))
      .rejects.toThrow(/https/)
    await expect(assertPublicEndpoint("https://user:pw@push.test/a", async () => ["8.8.8.8"]))
      .rejects.toThrow(/credentials/)
    await expect(assertPublicEndpoint("https://push.test/a", async () => []))
      .rejects.toThrow(/resolve/)
    await expect(assertPublicEndpoint("https://push.test/a", async () => ["127.0.0.1"]))
      .rejects.toThrow(/public/)
    // One private address among public ones fails closed.
    await expect(assertPublicEndpoint("https://push.test/a", async () => ["8.8.8.8", "10.0.0.1"]))
      .rejects.toThrow(/public/)
  })

  it("accepts a public endpoint and checks IP literals without DNS", async () => {
    await expect(assertPublicEndpoint("https://push.test/a", async () => ["8.8.8.8"]))
      .resolves.toBeInstanceOf(URL)
    await expect(assertPublicEndpoint("https://127.0.0.1/a", async () => {
      throw new Error("DNS must not run for a literal")
    })).rejects.toThrow(/public/)
  })
})
