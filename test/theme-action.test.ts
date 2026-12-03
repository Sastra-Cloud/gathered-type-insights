import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";
import { chooseTheme } from "@/app/(dashboard)/account/theme-action";
import { user } from "@/db/schema";

const mocks = vi.hoisted(() => ({
  currentUser: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/lib/guard", () => ({ currentUser: mocks.currentUser }));
vi.mock("@/db/client", () => ({ db: () => ({ update: mocks.update }) }));
vi.mock("next/cache", () => ({ refresh: mocks.refresh }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.update.mockReturnValue({ set: mocks.set });
  mocks.set.mockReturnValue({ where: mocks.where });
});

it("refuses a theme change without a session", async () => {
  mocks.currentUser.mockResolvedValue(null);
  expect((await chooseTheme("signal")).message).toMatch(/Sign in/);
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it("refuses a theme outside the selectable registry", async () => {
  mocks.currentUser.mockResolvedValue({ id: "member", admin: false });
  expect((await chooseTheme("standard")).message).toMatch(/available theme/);
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it("updates only the signed-in member's theme and refreshes the dashboard", async () => {
  mocks.currentUser.mockResolvedValue({ id: "member", admin: false });
  await expect(chooseTheme("night-sky")).resolves.toEqual({});
  expect(mocks.update).toHaveBeenCalledExactlyOnceWith(user);
  expect(mocks.set).toHaveBeenCalledExactlyOnceWith({ theme: "night-sky" });
  expect(mocks.where).toHaveBeenCalledExactlyOnceWith(eq(user.id, "member"));
  expect(mocks.refresh).toHaveBeenCalledOnce();
});
