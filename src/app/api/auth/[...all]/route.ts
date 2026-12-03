import { auth } from "@/lib/auth";

/** Better Auth's endpoints: sign-in, sign-out and session. Its own rate limiter guards them. */
export function GET(request: Request) {
  return auth().handler(request);
}

export function POST(request: Request) {
  return auth().handler(request);
}
