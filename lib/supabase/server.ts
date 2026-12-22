import { createServerClient } from "@supabase/ssr"
import { cookies } from "next/headers"
import { getSafeNextPath } from "@/lib/utils"
import {
  getSupabaseConfig,
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseConfigured,
} from "@/lib/supabase/config"

export async function createClient() {
  const cookieStore = await cookies()

  const { url, key } = getSupabaseConfig()
  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options)
          })
        } catch {
          // Server Components cannot always mutate cookies; proxy refreshes them.
        }
      },
    },
  })
}

export const createSupabaseServerClient = createClient

export { getSafeNextPath }

export const getAuthErrorMessage = (message: string) => {
  const normalized = message.toLowerCase()
  if (normalized.includes("invalid login credentials")) {
    return "Those credentials did not match an account."
  }
  if (normalized.includes("email not confirmed")) {
    return "Confirm your email before signing in."
  }
  if (normalized.includes("password should be at least") || normalized.includes("weak password")) {
    return "Choose a stronger password that meets your account's password requirements."
  }
  if (normalized.includes("rate limit") || normalized.includes("too many requests")) {
    return "Too many attempts. Wait a few minutes and try again."
  }
  return "Authentication could not be completed. Please try again."
}

export const authRedirectUrl = () =>
  process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL ??
  "http://localhost:3000/auth/callback"

export const getServerAuthRedirectUrl = authRedirectUrl
export const getAuthCallbackPath = (next: string | null) => getSafeNextPath(next)

export { getSupabasePublishableKey, getSupabaseUrl, isSupabaseConfigured }
