import type { User } from "@supabase/supabase-js"
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js"
import {
  AUTONOMY_LEVELS,
  getAgentToolLabel,
  type AgentRecord,
} from "@/lib/agents"
import { getAgentToolAvailability } from "@/lib/agent-tool-registry"
import { createClient } from "@/lib/supabase/server"

export type AgentRow = {
  id: string
  user_id: string
  name: string
  description: string | null
  system_prompt: string
  model: string | null
  status: AgentRecord["status"]
  config: unknown
  created_at: string
  updated_at: string
}

export type AgentToolRow = {
  id: string
  user_id: string
  agent_id: string
  tool_key: string
  display_name: string
  enabled: boolean
}

type AgentApiContext = {
  supabase: SupabaseClient
  user: User
}

export type LoadedAgent = {
  agent: AgentRecord | null
  error: PostgrestError | null
}

export async function getAgentApiContext(): Promise<AgentApiContext | null> {
  const supabase = await createClient()
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()

  if (error || !user) return null
  return { supabase, user }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function toAgentRecord(
  row: AgentRow,
  tools: AgentToolRow[],
  ownerEmail: string | null,
): AgentRecord {
  const config = isRecord(row.config) ? row.config : {}
  const autonomyLevel =
    AUTONOMY_LEVELS.find((level) => level.id === config.autonomy_level)?.id ?? "balanced"

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    system_instructions: row.system_prompt,
    model: row.model ?? "",
    status: row.status,
    autonomy_level: autonomyLevel,
    require_approval: config.require_approval === true,
    enabled_tools: tools
      .filter((tool) => tool.enabled)
      .map((tool) => {
        const availability = getAgentToolAvailability(tool.tool_key)
        return {
          key: tool.tool_key,
          label: getAgentToolLabel(tool.tool_key, tool.display_name),
          enabled: true,
          available: availability.available,
          availability_reason: availability.unavailableReason,
        }
      }),
    owner_email: ownerEmail,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export async function loadOwnedAgent(
  supabase: SupabaseClient,
  agentId: string,
  userId: string,
  ownerEmail: string | null,
): Promise<LoadedAgent> {
  const { data: row, error: agentError } = await supabase
    .from("agents")
    .select("id,user_id,name,description,system_prompt,model,status,config,created_at,updated_at")
    .eq("id", agentId)
    .eq("user_id", userId)
    .maybeSingle()
    .returns<AgentRow>()

  if (agentError || !row) return { agent: null, error: agentError }

  const { data: tools, error: toolsError } = await supabase
    .from("agent_tools")
    .select("id,user_id,agent_id,tool_key,display_name,enabled")
    .eq("agent_id", agentId)
    .eq("user_id", userId)
    .returns<AgentToolRow[]>()

  if (toolsError) return { agent: null, error: toolsError }
  return { agent: toAgentRecord(row, tools ?? [], ownerEmail), error: null }
}
