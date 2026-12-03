import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Sends a browser with no session cookie to the sign-in page. This is only a fast first filter:
 * pages and actions verify the session against the database themselves (`requireUser`), and API
 * routes check their own credentials.
 */
export function proxy(request: NextRequest) {
  const cookie = getSessionCookie(request, { cookiePrefix: "insights" });
  if (cookie) return NextResponse.next();
  const login = new URL("/login", request.url);
  const destination = request.nextUrl.pathname + request.nextUrl.search;
  if (destination !== "/") login.searchParams.set("next", destination);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!login|api/|_next/|favicon.ico|icon|apple-icon|branding/|fonts/|themes/|robots.txt).*)"],
};
