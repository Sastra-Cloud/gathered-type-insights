import { isPasswordCompromised } from "better-auth/plugins/haveibeenpwned";

export const MIN_PASSWORD_LENGTH = 15;
export const MAX_PASSWORD_LENGTH = 128;

export async function passwordProblem(password: string, bootstrap = false) {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  try {
    if (await isPasswordCompromised(password)) return "This password appeared in a data breach. Choose a different password.";
  } catch {
    if (!bootstrap) return "The password could not be checked for breaches. Try again later.";
    console.warn("[auth] Password breach check unavailable during admin bootstrap or recovery.");
  }
  return null;
}
