import { NextResponse } from "next/server"
import { AGENT_TOOLS } from "@/lib/agents"
import {
  getAgentApiContext,
  loadOwnedAgent,
} from "@/lib/agents-server"

export const dynamic = "force-dynamic"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type RouteContext = {
  params: Promise<{ id: string }>
}

export async function POST(_request: Request, routeContext: RouteContext) {
  const context = await getAgentApiContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 })
  }

  const { id } = await routeContext.params
  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json({ error: "Invalid agent ID." }, { status: 400 })
  }

  const { agent: source, error: sourceError } = await loadOwnedAgent(
    context.supabase,
    id,
    context.user.id,
    context.user.email ?? null,
  )

  if (sourceError) {
    console.error("Could not load agent for duplication.", sourceError)
    return NextResponse.json({ error: "Could not duplicate agent." }, { status: 500 })
  }
  if (!source) {
    return NextResponse.json({ error: "Agent not found." }, { status: 404 })
  }

  const supportedToolKeys = new Set<string>(AGENT_TOOLS.map((tool) => tool.key))
  const toolKeys = source.enabled_tools
    .map((tool) => tool.key)
    .filter((key) => supportedToolKeys.has(key))
  const { data: duplicateId, error } = await context.supabase.rpc("aevon_db_save_agent", {
    p_agent_id: null,
    p_name: `${source.name} copy`.slice(0, 120),
    p_description: source.description,
    p_system_prompt: source.system_instructions,
    p_model: source.model,
    p_status: "draft",
    p_config: {
      autonomy_level: source.autonomy_level,
      require_approval: source.require_approval,
    },
    p_tool_keys: toolKeys,
  })

  if (error || typeof duplicateId !== "string") {
    console.error("Could not duplicate agent.", error)
    return NextResponse.json({ error: "Could not duplicate agent." }, { status: 500 })
  }

  const { agent, error: loadError } = await loadOwnedAgent(
    context.supabase,
    duplicateId,
    context.user.id,
    context.user.email ?? null,
  )
  if (loadError || !agent) {
    console.error("Agent was duplicated but could not be loaded.", loadError)
    return NextResponse.json({ error: "Agent was duplicated, but could not be loaded." }, { status: 500 })
  }

  return NextResponse.json({ agent }, { status: 201 })
}
