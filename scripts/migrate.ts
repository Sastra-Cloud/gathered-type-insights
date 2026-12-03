import { closeDb } from "@/db/client";
import { runMigrations } from "@/db/migrate";

runMigrations()
  .then(() => console.log("Migrations applied."))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
