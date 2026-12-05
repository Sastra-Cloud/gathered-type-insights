import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { reason, storedBackupDetail } from "@/backup/reasons";

it("renders stored operational reasons in Spanish and preserves safe diagnostics", async () => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_INSIGHTS_LANGUAGE_PACK", readFileSync("locales/es.json", "utf8"));
  try {
    const { backupReasonText } = await import("@/app/(dashboard)/account/backup-reasons");
    const stored = storedBackupDetail([
      reason("timeout", { minutes: "60" }),
      reason("retention-lock-lost"),
      reason("cleanup-late-upload", { key: "fixture/db.dump", uploadId: "fixture-upload" }),
      "Storage diagnostic from the provider.",
    ], []);
    const result = backupReasonText(stored);
    expect(result).toContain("superó el límite de 60 minutos");
    expect(result).toContain("Se omitió la retención");
    expect(result).toContain("Comprueba el objeto fixture/db.dump y la carga fixture-upload");
    expect(result).toContain("Storage diagnostic from the provider.");
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
