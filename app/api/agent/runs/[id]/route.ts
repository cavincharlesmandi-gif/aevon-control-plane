import type { PostgrestError } from "@supabase/supabase-js"
import { getAgentApiContext } from "@/lib/agents-server"

export const dynamic = "force-dynamic"

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type RouteContext = { params: Promise<{ id: string }> }

function logSupabaseError(message: string, error: PostgrestError) {
  console.error(message, {
    error,
    message: error.message,
    details: error.details,
    hint: error.hint,
    code: error.code,
  })
}

function getSupabaseErrorMessage(error: PostgrestError) {
  return [error.code && `Code ${error.code}`, error.message, error.details, error.hint]
    .filter(Boolean)
    .join(" — ")
}

export async function DELETE(_request: Request, routeContext: RouteContext) {
  const context = await getAgentApiContext()
  if (!context) {
    return Response.json({ error: "Authentication required." }, { status: 401 })
  }

  const { id } = await routeContext.params
  if (!UUID_PATTERN.test(id)) {
    return Response.json({ error: "Invalid run ID." }, { status: 400 })
  }

  const { data: run, error: loadError } = await context.supabase
    .from("agent_runs")
    .select("id")
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle()

  if (loadError) {
    logSupabaseError("Could not load agent run for deletion.", loadError)
    return Response.json(
      { error: `Could not load agent run. ${getSupabaseErrorMessage(loadError)}` },
      { status: 500 },
    )
  }
  if (!run) return Response.json({ error: "Agent run not found." }, { status: 404 })

  const { data: deleted, error: deleteError } = await context.supabase
    .from("agent_runs")
    .delete()
    .eq("id", id)
    .eq("user_id", context.user.id)
    .select("id")
    .maybeSingle()

  if (deleteError) {
    logSupabaseError("Could not delete agent run.", deleteError)
    if (deleteError.code === "42501") {
      return Response.json(
        {
          error: `Supabase denied run deletion. Apply the latest agent run deletion migration. ${getSupabaseErrorMessage(deleteError)}`,
        },
        { status: 403 },
      )
    }
    return Response.json(
      { error: `Could not delete agent run. ${getSupabaseErrorMessage(deleteError)}` },
      { status: 500 },
    )
  }
  if (!deleted) {
    const { data: currentRun, error: verifyError } = await context.supabase
      .from("agent_runs")
      .select("id,status")
      .eq("id", id)
      .eq("user_id", context.user.id)
      .maybeSingle()

    if (verifyError) {
      logSupabaseError("Could not verify agent run deletion.", verifyError)
      return Response.json(
        { error: `Could not verify agent run deletion. ${getSupabaseErrorMessage(verifyError)}` },
        { status: 500 },
      )
    }
    if (!currentRun) return Response.json({ deletedRunId: id })
    return Response.json(
      {
        error: "Supabase did not delete this run. Verify the agent run deletion migration and owner DELETE policy are applied.",
      },
      { status: 403 },
    )
  }

  return Response.json({ deletedRunId: deleted.id })
}
