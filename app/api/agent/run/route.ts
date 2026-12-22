import { AGENT_MODELS, AUTONOMY_LEVELS } from "@/lib/agents"
import {
  createAgentSseResponse,
  executeAgentRun,
  getGoogleApiKey,
  type AgentExecutionPayload,
  type AgentExecutionSettings,
} from "@/lib/agent-execution"
import { isAgentToolKey } from "@/lib/agent-tool-registry"
import { getAgentApiContext } from "@/lib/agents-server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 120

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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

export async function POST(request: Request) {
  const context = await getAgentApiContext()
  if (!context) {
    return Response.json({ error: "Authentication required." }, { status: 401 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 })
  }
  if (!isRecord(body)) {
    return Response.json({ error: "Request body must be a JSON object." }, { status: 400 })
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : ""
  if (!prompt || prompt.length > 20_000) {
    return Response.json(
      { error: "Prompt is required and must be 20,000 characters or fewer." },
      { status: 400 },
    )
  }
  if (typeof body.agentId !== "string" || !UUID_PATTERN.test(body.agentId)) {
    return Response.json({ error: "A valid agent ID is required." }, { status: 400 })
  }
  if (!process.env.AEVON_AGENT_EXECUTION_SECRET || process.env.AEVON_AGENT_EXECUTION_SECRET.length < 32) {
    return Response.json(
      { error: "Agent execution signing is not configured on the server." },
      { status: 503 },
    )
  }
  if (!getGoogleApiKey()) {
    return Response.json(
      { error: "Google AI credentials are not configured on the server." },
      { status: 503 },
    )
  }

  const { data: row, error: agentError } = await context.supabase
    .from("agents")
    .select("id,user_id,system_prompt,model,status,config")
    .eq("id", body.agentId)
    .eq("user_id", context.user.id)
    .maybeSingle()

  if (agentError) {
    console.error("Could not load agent for execution.", agentError)
    return Response.json({ error: "Could not load agent." }, { status: 500 })
  }
  if (!row) return Response.json({ error: "Agent not found." }, { status: 404 })
  if (row.status !== "active") {
    return Response.json({ error: "Activate this agent before running it." }, { status: 409 })
  }
  if (
    typeof row.system_prompt !== "string" ||
    !row.system_prompt.trim() ||
    typeof row.model !== "string" ||
    !AGENT_MODELS.some((model) => model.id === row.model)
  ) {
    return Response.json(
      { error: "Configure valid system instructions and a supported AI model first." },
      { status: 409 },
    )
  }

  const { data: configuredTools, error: toolsError } = await context.supabase
    .from("agent_tools")
    .select("tool_key,enabled")
    .eq("user_id", context.user.id)
    .eq("agent_id", row.id)

  if (toolsError) {
    console.error("Could not load agent tool configuration.", toolsError)
    return Response.json({ error: "Could not load agent tool configuration." }, { status: 500 })
  }

  const settings = getAgentSettings(row.config)
  const agent: AgentExecutionSettings = {
    id: row.id,
    systemPrompt: row.system_prompt,
    model: row.model,
    toolKeys: (configuredTools ?? [])
      .filter((tool) => tool.enabled && isAgentToolKey(tool.tool_key))
      .map((tool) => tool.tool_key),
    ...settings,
  }

  const startedAt = new Date().toISOString()
  const { data: run, error: insertError } = await context.supabase
    .from("agent_runs")
    .insert({
      user_id: context.user.id,
      agent_id: row.id,
      prompt,
      model: row.model,
      status: "running",
      steps: [],
      usage: {},
      messages: [{ role: "user", content: prompt }],
      started_at: startedAt,
    })
    .select("id")
    .single()

  if (insertError || !run) {
    console.error("Could not create agent run.", insertError)
    return Response.json(
      { error: "Could not create agent run. Confirm the execution database migration is applied." },
      { status: 500 },
    )
  }

  const payload: AgentExecutionPayload = {
    version: 1,
    runId: run.id,
    agentId: row.id,
    messages: [{ role: "user", content: prompt }],
    stepsUsed: 0,
    toolCallsUsed: 0,
    executionMs: 0,
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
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
      }),
    request.signal,
  )
}
