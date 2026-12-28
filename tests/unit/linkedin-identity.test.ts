import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as connect } from "@/app/api/linkedin/connect/route";
import { GET as callback } from "@/app/api/linkedin/callback/route";
import { linkedinConfigured } from "@/server/linkedin-identity";
import { env } from "@/server/env";

const auth = { id: "operator", session: "browser" };
const stateKeys = new Set<string>();
const values = vi.fn(() => ({ onConflictDoUpdate: vi.fn() }));
const fetchMock = vi.fn<typeof fetch>();
vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/session", () => ({ SESSION_COOKIE: "ee_session", requireUser: async () => auth }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: auth.session }) }) }));
vi.mock("@/server/audit", () => ({ audit: vi.fn() }));
vi.mock("@/server/db", () => ({ db: { insert: () => ({ values }) } }));
vi.mock("ioredis", () => ({
  default: class {
    on() {}
    async connect() {}
    disconnect() {}
    async set(key: string, value: string, expiry: string, seconds: number, nx: string) {
      expect([value, expiry, seconds, nx]).toEqual(["1", "EX", 600, "NX"]);
      stateKeys.add(key);
      return "OK";
    }
    async getdel(key: string) { return stateKeys.delete(key) ? "1" : null; }
  },
}));

function location(response: Response) {
  return new URL(response.headers.get("location")!);
}
async function authorize() {
  const url = location(await connect());
  const request = new URL(url.searchParams.get("redirect_uri")!);
  request.searchParams.set("state", url.searchParams.get("state")!);
  request.searchParams.set("code", "grant");
  return request;
}
async function finish(url: URL) {
  return location(await callback(new Request(url))).href;
}
const failed = "https://app.outreach-tests.io/linkedin?connection=error";
const linked = "https://app.outreach-tests.io/linkedin?connection=success";

describe("LinkedIn identity connection", () => {
  beforeEach(() => {
    auth.id = "operator";
    auth.session = "browser";
    stateKeys.clear();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(env(), "LINKEDIN_CLIENT_ID", "get").mockReturnValue("client");
    vi.spyOn(env(), "LINKEDIN_CLIENT_SECRET", "get").mockReturnValue("private");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    values.mockClear();
    fetchMock.mockReset();
  });

  it("requires credentials", async () => {
    vi.spyOn(env(), "LINKEDIN_CLIENT_SECRET", "get").mockReturnValue("");
    expect(linkedinConfigured()).toBe(false);
    expect(location(await connect()).href).toBe(failed);
    expect(stateKeys.size).toBe(0);
  });

  it("requires a secure callback", async () => {
    vi.spyOn(env(), "APP_URL", "get").mockReturnValue("http://app.outreach-tests.io");
    expect(linkedinConfigured()).toBe(false);
    expect(location(await connect()).search).toBe("?connection=error");
    expect(stateKeys.size).toBe(0);
  });

  it("requests only the identity scopes using the configured origin", async () => {
    const url = location(await connect());
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("scope")).toBe("openid profile email");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.outreach-tests.io/api/linkedin/callback");
    expect(url.searchParams.get("client_id")).toBe("client");
    expect(url.href).not.toContain("private");
    expect(url.searchParams.get("state")).toHaveLength(43);
  });

  it("binds state to user and browser, and consumes it exactly once", async () => {
    const url = await authorize();
    auth.id = "another";
    expect(await finish(url)).toBe(failed);
    auth.id = "operator";
    auth.session = "another";
    expect(await finish(url)).toBe(failed);
    expect(fetchMock).not.toHaveBeenCalled();
    auth.session = "browser";
    fetchMock.mockResolvedValueOnce(Response.json({ access_token: "access", id_token: "discard" }))
      .mockResolvedValueOnce(Response.json({ sub: "123", name: "A", email: "a@example.com", email_verified: true }));
    expect((await Promise.all([finish(url), finish(url)])).sort()).toEqual([failed, linked]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe("https://www.linkedin.com/oauth/v2/accessToken");
    const tokenOptions = fetchMock.mock.calls[0][1];
    expect(tokenOptions).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    expect(Object.fromEntries(tokenOptions?.body as URLSearchParams)).toEqual({
      grant_type: "authorization_code", code: "grant", client_id: "client", client_secret: "private",
      redirect_uri: "https://app.outreach-tests.io/api/linkedin/callback",
    });
    expect(fetchMock.mock.calls[1]).toEqual(["https://api.linkedin.com/v2/userinfo",
      expect.objectContaining({ headers: { Authorization: "Bearer access" }, redirect: "error", cache: "no-store" })]);
    expect(values).toHaveBeenCalledExactlyOnceWith({
      userId: "operator", subject: "123", name: "A", email: "a@example.com",
    });
  });

  it.each([{}, { email: "a@example.com" }, { email: "a@example.com", email_verified: false }])(
    "discards an unverified or missing email %j", async (profile) => {
      fetchMock.mockResolvedValueOnce(Response.json({ access_token: "access" }))
        .mockResolvedValueOnce(Response.json({ sub: "123", name: "A", ...profile }));
      expect(await finish(await authorize())).toBe(linked);
      expect(values).toHaveBeenCalledWith(expect.objectContaining({ email: "" }));
    },
  );

  it("consumes state on denial and hides provider details", async () => {
    const url = await authorize();
    url.searchParams.set("error", "private");
    expect(await finish(url)).toBe(failed);
    url.searchParams.delete("error");
    expect(await finish(url)).toBe(failed);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(values).not.toHaveBeenCalled();
  });

  it("rejects invalid profiles without exposing errors or writing to the database", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ access_token: "access" }))
      .mockResolvedValueOnce(Response.json({ name: "missing subject", email: "private" }));
    expect(await finish(await authorize())).toBe(failed);
    expect(values).not.toHaveBeenCalled();
  });

  it("rejects a failed token exchange without echoing the response", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: "private" }, { status: 400 }));
    expect(await finish(await authorize())).toBe(failed);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(values).not.toHaveBeenCalled();
  });
});
