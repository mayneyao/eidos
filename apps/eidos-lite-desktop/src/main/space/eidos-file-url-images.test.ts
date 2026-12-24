import { describe, expect, it, vi } from "vitest"

import {
  RemoteUrlResourceCache,
  isProxySyntheticUrlImageAddress,
  isPublicUrlImageAddress,
} from "./eidos-file-url-images"

describe("Eidos Lite network image policy", () => {
  it("accepts public addresses", () => {
    expect(isPublicUrlImageAddress("8.8.8.8")).toBe(true)
    expect(isPublicUrlImageAddress("2606:4700:4700::1111")).toBe(true)
  })

  it.each([
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.0.1",
    "198.18.0.1",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "2001:db8::1",
    "fc00::1",
    "fe80::1",
  ])("rejects non-public address %s", (address) => {
    expect(isPublicUrlImageAddress(address)).toBe(false)
  })

  it("recognizes only the RFC 2544 range used by synthetic proxy DNS", () => {
    expect(isProxySyntheticUrlImageAddress("198.18.0.1")).toBe(true)
    expect(isProxySyntheticUrlImageAddress("198.19.255.254")).toBe(true)
    expect(isProxySyntheticUrlImageAddress("198.20.0.1")).toBe(false)
    expect(isProxySyntheticUrlImageAddress("192.168.1.1")).toBe(false)
    expect(isProxySyntheticUrlImageAddress("2606:4700:4700::1111")).toBe(false)
  })

  it("caches remote resources with LRU eviction and deduplicates concurrent loads", async () => {
    const cache = new RemoteUrlResourceCache({
      entriesMax: 2,
      bytesMax: 10,
      ttlMs: 60_000,
    })
    let resolveFirst!: (bytes: Uint8Array) => void
    const loader = vi.fn(
      () =>
        new Promise<Uint8Array>((resolve) => {
          resolveFirst = resolve
        })
    )
    const firstA = cache.getOrLoad(
      "image:https://cdn.example.com/a.jpg",
      10,
      loader
    )
    const firstB = cache.getOrLoad(
      "image:https://cdn.example.com/a.jpg",
      10,
      loader
    )
    expect(loader).toHaveBeenCalledOnce()
    const bytesA = new Uint8Array([1, 2, 3, 4])
    resolveFirst(bytesA)
    await expect(firstA).resolves.toBe(bytesA)
    await expect(firstB).resolves.toBe(bytesA)

    // Subsequent lookup hits cache without invoking loader
    await expect(
      cache.getOrLoad("image:https://cdn.example.com/a.jpg", 10, loader)
    ).resolves.toBe(bytesA)
    expect(loader).toHaveBeenCalledOnce()

    // Filling past byte budget evicts oldest entry
    const bytesB = new Uint8Array([5, 6, 7, 8, 9, 10])
    const bytesC = new Uint8Array([11, 12, 13, 14, 15])
    await cache.getOrLoad(
      "image:https://cdn.example.com/b.jpg",
      10,
      async () => bytesB
    )
    await cache.getOrLoad(
      "image:https://cdn.example.com/c.jpg",
      10,
      async () => bytesC
    )
    const reloadA = vi.fn(async () => new Uint8Array([9, 9]))
    await cache.getOrLoad("image:https://cdn.example.com/a.jpg", 10, reloadA)
    expect(reloadA).toHaveBeenCalledOnce()
  })
})
