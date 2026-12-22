import { getAgentApiContext } from "@/lib/agents-server"

export const dynamic = "force-dynamic"

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type RouteContext = { params: Promise<{ id: string }> }

export async function POST(_request: Request, routeContext: RouteContext) {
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
    .select("id,status")
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle()

  if (loadError) {
    console.error("Could not load agent run for cancellation.", loadError)
    return Response.json({ error: "Could not cancel agent run." }, { status: 500 })
  }
  if (!run) return Response.json({ error: "Agent run not found." }, { status: 404 })
  if (!["queued", "running", "awaiting_approval"].includes(run.status)) {
    return Response.json({ error: "This agent run is no longer active." }, { status: 409 })
  }

  const now = new Date().toISOString()
  const { data: cancelled, error: updateError } = await context.supabase
    .from("agent_runs")
    .update({
      status: "cancelled",
      cancelled_at: now,
      completed_at: now,
      execution_context: null,
    })
    .eq("id", id)
    .eq("user_id", context.user.id)
    .in("status", ["queued", "running", "awaiting_approval"])
    .select("id")
    .maybeSingle()

  if (updateError) {
    console.error("Could not cancel agent run.", updateError)
    return Response.json(
      { error: "Could not cancel agent run. Confirm the execution database migration is applied." },
      { status: 500 },
    )
  }
  if (!cancelled) {
    return Response.json({ error: "This agent run is no longer active." }, { status: 409 })
  }

  if (run.status === "awaiting_approval") {
    const { data: pendingApprovals, error: approvalLoadError } = await context.supabase
      .from("agent_approvals")
      .select("id")
      .eq("user_id", context.user.id)
      .eq("agent_run_id", id)
      .eq("status", "pending")

    if (approvalLoadError) {
      console.error("Could not load pending approvals for cancelled run.", approvalLoadError)
      return Response.json({ error: "Run was cancelled, but its approval could not be updated." }, { status: 500 })
    }

    for (const approval of pendingApprovals ?? []) {
      const { error } = await context.supabase.rpc("aevon_db_decide_approval", {
        p_approval_id: approval.id,
        p_decision: "cancelled",
        p_note: "Agent run cancelled by its owner.",
      })
      if (error) {
        console.error("Could not cancel approval for cancelled run.", error)
        return Response.json({ error: "Run was cancelled, but its approval could not be updated." }, { status: 500 })
      }
    }
  }

  const { error: stepUpdateError } = await context.supabase
    .from("agent_run_steps")
    .update({
      status: "cancelled",
      message: "Agent run cancelled by its owner.",
      completed_at: now,
    })
    .eq("user_id", context.user.id)
    .eq("agent_run_id", id)
    .in("status", ["queued", "running", "awaiting_approval"])

  if (stepUpdateError) {
    console.error("Could not mark agent execution steps as cancelled.", stepUpdateError)
    return Response.json({ error: "Run was cancelled, but its execution steps could not be updated." }, { status: 500 })
  }

  return Response.json({ status: "cancelled" })
}
