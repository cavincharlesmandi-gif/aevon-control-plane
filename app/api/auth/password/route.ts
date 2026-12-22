import { createClient, getAuthErrorMessage } from "@/lib/supabase/server"

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Invalid request origin" }, { status: 403 })
  }

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()

  if (authError || !user) {
    return Response.json({ error: "Authentication required" }, { status: 401 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Request body must be valid JSON" }, { status: 400 })
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 })
  }

  const password = (body as Record<string, unknown>).password
  if (
    typeof password !== "string" ||
    password.length < 8 ||
    password.length > 128
  ) {
    return Response.json(
      { error: "Password must be between 8 and 128 characters." },
      { status: 400 },
    )
  }

  const { error } = await supabase.auth.updateUser({ password })
  if (error) {
    return Response.json({ error: getAuthErrorMessage(error.message) }, { status: 400 })
  }

  return Response.json({ success: true }, { headers: { "Cache-Control": "no-store" } })
}
