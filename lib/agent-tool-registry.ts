import type { SupabaseClient } from "@supabase/supabase-js"
import { calculate, type CalculatorOperation } from "./agent-calculator.ts"
import type { AgentToolKey } from "./agents.ts"

export type AgentToolPermission =
  | "local_compute"
  | "owner_scoped_read"
  | "external_read"
  | "external_write"
  | "persistent_memory_write"

export type AgentToolAvailability = {
  key: AgentToolKey
  label: string
  description: string
  permission: AgentToolPermission
  available: boolean
  unavailableReason: string | null
}

export type AgentToolExecutionContext = {
  signal: AbortSignal
  supabase?: SupabaseClient
  userId?: string
  agentId?: string
  runId?: string
}

type RegisteredTool = AgentToolAvailability & {
  inputSchema: Record<string, unknown>
  outputSchema: Record<string, unknown>
  approval: "never" | "policy" | "always"
  execute: (input: unknown, context: AgentToolExecutionContext) => Promise<unknown>
  availability: () => { available: boolean; unavailableReason: string | null }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function getApprovedApiBase() {
  const configured = process.env.AEVON_APPROVED_API_URL?.trim()
  if (!configured) return null
  try {
    const url = new URL(configured)
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null
    return url
  } catch {
    return null
  }
}

function parseJsonSchema(input: unknown) {
  if (!isRecord(input)) throw new Error("Tool input must be an object.")
  return input
}

async function readBoundedResponse(response: Response, maxBytes: number) {
  const contentLength = Number(response.headers.get("content-length"))
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`Configured API response exceeded the ${maxBytes / 1000} KB limit.`)
  }
  if (!response.body) return ""

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel()
        throw new Error(`Configured API response exceeded the ${maxBytes / 1000} KB limit.`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

const calculator: RegisteredTool = {
  key: "calculator",
  label: "Calculator",
  description: "Perform addition, subtraction, multiplication, and division on finite numbers.",
  permission: "local_compute",
  available: true,
  unavailableReason: null,
  approval: "policy",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["add", "subtract", "multiply", "divide"] },
      left: { type: "number" },
      right: { type: "number" },
    },
    required: ["operation", "left", "right"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: {
      operation: { type: "string" },
      left: { type: "number" },
      right: { type: "number" },
      result: { type: "number" },
    },
    required: ["operation", "left", "right", "result"],
    additionalProperties: false,
  },
  availability: () => ({ available: true, unavailableReason: null }),
  execute: async (input) => {
    const value = parseJsonSchema(input)
    if (
      !["add", "subtract", "multiply", "divide"].includes(String(value.operation)) ||
      typeof value.left !== "number" ||
      typeof value.right !== "number"
    ) {
      throw new Error("Calculator input is invalid.")
    }
    const operation = value.operation as CalculatorOperation
    return {
      operation,
      left: value.left,
      right: value.right,
      result: calculate(operation, value.left, value.right),
    }
  },
}

const datetime: RegisteredTool = {
  key: "datetime",
  label: "Date and time",
  description: "Get the current time, parse an ISO date, or add a duration to a date.",
  permission: "local_compute",
  available: true,
  unavailableReason: null,
  approval: "policy",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["now", "parse", "add"] },
      value: { type: "string", maxLength: 100 },
      amount: { type: "number", minimum: -100000, maximum: 100000 },
      unit: { type: "string", enum: ["minutes", "hours", "days"] },
    },
    required: ["operation"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: {
      iso: { type: "string" },
      epochMs: { type: "integer" },
    },
    required: ["iso", "epochMs"],
    additionalProperties: false,
  },
  availability: () => ({ available: true, unavailableReason: null }),
  execute: async (input) => {
    const value = parseJsonSchema(input)
    let date: Date
    if (value.operation === "now") {
      date = new Date()
    } else {
      if (typeof value.value !== "string" || value.value.length > 100) {
        throw new Error("A valid ISO date is required.")
      }
      date = new Date(value.value)
      if (!Number.isFinite(date.getTime())) throw new Error("The supplied date is invalid.")
      if (value.operation === "add") {
        const unitMs =
          value.unit === "minutes"
            ? 60_000
            : value.unit === "hours"
              ? 3_600_000
              : value.unit === "days"
                ? 86_400_000
                : 0
        if (
          unitMs === 0 ||
          typeof value.amount !== "number" ||
          !Number.isFinite(value.amount) ||
          Math.abs(value.amount) > 100_000
        ) {
          throw new Error("A valid duration and unit are required.")
        }
        date = new Date(date.getTime() + value.amount * unitMs)
      } else if (value.operation !== "parse") {
        throw new Error("Unsupported date/time operation.")
      }
    }
    if (!Number.isFinite(date.getTime())) throw new Error("Date/time result is outside the supported range.")
    return { iso: date.toISOString(), epochMs: date.getTime() }
  },
}

