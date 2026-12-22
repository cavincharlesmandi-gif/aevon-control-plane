import { NextResponse } from "next/server"
import { createClient, getSafeNextPath } from "@/lib/supabase/server"

export async function GET(request: Request) {
  const url = new URL(request.url)
  const code = url.searchParams.get("code")
  const next = getSafeNextPath(url.searchParams.get("next"))

  if (!code) {
    const loginUrl = new URL("/auth/login", url.origin)
    if (url.searchParams.has("error") || url.searchParams.has("error_code")) {
      loginUrl.searchParams.set(
        "error",
        next === "/auth/reset-password" ? "password_reset_expired" : "verification_failed",
      )
    }
    return NextResponse.redirect(loginUrl)
  }

  const supabase = await createClient()
  const { error } = await supabase.auth.exchangeCodeForSession(code)

  if (error) {
    const loginUrl = new URL("/auth/login", url.origin)
    loginUrl.searchParams.set(
      "error",
      next === "/auth/reset-password" ? "password_reset_expired" : "verification_failed",
    )
    return NextResponse.redirect(loginUrl)
  }

  return NextResponse.redirect(new URL(next, url.origin))
}
