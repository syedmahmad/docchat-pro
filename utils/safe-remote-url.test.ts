import { beforeEach, describe, expect, it, vi } from "vitest";

const lookupMock = vi.fn();
vi.mock("node:dns/promises", () => ({
  default: { lookup: (...args: unknown[]) => lookupMock(...args) },
  lookup: (...args: unknown[]) => lookupMock(...args),
}));

const undiciFetchMock = vi.fn();
vi.mock("undici", async (importOriginal) => {
  const actual = await importOriginal<typeof import("undici")>();
  return { ...actual, fetch: (...args: unknown[]) => undiciFetchMock(...args) };
});

const { assertPublicHttpUrl, fetchPinned, createPinnedLookup } = await import("./safe-remote-url");

beforeEach(() => {
  lookupMock.mockReset();
  undiciFetchMock.mockReset();
});

describe("assertPublicHttpUrl", () => {
  it("rejects non-http(s) protocols", async () => {
    await expect(assertPublicHttpUrl(new URL("file:///etc/passwd"))).rejects.toThrow(/http and https/i);
  });

  it("rejects localhost by hostname", async () => {
    await expect(assertPublicHttpUrl(new URL("http://localhost:3000"))).rejects.toThrow(/private network/i);
  });

  it("rejects a private IPv4 literal", async () => {
    await expect(assertPublicHttpUrl(new URL("http://192.168.1.1/"))).rejects.toThrow(/private network/i);
  });

  it("rejects a loopback IPv4 literal", async () => {
    await expect(assertPublicHttpUrl(new URL("http://127.0.0.1/"))).rejects.toThrow(/private network/i);
  });

  it("accepts a public IPv4 literal without a DNS lookup", async () => {
    const addresses = await assertPublicHttpUrl(new URL("http://93.184.216.34/"));
    expect(addresses).toEqual([{ address: "93.184.216.34", family: 4 }]);
    expect(lookupMock).not.toHaveBeenCalled();
  });

  it("rejects a hostname that resolves only to private addresses (DNS rebinding target)", async () => {
    lookupMock.mockResolvedValue([{ address: "10.0.0.5", family: 4 }]);
    await expect(assertPublicHttpUrl(new URL("http://evil.example.com/"))).rejects.toThrow(
      /private network/i,
    );
  });

  it("accepts a hostname that resolves to a public address", async () => {
    lookupMock.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const addresses = await assertPublicHttpUrl(new URL("http://example.com/"));
    expect(addresses).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });

  it("rejects when any resolved address is private, even if others are public", async () => {
    lookupMock.mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
      { address: "169.254.169.254", family: 4 },
    ]);
    await expect(assertPublicHttpUrl(new URL("http://mixed.example.com/"))).rejects.toThrow(
      /private network/i,
    );
  });
});

describe("createPinnedLookup", () => {
  it("hands back exactly the validated addresses, ignoring the hostname it's asked to resolve", () => {
    const addresses = [{ address: "93.184.216.34", family: 4 }];
    const lookup = createPinnedLookup(addresses);

    const callback = vi.fn();
    lookup("attacker-controlled-hostname.test", {}, callback);

    expect(callback).toHaveBeenCalledWith(null, [{ address: "93.184.216.34", family: 4 }]);
  });
});

describe("fetchPinned", () => {
  it("fetches through a dispatcher pinned to the validated addresses", async () => {
    undiciFetchMock.mockResolvedValue(new Response("ok"));

    const addresses = [{ address: "93.184.216.34", family: 4 }];
    const url = new URL("http://example.com/");
    await fetchPinned(url, addresses, { redirect: "manual" });

    expect(undiciFetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = undiciFetchMock.mock.calls[0] as [URL, { redirect: string; dispatcher: unknown }];
    expect(calledUrl).toBe(url);
    expect(init.redirect).toBe("manual");
    expect(init.dispatcher).toBeDefined();
  });
});
