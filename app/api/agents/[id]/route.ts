import { NextResponse } from "next/server"
import {
  validateAgentInput,
  type AgentApprovalRecord,
  type AgentRunRecord,
} from "@/lib/agents"
import {
  getAgentApiContext,
  loadOwnedAgent,
  type AgentRow,
} from "@/lib/agents-server"
import { getAgentToolCatalog } from "@/lib/agent-tool-registry"

export const dynamic = "force-dynamic"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const AGENT_COLUMNS =
  "id,user_id,name,description,system_prompt,model,status,config,created_at,updated_at"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

type RouteContext = {
  params: Promise<{ id: string }>
}

async function getAgentId(context: RouteContext) {
  const { id } = await context.params
  return UUID_PATTERN.test(id) ? id : null
}

export async function GET(_request: Request, routeContext: RouteContext) {
  const context = await getAgentApiContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 })
  }

  const agentId = await getAgentId(routeContext)
  if (!agentId) {
    return NextResponse.json({ error: "Invalid agent ID." }, { status: 400 })
  }

  const { agent, error: agentError } = await loadOwnedAgent(
    context.supabase,
    agentId,
    context.user.id,
    context.user.email ?? null,
  )

  if (agentError) {
    console.error("Could not load agent details.", agentError)
    return NextResponse.json({ error: "Could not load agent details." }, { status: 500 })
  }
  if (!agent) {
    return NextResponse.json({ error: "Agent not found." }, { status: 404 })
  }

  const { data: runs, error: runsError } = await context.supabase
    .from("agent_runs")
    .select("id,status,model,prompt,output,error,steps,usage,started_at,completed_at,created_at")
    .eq("user_id", context.user.id)
    .eq("agent_id", agentId)
    .order("created_at", { ascending: false })
    .limit(50)
    .returns<AgentRunRecord[]>()

  if (runsError) {
    console.error("Could not load agent execution history.", runsError)
    return NextResponse.json({ error: "Could not load agent execution history." }, { status: 500 })
  }

  const runIds = (runs ?? []).map((run) => run.id)
  let approvals: AgentApprovalRecord[] = []
  if (runIds.length > 0) {
    const { data, error: approvalError } = await context.supabase
      .from("agent_approvals")
      .select("id,agent_run_id,requested_action,context,status,requested_at")
      .eq("user_id", context.user.id)
      .in("agent_run_id", runIds)
      .eq("status", "pending")
      .returns<AgentApprovalRecord[]>()

    if (approvalError) {
      console.error("Could not load agent approvals.", approvalError)
      return NextResponse.json({ error: "Could not load agent approvals." }, { status: 500 })
    }
    approvals = data ?? []
  }

  return NextResponse.json({
    agent,
    history: runs ?? [],
    approvals,
    toolCatalog: getAgentToolCatalog(),
  })
}

export async function PATCH(request: Request, routeContext: RouteContext) {
  const context = await getAgentApiContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 })
  }

  const agentId = await getAgentId(routeContext)
  if (!agentId) {
    return NextResponse.json({ error: "Invalid agent ID." }, { status: 400 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 })
  }
  if (!isRecord(body)) {
    return NextResponse.json({ error: "Agent changes are required." }, { status: 400 })
  }

  const change = body
  if (change.action === "status") {
    if (change.status !== "active" && change.status !== "paused") {
      return NextResponse.json({ error: "Status must be active or paused." }, { status: 400 })
    }

    const { data: updated, error } = await context.supabase
      .from("agents")
      .update({ status: change.status })
      .eq("id", agentId)
      .eq("user_id", context.user.id)
      .select(AGENT_COLUMNS)
      .maybeSingle()
      .returns<AgentRow>()

    if (error) {
      console.error("Could not update agent status.", error)
      return NextResponse.json({ error: "Could not update agent status." }, { status: 500 })
    }
    if (!updated) {
      return NextResponse.json({ error: "Agent not found." }, { status: 404 })
    }

    const { agent, error: loadError } = await loadOwnedAgent(
      context.supabase,
      agentId,
      context.user.id,
      context.user.email ?? null,
    )
    if (loadError || !agent) {
      console.error("Agent status changed but could not be reloaded.", loadError)
      return NextResponse.json({ error: "Agent status changed, but could not be reloaded." }, { status: 500 })
    }
    return NextResponse.json({ agent })
  }

  const validation = validateAgentInput(body)
  if (!validation.success) {
    return NextResponse.json({ error: validation.error }, { status: 400 })
  }

  const { agent: existingAgent, error: lookupError } = await loadOwnedAgent(
    context.supabase,
    agentId,
    context.user.id,
    context.user.email ?? null,
  )
  if (lookupError) {
    console.error("Could not verify agent ownership.", lookupError)
    return NextResponse.json({ error: "Could not save agent." }, { status: 500 })
  }
  if (!existingAgent) {
    return NextResponse.json({ error: "Agent not found." }, { status: 404 })
  }

  const input = validation.value
  const { error } = await context.supabase.rpc("aevon_db_save_agent", {
    p_agent_id: agentId,
    p_name: input.name,
    p_description: input.description,
    p_system_prompt: input.systemInstructions,
    p_model: input.model,
    p_status: existingAgent.status,
    p_config: {
      autonomy_level: input.autonomyLevel,
      require_approval: input.requireApproval,
    },
    p_tool_keys: input.toolKeys,
  })

  if (error) {
    if (error.code === "22023") {
      return NextResponse.json({ error: "Agent details or tool selection are invalid." }, { status: 400 })
    }
    if (error.code === "42501") {
      return NextResponse.json({ error: "Agent not found." }, { status: 404 })
    }
    console.error("Could not save agent.", error)
    return NextResponse.json({ error: "Could not save agent." }, { status: 500 })
  }

  const { agent, error: loadError } = await loadOwnedAgent(
    context.supabase,
    agentId,
    context.user.id,
    context.user.email ?? null,
  )
  if (loadError || !agent) {
    console.error("Agent was saved but could not be loaded.", loadError)
    return NextResponse.json({ error: "Agent was saved, but could not be loaded." }, { status: 500 })
  }

  return NextResponse.json({ agent })
}

export async function DELETE(_request: Request, routeContext: RouteContext) {
  const context = await getAgentApiContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 })
  }

  const agentId = await getAgentId(routeContext)
  if (!agentId) {
    return NextResponse.json({ error: "Invalid agent ID." }, { status: 400 })
  }

  const { data: deleted, error } = await context.supabase
    .from("agents")
    .delete()
    .eq("id", agentId)
    .eq("user_id", context.user.id)
    .select("id")
    .maybeSingle()

  if (error) {
    console.error("Could not delete agent.", error)
    return NextResponse.json({ error: "Could not delete agent." }, { status: 500 })
  }
  if (!deleted) {
    return NextResponse.json({ error: "Agent not found." }, { status: 404 })
  }

  return new Response(null, { status: 204 })
}
