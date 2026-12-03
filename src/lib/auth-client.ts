import { createAuthClient } from "better-auth/react";

/** Browser-side calls go through /api/auth, where sign-in attempts are rate limited. */
export const authClient = createAuthClient();
