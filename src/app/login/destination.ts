/**
 * Where to go after signing in: the requested page only if it resolves to this site. The value
 * is resolved the way the browser will resolve it, so tricks such as a tab between two slashes
 * cannot turn it into another host.
 */
export function safeDestination(next: string | null, origin: string) {
  if (!next) return "/";
  try {
    const url = new URL(next, origin);
    return url.origin === origin && !/^\/[/\\]/.test(url.pathname) ? `${url.pathname}${url.search}${url.hash}` : "/";
  } catch {
    return "/";
  }
}
