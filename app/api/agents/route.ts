import { NextResponse } from "next/server"
import {
  validateAgentInput,
} from "@/lib/agents"
import {
  getAgentApiContext,
  loadOwnedAgent,
  toAgentRecord,
  type AgentRow,
  type AgentToolRow,
} from "@/lib/agents-server"
import { getAgentToolCatalog } from "@/lib/agent-tool-registry"

export const dynamic = "force-dynamic"

const AGENT_COLUMNS =
  "id,user_id,name,description,system_prompt,model,status,config,created_at,updated_at"

export async function GET() {
  const context = await getAgentApiContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 })
  }

  const { data: agents, error: agentsError } = await context.supabase
    .from("agents")
    .select(AGENT_COLUMNS)
    .eq("user_id", context.user.id)
    .order("created_at", { ascending: false })
    .returns<AgentRow[]>()

  if (agentsError) {
    console.error("Could not load agents.", {
      code: agentsError.code,
      message: agentsError.message,
      details: agentsError.details,
      hint: agentsError.hint,
    })
    return NextResponse.json({ error: "Could not load agents." }, { status: 500 })
  }

  const rows = agents ?? []
  let tools: AgentToolRow[] = []
  if (rows.length > 0) {
    const { data, error } = await context.supabase
      .from("agent_tools")
      .select("id,user_id,agent_id,tool_key,display_name,enabled")
      .eq("user_id", context.user.id)
      .in("agent_id", rows.map((agent) => agent.id))
      .returns<AgentToolRow[]>()

    if (error) {
      console.error("Could not load agent tools.", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      })
      return NextResponse.json({ error: "Could not load agent tools." }, { status: 500 })
    }
    tools = data ?? []
  }

  const toolsByAgent = new Map<string, AgentToolRow[]>()
  for (const tool of tools) {
    const current = toolsByAgent.get(tool.agent_id) ?? []
    current.push(tool)
    toolsByAgent.set(tool.agent_id, current)
  }

  return NextResponse.json({
    agents: rows.map((agent) =>
      toAgentRecord(agent, toolsByAgent.get(agent.id) ?? [], context.user.email ?? null),
    ),
    toolCatalog: getAgentToolCatalog(),
  })
}

export async function POST(request: Request) {
  const context = await getAgentApiContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 })
  }

  const validation = validateAgentInput(body)
  if (!validation.success) {
    return NextResponse.json({ error: validation.error }, { status: 400 })
  }

  const input = validation.value
  const { data: agentId, error } = await context.supabase.rpc("aevon_db_save_agent", {
    p_agent_id: null,
    p_name: input.name,
    p_description: input.description,
    p_system_prompt: input.systemInstructions,
    p_model: input.model,
    p_status: "draft",
    p_config: {
      autonomy_level: input.autonomyLevel,
      require_approval: input.requireApproval,
    },
    p_tool_keys: input.toolKeys,
  })

  if (error || typeof agentId !== "string") {
    if (error?.code === "22023") {
      return NextResponse.json({ error: "Agent details or tool selection are invalid." }, { status: 400 })
    }
    console.error("Could not create agent.", error)
    return NextResponse.json({ error: "Could not create agent." }, { status: 500 })
  }

  const { agent, error: loadError } = await loadOwnedAgent(
    context.supabase,
    agentId,
    context.user.id,
    context.user.email ?? null,
  )

  if (loadError || !agent) {
    console.error("Agent was created but could not be loaded.", loadError)
    return NextResponse.json({ error: "Agent was created, but could not be loaded." }, { status: 500 })
  }

  return NextResponse.json({ agent }, { status: 201 })
}
