import { createBrowserClient } from "@supabase/ssr"
import { getSafeNextPath } from "@/lib/utils"
import { getSupabaseConfig } from "@/lib/supabase/config"

let client: ReturnType<typeof createBrowserClient> | undefined

export function createClient() {
  if (client) return client

  const { url, key } = getSupabaseConfig()
  client = createBrowserClient(url, key)

  return client
}

export const authRedirectUrl = () =>
  process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL ?? `${window.location.origin}/auth/callback`

export { getSafeNextPath }

export const authRedirectUrlFor = (nextPath: string) => {
  const callbackUrl = new URL(authRedirectUrl())
  callbackUrl.searchParams.set("next", getSafeNextPath(nextPath))
  return callbackUrl.toString()
}

export const getAuthErrorMessage = (message: string) => {
  const normalized = message.toLowerCase()
  if (normalized.includes("invalid login credentials")) {
    return "Those credentials did not match an account."
  }
  if (normalized.includes("email not confirmed")) {
    return "Confirm your email before signing in."
  }
  if (normalized.includes("user already registered") || normalized.includes("already been registered")) {
    return "An account with this email already exists. Sign in or reset your password."
  }
  if (normalized.includes("password should be at least") || normalized.includes("weak password")) {
    return "Choose a stronger password that meets your account's password requirements."
  }
  if (normalized.includes("rate limit") || normalized.includes("too many requests")) {
    return "Too many attempts. Wait a few minutes and try again."
  }
  if (normalized.includes("network") || normalized.includes("fetch")) {
    return "Unable to reach the authentication service. Check your connection and try again."
  }
  return "Authentication could not be completed. Please try again."
}
