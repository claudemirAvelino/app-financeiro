import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Checagem rápida de cookie; a validação real da sessão acontece em requireUser().
export function proxy(request: NextRequest) {
  const hasSession = request.cookies.has("fin_session");
  const { pathname } = request.nextUrl;
  const isAuthPage = pathname === "/login" || pathname === "/cadastro" || pathname.startsWith("/.well-known/oauth-");
  if (!hasSession && !isAuthPage) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api/|_next/|favicon.ico|icon|apple-icon|manifest.webmanifest|.*\\.png$|.*\\.svg$).*)"],
};
