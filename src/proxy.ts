import { NextResponse } from "next/server";
import { auth } from "@/auth";

// Sends signed-out visitors to the sign-in page and keeps the session's org check fresh.
// API routes are excluded: each checks the session itself, and skipping the proxy avoids its
// 10MB request-body buffer (long chats send their full history).
export default auth((req) => {
  if (!req.auth) {
    return NextResponse.redirect(new URL("/signin", req.url));
  }
});

export const config = {
  matcher: ["/((?!api/|signin|_next/static|_next/image|favicon.ico|robots.txt).*)"],
};