const dataAnalysis: RegisteredTool = {
  key: "data_analysis",
  label: "Structured data analysis",
  description: "Summarize up to 250 JSON records and their finite numeric fields.",
  permission: "local_compute",
  available: true,
  unavailableReason: null,
  approval: "policy",
  inputSchema: {
    type: "object",
    properties: {
      records: {
        type: "array",
        maxItems: 250,
        items: { type: "object", additionalProperties: true },
      },
    },
    required: ["records"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: {
      rowCount: { type: "integer" },
      fields: { type: "array", items: { type: "string" } },
      numericSummary: { type: "object", additionalProperties: true },
    },
    required: ["rowCount", "fields", "numericSummary"],
    additionalProperties: false,
  },
  availability: () => ({ available: true, unavailableReason: null }),
  execute: async (input) => {
    const value = parseJsonSchema(input)
    if (
      !Array.isArray(value.records) ||
      value.records.length > 250 ||
      !value.records.every(isRecord)
    ) {
      throw new Error("Provide an array of up to 250 structured records.")
    }
    const records = value.records as Array<Record<string, unknown>>
    const fields = [...new Set(records.flatMap((record) => Object.keys(record)))].slice(0, 100)
    const numericSummary: Record<string, { count: number; sum: number; min: number; max: number; average: number }> = {}
    for (const field of fields) {
      const numbers = records
        .map((record) => record[field])
        .filter((item): item is number => typeof item === "number" && Number.isFinite(item))
      if (numbers.length === 0) continue
      const sum = numbers.reduce((total, item) => total + item, 0)
      if (!Number.isFinite(sum)) continue
      numericSummary[field] = {
        count: numbers.length,
        sum,
        min: Math.min(...numbers),
        max: Math.max(...numbers),
        average: sum / numbers.length,
      }
    }
    return { rowCount: records.length, fields, numericSummary }
  },
}

const webSearch: RegisteredTool = {
  key: "web_search",
  label: "Web Search",
  description: "Search the public web with the configured Tavily integration.",
  permission: "external_read",
  available: false,
  unavailableReason: null,
  approval: "policy",
  inputSchema: {
    type: "object",
    properties: { query: { type: "string", minLength: 2, maxLength: 240 } },
    required: ["query"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "array",
    items: {
      type: "object",
      properties: {
        title: { type: "string" },
        url: { type: "string" },
        content: { type: "string" },
      },
      required: ["title", "url", "content"],
      additionalProperties: false,
    },
  },
  availability: () =>
    process.env.TAVILY_API_KEY?.trim()
      ? { available: true, unavailableReason: null }
      : { available: false, unavailableReason: "Configure TAVILY_API_KEY on the server." },
  execute: async (input, { signal }) => {
    const value = parseJsonSchema(input)
    const query = typeof value.query === "string" ? value.query.trim() : ""
    const apiKey = process.env.TAVILY_API_KEY?.trim()
    if (!apiKey) throw new Error("Web Search is unavailable because TAVILY_API_KEY is not configured.")
    if (query.length < 2 || query.length > 240) throw new Error("Web search query is invalid.")
    const configuredDepth = process.env.TAVILY_SEARCH_DEPTH
    const searchDepth = configuredDepth === "advanced" ? "advanced" : "basic"
    const configuredCount = Number(process.env.TAVILY_MAX_RESULTS)
    const maxResults =
      Number.isInteger(configuredCount) && configuredCount >= 1 && configuredCount <= 5
        ? configuredCount
        : 5
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: maxResults,
        search_depth: searchDepth,
        include_answer: false,
      }),
      signal,
    })
    if (!response.ok) throw new Error(`Web search provider returned HTTP ${response.status}.`)
    const result: unknown = await response.json()
    if (!isRecord(result) || !Array.isArray(result.results)) {
      throw new Error("Web search provider returned an invalid response.")
    }
    return result.results.slice(0, maxResults).flatMap((item) => {
      if (!isRecord(item)) return []
      const title = typeof item.title === "string" ? item.title.slice(0, 240) : ""
      const url = typeof item.url === "string" ? item.url.slice(0, 1000) : ""
      const content = typeof item.content === "string" ? item.content.slice(0, 700) : ""
      return title && url ? [{ title, url, content }] : []
    })
  },
}

