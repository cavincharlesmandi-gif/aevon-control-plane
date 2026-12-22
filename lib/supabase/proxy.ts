import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { getSafeNextPath } from "@/lib/utils"
import { getSupabaseConfig } from "@/lib/supabase/config"

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request })
  const redirectWithSession = (url: URL) => {
    const redirectResponse = NextResponse.redirect(url)
    response.cookies.getAll().forEach((cookie) => redirectResponse.cookies.set(cookie))
    return redirectResponse
  }
  const { url, key } = getSupabaseConfig()
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })

  const { data: { user } } = await supabase.auth.getUser()
  const pathname = request.nextUrl.pathname
  const isProtectedPath = ["/workspace", "/agents", "/profile"].some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  )
  const isAuthPage = pathname === "/auth/login"

  if (isProtectedPath && !user) {
    const url = request.nextUrl.clone()
    url.pathname = "/auth/login"
    url.search = ""
    url.searchParams.set("next", `${pathname}${request.nextUrl.search}`)
    return redirectWithSession(url)
  }

  if (isAuthPage && user) {
    const url = request.nextUrl.clone()
    url.pathname = getSafeNextPath(request.nextUrl.searchParams.get("next"))
    url.search = ""
    return redirectWithSession(url)
  }

  return response
}
