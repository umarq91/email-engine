import { describe, expect, it } from "vitest";
import { buildGoogleAuthUrl, classifyGmailResponse, classifyNetworkError, GMAIL_SCOPES } from "@/server/sending/providers/gmail";

const now = new Date("2026-03-03T12:00:00Z");
const body = (reason: string, message = "x") => ({ error: { message, errors: [{ reason }] } });

describe("Gmail error classification", () => {
  it("daily sending limit pauses the account for 24h", () => {
    const e = classifyGmailResponse(403, body("dailyLimitExceeded", "Daily sending quota exceeded"), null, now);
    expect(e.kind).toBe("rate_limited");
    expect(e.retryAfter?.toISOString()).toBe("2026-03-04T12:00:00.000Z");
  });
  it("429 honours Retry-After, else waits 15 minutes", () => {
    expect(classifyGmailResponse(429, body("rateLimitExceeded"), "120", now).retryAfter?.toISOString()).toBe("2026-03-03T12:02:00.000Z");
    expect(classifyGmailResponse(429, {}, null, now).retryAfter?.toISOString()).toBe("2026-03-03T12:15:00.000Z");
  });
  it("auth problems require reconnecting", () => {
    expect(classifyGmailResponse(401, body("authError"), null, now).kind).toBe("auth");
    expect(classifyGmailResponse(403, body("insufficientPermissions"), null, now).kind).toBe("auth");
  });
  it("5xx is transient, 400 is permanent", () => {
    expect(classifyGmailResponse(503, body("backendError"), null, now).kind).toBe("transient");
    expect(classifyGmailResponse(400, body("invalidArgument", "Invalid To header"), null, now).kind).toBe("permanent");
  });
  it("never retries when the request may have reached Google", () => {
    const refused = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    expect(classifyNetworkError(refused).kind).toBe("transient");
    const reset = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    expect(classifyNetworkError(reset).kind).toBe("unknown_outcome");
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    expect(classifyNetworkError(timeout).kind).toBe("unknown_outcome");
  });
});

describe("OAuth URL", () => {
  it("requests only the send scope plus identity, offline access", () => {
    process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
    process.env.GOOGLE_CLIENT_SECRET = "test-secret";
    const url = new URL(buildGoogleAuthUrl("state123"));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")?.split(" ")).toEqual(GMAIL_SCOPES);
    expect(GMAIL_SCOPES).not.toContain("https://mail.google.com/");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("state")).toBe("state123");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.outreach-tests.io/api/google/callback");
  });
});