const approvedHttpApi: RegisteredTool = {
  key: "http_api",
  label: "Approved HTTP API",
  description: "Call the server-configured HTTPS API endpoint using an approved relative path.",
  permission: "external_write",
  available: false,
  unavailableReason: null,
  approval: "always",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", minLength: 1, maxLength: 300 },
      method: { type: "string", enum: ["GET", "POST"] },
      body: { type: "object", additionalProperties: true },
    },
    required: ["path", "method"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: { status: { type: "integer" }, data: {} },
    required: ["status", "data"],
    additionalProperties: false,
  },
  availability: () =>
    getApprovedApiBase()
      ? { available: true, unavailableReason: null }
      : {
          available: false,
          unavailableReason: "Configure AEVON_APPROVED_API_URL as a valid HTTPS base URL.",
        },
  execute: async (input, { signal }) => {
    const value = parseJsonSchema(input)
    const base = getApprovedApiBase()
    if (!base) throw new Error("Approved HTTP API is not configured.")
    const path = typeof value.path === "string" ? value.path.trim() : ""
    if (
      !path ||
      path.length > 300 ||
      path.includes("\\") ||
      path.includes("?") ||
      path.includes("#") ||
      path.includes("://") ||
      path.startsWith("//")
    ) {
      throw new Error("HTTP API path must be a safe relative path.")
    }
    const segments = path.split("/").map((segment) => {
      try {
        return decodeURIComponent(segment)
      } catch {
        return ""
      }
    })
    if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
      throw new Error("HTTP API path contains an invalid path segment.")
    }
    const basePath = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`
    const url = new URL(path.replace(/^\/+/, ""), `${base.origin}${basePath}`)
    if (url.origin !== base.origin || !url.pathname.startsWith(basePath)) {
      throw new Error("HTTP API path must remain within the configured API base path.")
    }
    if (value.method !== "GET" && value.method !== "POST") {
      throw new Error("HTTP API method must be GET or POST.")
    }
    if (value.body !== undefined) {
      if (!isRecord(value.body) || new TextEncoder().encode(JSON.stringify(value.body)).byteLength > 16_000) {
        throw new Error("HTTP API body must be an object no larger than 16 KB.")
      }
    }
    const headers: Record<string, string> = { Accept: "application/json" }
    const token = process.env.AEVON_APPROVED_API_TOKEN
    if (token) headers.Authorization = `Bearer ${token}`
    if (value.method === "POST") headers["Content-Type"] = "application/json"
    const response = await fetch(url, {
      method: value.method,
      headers,
      redirect: "error",
      ...(value.method === "POST" && value.body !== undefined
        ? { body: JSON.stringify(value.body) }
        : {}),
      signal,
    })
    const text = await readBoundedResponse(response, 32_000)
    let data: unknown = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = text.slice(0, 4000)
      }
    }
    if (!response.ok) {
      throw new Error(`Configured API returned HTTP ${response.status}.`)
    }
    return { status: response.status, data }
  },
}

const workspaceData: RegisteredTool = {
  key: "sql_database",
  label: "Workspace data",
  description: "Read owner-scoped run history and memory, and save approved memory; arbitrary SQL is unavailable.",
  permission: "owner_scoped_read",
  available: true,
  unavailableReason: null,
  approval: "policy",
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["recent_runs", "recent_memory"] },
      count: { type: "integer", minimum: 1, maximum: 5 },
    },
    required: ["action"],
    additionalProperties: false,
  },
  outputSchema: { type: "array", items: { type: "object", additionalProperties: true } },
  availability: () => ({ available: true, unavailableReason: null }),
  execute: async (input, context) => {
    const value = parseJsonSchema(input)
    if (!context.supabase || !context.userId || !context.agentId) {
      throw new Error("Workspace context is unavailable.")
    }
    if (context.signal.aborted) throw new Error("Agent run was cancelled.")
    if (value.action === "recent_runs") {
      const count = typeof value.count === "number" ? Math.min(Math.max(value.count, 1), 5) : 5
      const { data, error } = await context.supabase
        .from("agent_runs")
        .select("id,status,prompt,output,messages,created_at")
        .eq("user_id", context.userId)
        .eq("agent_id", context.agentId)
        .order("created_at", { ascending: false })
        .limit(count)
      if (error) throw new Error("Could not read agent run history.")
      return (data ?? []).map((run) => ({
        id: run.id,
        status: run.status,
        prompt: typeof run.prompt === "string" ? run.prompt.slice(0, 300) : "",
        output: typeof run.output === "string" ? run.output.slice(0, 900) : null,
        conversation: Array.isArray(run.messages)
          ? run.messages.slice(-8).flatMap((message: unknown) => {
              if (!isRecord(message) || (message.role !== "user" && message.role !== "assistant")) return []
              const content =
                typeof message.content === "string"
                  ? message.content
                  : Array.isArray(message.content)
                    ? message.content
                        .filter(
                          (part: unknown): part is Record<string, unknown> =>
                            isRecord(part) && part.type === "text" && typeof part.text === "string",
                        )
                        .map((part) => part.text)
                        .join("")
                    : ""
              return content ? [{ role: message.role, content: content.slice(0, 1200) }] : []
            })
          : [],
        created_at: run.created_at,
      }))
    }
    if (value.action === "recent_memory") {
      const count = typeof value.count === "number" ? Math.min(Math.max(value.count, 1), 5) : 5
      const { data, error } = await context.supabase
        .from("agent_memory")
        .select("memory_key,memory_type,content,created_at")
        .eq("user_id", context.userId)
        .eq("agent_id", context.agentId)
        .order("created_at", { ascending: false })
        .limit(count)
      if (error) throw new Error("Could not read agent memory.")
      return data ?? []
    }
    throw new Error("Unsupported workspace data action.")
  },
}

export const AGENT_MEMORY_WRITE_TOOL = {
  label: "Save agent memory",
  description: "Save a concise owner-scoped memory entry for future runs. This always requires human approval.",
  permission: "persistent_memory_write" as const,
  approval: "always" as const,
  inputSchema: {
    type: "object",
    properties: {
      key: { type: "string", minLength: 1, maxLength: 200 },
      text: { type: "string", minLength: 1, maxLength: 2000 },
    },
    required: ["key", "text"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: {
      saved: { type: "boolean" },
      memory_key: { type: "string" },
    },
    required: ["saved", "memory_key"],
    additionalProperties: false,
  },
  execute: async (
    input: unknown,
    context: AgentToolExecutionContext,
  ): Promise<{ saved: true; memory_key: string }> => {
    const value = parseJsonSchema(input)
    if (!context.supabase || !context.userId || !context.agentId || !context.runId) {
      throw new Error("Agent memory context is unavailable.")
    }
    const key = typeof value.key === "string" ? value.key.trim() : ""
    const text = typeof value.text === "string" ? value.text.trim() : ""
    if (!key || key.length > 200 || !text || text.length > 2000) {
      throw new Error("Memory key and text must be valid, non-empty values.")
    }
    if (context.signal.aborted) throw new Error("Agent run was cancelled.")

    const { data, error } = await context.supabase.rpc("aevon_db_save_agent_memory", {
      p_agent_id: context.agentId,
      p_run_id: context.runId,
      p_memory_key: key,
      p_content: { text },
    })
    if (error || !data) {
      console.error("Could not save agent memory.", {
        error,
        message: error?.message,
        details: error?.details,
        hint: error?.hint,
        code: error?.code,
      })
      throw new Error("Could not save agent memory.")
    }
    return { saved: true, memory_key: key }
  },
}

export const AGENT_TOOL_REGISTRY: Readonly<Record<AgentToolKey, RegisteredTool>> = {
  calculator,
  datetime,
  data_analysis: dataAnalysis,
  web_search: webSearch,
  http_api: approvedHttpApi,
  sql_database: workspaceData,
}

export function isAgentToolKey(key: string): key is AgentToolKey {
  return Object.prototype.hasOwnProperty.call(AGENT_TOOL_REGISTRY, key)
}

export function getAgentToolAvailability(key: string) {
  if (!isAgentToolKey(key)) {
    return { available: false, unavailableReason: "This tool is not registered on the server." }
  }
  const definition = AGENT_TOOL_REGISTRY[key]
  return definition.availability()
}

export function getAgentToolCatalog(): AgentToolAvailability[] {
  return Object.values(AGENT_TOOL_REGISTRY).map((definition) => {
    const availability = definition.availability()
    return {
      key: definition.key,
      label: definition.label,
      description: definition.description,
      permission: definition.permission,
      ...availability,
    }
  })
}

export function getAvailableAgentToolKeys() {
  return getAgentToolCatalog()
    .filter((tool) => tool.available)
    .map((tool) => tool.key)
}

export function requiresApproval(
  toolKey: AgentToolKey,
  settings: { autonomyLevel: "supervised" | "balanced" | "autonomous"; requireApproval: boolean },
) {
  const definition = AGENT_TOOL_REGISTRY[toolKey]
  if (definition.approval === "always") return true
  if (settings.autonomyLevel === "supervised") return true
  return (
    settings.requireApproval &&
    (definition.permission === "external_read" ||
      definition.permission === "external_write" ||
      definition.permission === "persistent_memory_write")
  )
}

export function executeRegisteredAgentTool(
  key: AgentToolKey,
  input: unknown,
  context: AgentToolExecutionContext,
) {
  const definition = AGENT_TOOL_REGISTRY[key]
  const availability = definition.availability()
  if (!availability.available) {
    throw new Error(availability.unavailableReason ?? `${definition.label} is unavailable.`)
  }
  return definition.execute(input, context)
}

export function getRegisteredAgentTool(key: AgentToolKey) {
  return AGENT_TOOL_REGISTRY[key]
}
