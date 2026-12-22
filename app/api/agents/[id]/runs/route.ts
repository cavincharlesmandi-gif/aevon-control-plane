import type { PostgrestError } from "@supabase/supabase-js"
import { getAgentApiContext } from "@/lib/agents-server"

export const dynamic = "force-dynamic"

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type RouteContext = { params: Promise<{ id: string }> }

function getSupabaseErrorMessage(error: PostgrestError) {
  return [error.code && `Code ${error.code}`, error.message, error.details, error.hint]
    .filter(Boolean)
    .join(" — ")
}

function logSupabaseError(message: string, error: PostgrestError) {
  console.error(message, {
    error,
    message: error.message,
    details: error.details,
    hint: error.hint,
    code: error.code,
  })
}

export async function DELETE(request: Request, routeContext: RouteContext) {
  const context = await getAgentApiContext()
  if (!context) {
    return Response.json({ error: "Authentication required." }, { status: 401 })
  }

  const { id: agentId } = await routeContext.params
  if (!UUID_PATTERN.test(agentId)) {
    return Response.json({ error: "Invalid agent ID." }, { status: 400 })
  }
  if (new URL(request.url).searchParams.get("status") !== "all") {
    return Response.json({ error: "A status=all filter is required to clear execution history." }, { status: 400 })
  }

  const { data: agent, error: agentError } = await context.supabase
    .from("agents")
    .select("id")
    .eq("id", agentId)
    .eq("user_id", context.user.id)
    .maybeSingle()

  if (agentError) {
    logSupabaseError("Could not verify agent ownership before clearing execution history.", agentError)
    return Response.json(
      { error: `Could not verify agent ownership. ${getSupabaseErrorMessage(agentError)}` },
      { status: 500 },
    )
  }
  if (!agent) return Response.json({ error: "Agent not found." }, { status: 404 })

  const { data: deletedRuns, error: deleteError } = await context.supabase
    .from("agent_runs")
    .delete()
    .eq("user_id", context.user.id)
    .eq("agent_id", agentId)
    .select("id")

  if (deleteError) {
    logSupabaseError("Could not clear agent execution history.", deleteError)
    return Response.json(
      {
        error: `Could not clear agent execution history. ${getSupabaseErrorMessage(deleteError)}`,
      },
      { status: deleteError.code === "42501" ? 403 : 500 },
    )
  }

  const deletedRunIds = (deletedRuns ?? []).map((run) => run.id)
  if (deletedRunIds.length === 0) {
    const { data: remainingRuns, error: verifyError } = await context.supabase
      .from("agent_runs")
      .select("id")
      .eq("user_id", context.user.id)
      .eq("agent_id", agentId)
      .limit(1)

    if (verifyError) {
      logSupabaseError("Could not verify cleared agent execution history.", verifyError)
      return Response.json(
        { error: `Could not verify cleared agent execution history. ${getSupabaseErrorMessage(verifyError)}` },
        { status: 500 },
      )
    }
    if ((remainingRuns ?? []).length > 0) {
      return Response.json(
        { error: "Supabase did not delete this history. Verify the agent run deletion migration and owner DELETE policy are applied." },
        { status: 403 },
      )
    }
  }
  return Response.json({ deletedRunIds, deletedCount: deletedRunIds.length })
}
