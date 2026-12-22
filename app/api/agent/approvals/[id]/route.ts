import { type ToolApprovalResponse } from "ai"
import { AGENT_MODELS, AUTONOMY_LEVELS } from "@/lib/agents"
import {
  createAgentSseResponse,
  executeAgentRun,
  getGoogleApiKey,
  verifyAgentExecutionPayload,
  type AgentExecutionSettings,
} from "@/lib/agent-execution"
import { isAgentToolKey } from "@/lib/agent-tool-registry"
import { getAgentApiContext } from "@/lib/agents-server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 120

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type RouteContext = { params: Promise<{ id: string }> }
type ApprovalRow = {
  id: string
  user_id: string
  agent_run_id: string
  requested_action: string
  context: unknown
  status: "pending" | "approved" | "rejected" | "cancelled"
}
type RunRow = {
  id: string
  agent_id: string | null
  status: string
  output: string | null
  execution_context: unknown
}
type RunApprovalDecision = {
  context: unknown
  status: "pending" | "approved" | "rejected" | "cancelled"
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function getAgentSettings(configValue: unknown): Pick<
  AgentExecutionSettings,
  "autonomyLevel" | "requireApproval"
> {
  const config = isRecord(configValue) ? configValue : {}
  const autonomyLevel = AUTONOMY_LEVELS.some((level) => level.id === config.autonomy_level)
    ? (config.autonomy_level as AgentExecutionSettings["autonomyLevel"])
    : "balanced"
  return {
    autonomyLevel,
    requireApproval: config.require_approval === true,
  }
}

export async function POST(request: Request, routeContext: RouteContext) {
  const context = await getAgentApiContext()
  if (!context) {
    return Response.json({ error: "Authentication required." }, { status: 401 })
  }

  const { id } = await routeContext.params
  if (!UUID_PATTERN.test(id)) {
    return Response.json({ error: "Invalid approval ID." }, { status: 400 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 })
  }
  if (!isRecord(body) || (body.decision !== "approved" && body.decision !== "rejected")) {
    return Response.json({ error: "Decision must be approved or rejected." }, { status: 400 })
  }
  if (body.note !== undefined && (typeof body.note !== "string" || body.note.length > 2000)) {
    return Response.json({ error: "Approval note must be 2,000 characters or fewer." }, { status: 400 })
  }

  const { data: approval, error: approvalError } = await context.supabase
    .from("agent_approvals")
    .select("id,user_id,agent_run_id,requested_action,context,status")
    .eq("id", id)
    .eq("user_id", context.user.id)
    .maybeSingle()
    .returns<ApprovalRow>()

  if (approvalError) {
    console.error("Could not load agent approval.", approvalError)
    return Response.json({ error: "Could not load approval." }, { status: 500 })
  }
  if (!approval) return Response.json({ error: "Approval not found." }, { status: 404 })
  if (approval.status === "cancelled") {
    return Response.json({ error: "This approval was cancelled." }, { status: 409 })
  }

  const { data: run, error: runError } = await context.supabase
    .from("agent_runs")
    .select("id,agent_id,status,output,execution_context")
    .eq("id", approval.agent_run_id)
    .eq("user_id", context.user.id)
    .maybeSingle()
    .returns<RunRow>()

  if (runError) {
    console.error("Could not load run for agent approval.", runError)
    return Response.json({ error: "Could not load agent run." }, { status: 500 })
  }
  if (!run || !run.agent_id) return Response.json({ error: "Agent run is no longer available." }, { status: 404 })
  if (run.status !== "awaiting_approval") {
    return Response.json({ error: "Agent run is no longer waiting for approval." }, { status: 409 })
  }

  const approvalContext = isRecord(approval.context) ? approval.context : null
  const payload = verifyAgentExecutionPayload(run.execution_context, run.id, run.agent_id)
  if (
    !payload ||
    !payload.pendingApprovals?.length ||
    !approvalContext ||
    !payload.pendingApprovals.some(
      (pending) =>
        approvalContext.ai_approval_id === pending.approvalId &&
        approvalContext.tool_call_id === pending.toolCallId,
    )
  ) {
    console.error("Agent approval continuation context did not verify.", { runId: run.id })
    return Response.json({ error: "The agent approval context is invalid." }, { status: 409 })
  }

  const decision = body.decision
  if (approval.status === "pending") {
    const { error } = await context.supabase.rpc("aevon_db_decide_approval", {
      p_approval_id: approval.id,
      p_decision: decision,
      p_note: typeof body.note === "string" ? body.note.trim() || null : null,
    })
    if (error) {
      console.error("Could not record agent approval decision.", error)
      return Response.json({ error: "Could not record approval decision." }, { status: 409 })
    }
  } else if (approval.status !== decision) {
    return Response.json({ error: "This approval already has a different decision." }, { status: 409 })
  }

  const { data: runApprovals, error: runApprovalsError } = await context.supabase
    .from("agent_approvals")
    .select("context,status")
    .eq("user_id", context.user.id)
    .eq("agent_run_id", run.id)
    .returns<RunApprovalDecision[]>()

  if (runApprovalsError) {
    console.error("Could not verify agent approval decisions.", runApprovalsError)
    return Response.json({ error: "Could not verify agent approval decisions." }, { status: 500 })
  }
  const decisions = payload.pendingApprovals.map((pending) =>
    runApprovals?.find(
      (item) =>
        isRecord(item.context) &&
        item.context.ai_approval_id === pending.approvalId &&
        item.context.tool_call_id === pending.toolCallId,
    ),
  )
  if (decisions.some((item) => !item)) {
    return Response.json({ error: "The agent approval context is incomplete." }, { status: 409 })
  }
  if (decisions.some((item) => item?.status === "pending")) {
    return Response.json({ pending: true, status: "awaiting_approval" })
  }
  if (decisions.some((item) => item?.status === "cancelled")) {
    return Response.json({ error: "An approval for this run was cancelled." }, { status: 409 })
  }

  const { data: agentRow, error: agentError } = await context.supabase
    .from("agents")
    .select("id,system_prompt,model,status,config")
    .eq("id", run.agent_id)
    .eq("user_id", context.user.id)
    .maybeSingle()

  if (agentError) {
    console.error("Could not load agent to resume execution.", agentError)
    return Response.json({ error: "Could not resume agent execution." }, { status: 500 })
  }
  if (!agentRow || agentRow.status !== "active") {
    return Response.json({ error: "Activate the agent before resuming this run." }, { status: 409 })
  }
  if (
    typeof agentRow.system_prompt !== "string" ||
    !agentRow.system_prompt.trim() ||
    typeof agentRow.model !== "string" ||
    !AGENT_MODELS.some((model) => model.id === agentRow.model)
  ) {
    return Response.json({ error: "Agent configuration is no longer valid." }, { status: 409 })
  }
  if (!getGoogleApiKey()) {
    return Response.json({ error: "Google AI credentials are not configured on the server." }, { status: 503 })
  }

  const { data: configuredTools, error: toolsError } = await context.supabase
    .from("agent_tools")
    .select("tool_key,enabled")
    .eq("user_id", context.user.id)
    .eq("agent_id", run.agent_id)

  if (toolsError) {
    console.error("Could not load agent tool configuration to resume.", toolsError)
    return Response.json({ error: "Could not resume agent execution." }, { status: 500 })
  }

  const { error: runUpdateError } = await context.supabase
    .from("agent_runs")
    .update({ status: "running" })
    .eq("id", run.id)
    .eq("user_id", context.user.id)
    .eq("status", "awaiting_approval")
    .select("id")
    .single()

  if (runUpdateError) {
    console.error("Could not resume agent run.", runUpdateError)
    return Response.json({ error: "This agent run could not be resumed." }, { status: 409 })
  }

  const approvalResponses: ToolApprovalResponse[] = payload.pendingApprovals.map((pending, index) => ({
    type: "tool-approval-response",
    approvalId: pending.approvalId,
    approved: decisions[index]?.status === "approved",
    ...(pending.approvalId === approvalContext.ai_approval_id
      ? { reason: typeof body.note === "string" ? body.note.trim().slice(0, 2000) : undefined }
      : {}),
  }))
  payload.messages.push({ role: "tool", content: approvalResponses })
  delete payload.pendingApprovals

  const settings = getAgentSettings(agentRow.config)
  const agent: AgentExecutionSettings = {
    id: agentRow.id,
    systemPrompt: agentRow.system_prompt,
    model: agentRow.model,
    toolKeys: (configuredTools ?? [])
      .filter((tool) => tool.enabled && isAgentToolKey(tool.tool_key))
      .map((tool) => tool.tool_key),
    ...settings,
  }

  return createAgentSseResponse(
    run.id,
    (emit, signal, abortRun) =>
      executeAgentRun({
        supabase: context.supabase,
        userId: context.user.id,
        runId: run.id,
        agent,
        payload,
        signal,
        abortRun,
        emit,
        initialOutput: run.output ?? "",
      }),
    request.signal,
  )
}
