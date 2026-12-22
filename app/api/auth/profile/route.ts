import { createClient } from "@/lib/supabase/server"

export async function PATCH(request: Request) {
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

  const requestedFullName = (body as Record<string, unknown>).fullName
  const requestedEmail = (body as Record<string, unknown>).email
  if (
    typeof requestedFullName !== "string" ||
    requestedFullName.trim().length > 100 ||
    typeof requestedEmail !== "string" ||
    requestedEmail.trim().length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requestedEmail.trim())
  ) {
    return Response.json(
      { error: "Enter a valid email address and a name of 100 characters or fewer." },
      { status: 400 },
    )
  }

  const email = requestedEmail.trim()
  const emailChangeRequested =
    email.toLowerCase() !== (user.email ?? "").toLowerCase()
  const { data, error } = await supabase.auth.updateUser({
    data: { full_name: requestedFullName.trim() },
    ...(emailChangeRequested
      ? {
          email,
          options: {
            emailRedirectTo: new URL(
              "/auth/callback?next=%2Fprofile",
              request.url,
            ).toString(),
          },
        }
      : {}),
  })

  if (error) {
    return Response.json(
      { error: "Could not update your profile. Please try again." },
      { status: 400 },
    )
  }

  const fullName = data.user.user_metadata.full_name
  return Response.json(
    {
      fullName: typeof fullName === "string" ? fullName : "",
      email: data.user.email ?? user.email ?? "",
      emailConfirmationRequired: emailChangeRequested,
      pendingEmail: emailChangeRequested ? email : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  )
}
