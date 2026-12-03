import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/collect/route";
import { backfill, collectNow } from "@/app/(dashboard)/sources/actions";
import { addPerson, changePassword, removePerson } from "@/app/(dashboard)/account/actions";
import { passwordProblem } from "@/lib/password";

const mocks = vi.hoisted(() => ({
  currentUser: vi.fn(), run: vi.fn(), auth: vi.fn(), breached: vi.fn(),
}));
vi.mock("@/lib/guard", () => ({ currentUser: mocks.currentUser }));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/collect/run", () => ({ runCollection: mocks.run }));
vi.mock("better-auth/plugins/haveibeenpwned", () => ({ isPasswordCompromised: mocks.breached }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.run.mockResolvedValue({ locked: false, results: [] });
});
afterEach(() => vi.unstubAllEnvs());

it("authorizes and validates a collection before starting it", async () => {
  const token = "x".repeat(32);
  const post = (query = "", given?: string) => POST(new Request("https://example.com/api/collect" + query, {
    method: "POST",
    headers: given ? { authorization: `Bearer ${given}` } : undefined,
  }));
  for (const value of [undefined, "short"]) {
    vi.stubEnv("COLLECT_TOKEN", value);
    expect((await post("", token)).status).toBe(404);
  }
  vi.stubEnv("COLLECT_TOKEN", token);
  for (const response of [await post(), await post("", "wrong"), await post("?token=" + token)]) {
    expect(response.status).toBe(401);
  }
  for (const query of ["?days=-1", "?from=bad", "?to=bad", "?source=bad"]) {
    expect((await post(query, token)).status).toBe(400);
  }
  expect(mocks.run).not.toHaveBeenCalled();
  const valid = await post("?days=2&source=ga4", token);
  expect(valid.status).toBe(202);
  expect(valid.headers.get("cache-control")).toBe("no-store");
  expect(mocks.run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ days: 2, sources: ["ga4"] }));
});

it("only starts dashboard collections for an admin", async () => {
  for (const user of [null, { admin: false }]) {
    mocks.currentUser.mockResolvedValue(user);
    await collectNow();
  }
  expect(mocks.run).not.toHaveBeenCalled();
  mocks.currentUser.mockResolvedValue({ admin: true });
  await collectNow();
  expect(mocks.run).toHaveBeenCalledExactlyOnceWith({ trigger: "manual" });
});

describe("backfill", () => {
  const form = (source: string) => {
    const data = new FormData();
    data.set("source", source);
    return data;
  };
  const done = (status = "ok", rows = 1200) => ({ locked: false, results: [{ source: "facebook", status, rows, properties: 7, warnings: [] }] });

  it("only backfills a connected source for an admin, and rechecks the role in the action", async () => {
    vi.stubEnv("META_ACCESS_TOKEN", "token");
    for (const user of [null, { admin: false }]) {
      mocks.currentUser.mockResolvedValue(user);
      expect((await backfill({}, form("facebook"))).message).toMatch(/Sign in|Only an admin/);
    }
    mocks.currentUser.mockResolvedValue({ admin: true });
    expect((await backfill({}, form("nope"))).message).toBe("Choose a source to backfill.");
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "");
    expect((await backfill({}, form("cloudflare"))).message).toMatch(/not connected/);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("reads COLLECT_BACKFILL_DAYS, no further back than the source's API serves", async () => {
    mocks.currentUser.mockResolvedValue({ admin: true });
    mocks.run.mockResolvedValue(done());
    vi.stubEnv("META_ACCESS_TOKEN", "token");
    expect((await backfill({}, form("facebook"))).message).toBe("Backfilled 400 days: 1,200 rows.");
    expect(mocks.run).toHaveBeenLastCalledWith({ trigger: "manual", days: 400, sources: ["facebook"] });
    mocks.run.mockResolvedValue(done("partial", 5));
    expect((await backfill({}, form("facebook"))).message).toBe("Backfilled 400 days: 5 rows, with warnings.");
    mocks.run.mockResolvedValue(done("error", 0));
    expect((await backfill({}, form("facebook"))).message).toBe("The backfill failed. The card shows why.");
    vi.stubEnv("COLLECT_BACKFILL_DAYS", "900");
    await backfill({}, form("facebook"));
    expect(mocks.run).toHaveBeenLastCalledWith(expect.objectContaining({ days: 720 }));
  });

  it("says when another collection holds the lock, or when the run failed", async () => {
    mocks.currentUser.mockResolvedValue({ admin: true });
    vi.stubEnv("META_ACCESS_TOKEN", "token");
    mocks.run.mockResolvedValue({ locked: true, results: [] });
    expect((await backfill({}, form("facebook"))).message).toMatch(/Another collection is running/);
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.run.mockRejectedValue(new Error("database down"));
    expect((await backfill({}, form("facebook"))).message).toMatch(/failed to start/);
  });

  it("leaves a long backfill running in the background", async () => {
    vi.useFakeTimers();
    try {
      mocks.currentUser.mockResolvedValue({ admin: true });
      vi.stubEnv("META_ACCESS_TOKEN", "token");
      mocks.run.mockReturnValue(new Promise(() => {}));
      const pending = backfill({}, form("facebook"));
      await vi.advanceTimersByTimeAsync(1500);
      expect((await pending).message).toMatch(/^Re-reading 400 days in the background/);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("rechecks admin access and refuses short or breached passwords before calling auth", async () => {
  const form = new FormData();
  form.set("name", "Viewer");
  form.set("email", "viewer@example.com");
  mocks.currentUser.mockResolvedValue({ admin: false });
  expect((await addPerson({}, form)).message).toMatch(/Only an admin/);
  expect((await removePerson("other")).message).toMatch(/Only an admin/);
  mocks.currentUser.mockResolvedValue({ admin: true, id: "self" });
  expect((await removePerson("self")).message).toMatch(/own account/);
  form.set("password", "x".repeat(14));
  expect((await addPerson({}, form)).message).toMatch(/15 characters/);
  expect(mocks.breached).not.toHaveBeenCalled();
  form.set("password", "x".repeat(15));
  form.set("newPassword", "x".repeat(15));
  mocks.breached.mockResolvedValue(true);
  expect((await addPerson({}, form)).message).toMatch(/data breach/);
  expect((await changePassword({}, form)).message).toMatch(/data breach/);
  expect(mocks.auth).not.toHaveBeenCalled();
});

it("bounds password length and only permits bootstrap to proceed during an outage", async () => {
  expect(await passwordProblem("x".repeat(129))).toMatch(/128 characters/);
  mocks.breached.mockResolvedValue(false);
  expect(await passwordProblem("x".repeat(128))).toBeNull();
  mocks.breached.mockRejectedValue(new Error("offline"));
  expect(await passwordProblem("x".repeat(15))).toMatch(/Try again later/);
  expect(await passwordProblem("x".repeat(15), true)).toBeNull();
  mocks.breached.mockResolvedValue(true);
  expect(await passwordProblem("x".repeat(15), true)).toMatch(/data breach/);
});
