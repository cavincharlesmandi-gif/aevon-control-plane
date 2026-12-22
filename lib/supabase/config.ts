const urlVariable = "NEXT_PUBLIC_SUPABASE_URL"
const publishableKeyVariable = "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
const anonKeyVariable = "NEXT_PUBLIC_SUPABASE_ANON_KEY"

const getConfiguredUrl = () => process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
const getConfiguredKey = () =>
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()

const isServiceRoleKey = (key: string) => {
  if (key.startsWith("sb_secret_")) return true

  const payload = key.split(".")[1]
  if (!payload) return false

  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/")
    const decoded = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="))
    return JSON.parse(decoded).role === "service_role"
  } catch {
    return false
  }
}

export function getSupabaseConfig() {
  const url = getConfiguredUrl()
  const key = getConfiguredKey()

  if (!url || !key) {
    const missing = [
      !url && urlVariable,
      !key && `${publishableKeyVariable} (or ${anonKeyVariable})`,
    ].filter(Boolean)
    throw new Error(
      `Missing Supabase environment variable(s): ${missing.join(", ")}. Add them to .env.local.`,
    )
  }

  if (isServiceRoleKey(key)) {
    throw new Error(
      `Use a Supabase publishable or anon key for ${publishableKeyVariable} / ${anonKeyVariable}; service_role and secret keys must not be used by browser clients.`,
    )
  }

  return { url, key }
}

export const isSupabaseConfigured = () => Boolean(getConfiguredUrl() && getConfiguredKey())
export const getSupabaseUrl = getConfiguredUrl
export const getSupabasePublishableKey = getConfiguredKey
