export const AGENT_MODELS = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite" },
] as const

export const DEFAULT_AGENT_MODEL = AGENT_MODELS[0].id

export const AGENT_TOOLS = [
  {
    key: "calculator",
    label: "Calculator",
    description: "Perform basic addition, subtraction, multiplication, and division.",
  },
  {
    key: "datetime",
    label: "Date and time",
    description: "Get the current time, parse an ISO date, or add a duration.",
  },
  {
    key: "data_analysis",
    label: "Structured data analysis",
    description: "Summarize up to 250 JSON records and numeric fields.",
  },
  {
    key: "web_search",
    label: "Web Search",
    description: "Search the public web with the configured Tavily integration.",
  },
  {
    key: "http_api",
    label: "Approved HTTP API",
    description: "Call the configured HTTPS API endpoint after owner approval.",
  },
  {
    key: "sql_database",
    label: "Workspace data",
    description: "Read run history and memory, and save owner-approved memories; arbitrary SQL is not exposed.",
  },
] as const

export const AUTONOMY_LEVELS = [
  { id: "supervised", label: "Supervised", description: "Request human review before actions." },
  { id: "balanced", label: "Balanced", description: "Use judgment within configured boundaries." },
  { id: "autonomous", label: "Autonomous", description: "Operate independently within configured boundaries." },
] as const

export type AgentToolKey = (typeof AGENT_TOOLS)[number]["key"]
export type AgentModel = (typeof AGENT_MODELS)[number]["id"]
export type AgentAutonomyLevel = (typeof AUTONOMY_LEVELS)[number]["id"]
export type AgentStatus = "draft" | "active" | "paused" | "archived"

export type AgentInput = {
  name: string
  description: string | null
  systemInstructions: string
  model: AgentModel
  toolKeys: AgentToolKey[]
  autonomyLevel: AgentAutonomyLevel
  requireApproval: boolean
}

export type AgentTool = {
  key: string
  label: string
  enabled: boolean
  available?: boolean
  availability_reason?: string | null
}

export type AgentToolAvailability = {
  key: AgentToolKey
  label: string
  description: string
  permission: string
  available: boolean
  unavailableReason: string | null
}

export type AgentRecord = {
  id: string
  name: string
  description: string | null
  system_instructions: string
  model: string
  status: AgentStatus
  autonomy_level: AgentAutonomyLevel
  require_approval: boolean
  enabled_tools: AgentTool[]
  owner_email: string | null
  created_at: string
  updated_at: string
}

export type AgentRunRecord = {
  id: string
  status: string
  model: string
  prompt: string
  output: string | null
  error: string | null
  steps: unknown
  usage?: unknown
  messages?: unknown
  started_at: string | null
  completed_at: string | null
  created_at: string
}

export type AgentApprovalRecord = {
  id: string
  agent_run_id: string
  requested_action: string
  context: unknown
  status: "pending" | "approved" | "rejected" | "cancelled"
  requested_at: string
}

export type AgentValidation =
  | { success: true; value: AgentInput }
  | { success: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function getAgentApprovalInput(context: unknown): string | null {
  if (!isRecord(context) || !isRecord(context.input)) return null
  const serialized = JSON.stringify(context.input)
  if (!serialized || new TextEncoder().encode(serialized).byteLength > 16_000) return null
  return JSON.stringify(context.input, null, 2)
}

function isOneOf<T extends string>(
  values: readonly { id: T }[],
  value: unknown,
): value is T {
  return typeof value === "string" && values.some((item) => item.id === value)
}

function isAgentToolKey(value: unknown): value is AgentToolKey {
  return typeof value === "string" && AGENT_TOOLS.some((tool) => tool.key === value)
}

export function validateAgentInput(value: unknown): AgentValidation {
  if (!isRecord(value)) {
    return { success: false, error: "Agent details are required." }
  }

  const name = typeof value.name === "string" ? value.name.trim() : ""
  if (!name || name.length > 120) {
    return { success: false, error: "Name is required and must be 120 characters or fewer." }
  }

  const description = typeof value.description === "string" ? value.description.trim() || null : null
  if (typeof value.description !== "string" && value.description !== null && value.description !== undefined) {
    return { success: false, error: "Description must be text." }
  }
  if (description && description.length > 1000) {
    return { success: false, error: "Description must be 1,000 characters or fewer." }
  }

  const systemInstructions =
    typeof value.systemInstructions === "string" ? value.systemInstructions.trim() : ""
  if (!systemInstructions || systemInstructions.length > 20_000) {
    return { success: false, error: "System instructions are required and must be 20,000 characters or fewer." }
  }

  if (!isOneOf(AGENT_MODELS, value.model)) {
    return { success: false, error: "Select a supported AI model." }
  }
  if (!isOneOf(AUTONOMY_LEVELS, value.autonomyLevel)) {
    return { success: false, error: "Select a supported autonomy level." }
  }
  if (typeof value.requireApproval !== "boolean") {
    return { success: false, error: "Approval requirements must be specified." }
  }
  const toolKeys = value.toolKeys
  if (
    !Array.isArray(toolKeys) ||
    toolKeys.length > AGENT_TOOLS.length ||
    !toolKeys.every(isAgentToolKey) ||
    new Set(toolKeys).size !== toolKeys.length
  ) {
    return { success: false, error: "One or more selected tools are invalid." }
  }

  return {
    success: true,
    value: {
      name,
      description,
      systemInstructions,
      model: value.model,
      toolKeys,
      autonomyLevel: value.autonomyLevel,
      requireApproval: value.requireApproval,
    },
  }
}

export function getAgentToolLabel(key: string, displayName?: string | null) {
  return AGENT_TOOLS.find((tool) => tool.key === key)?.label ?? displayName ?? key
}
