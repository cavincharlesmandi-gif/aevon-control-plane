"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Activity,
  Bot,
  Calculator,
  Check,
  CircleDot,
  Clock3,
  Copy,
  Database,
  Globe,
  History,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  WandSparkles,
  X,
} from "lucide-react"
import ReactMarkdown from "react-markdown"
import { SiteFooter } from "@/components/site-footer"
import { SiteHeader } from "@/components/site-header"
import { Button } from "@/components/ui/button"
import {
  AGENT_MODELS,
  AGENT_TOOLS,
  AUTONOMY_LEVELS,
  DEFAULT_AGENT_MODEL,
  getAgentApprovalInput,
  type AgentAutonomyLevel,
  type AgentApprovalRecord,
  type AgentRecord,
  type AgentRunRecord,
  type AgentStatus,
  type AgentTool,
  type AgentToolAvailability,
  type AgentToolKey,
} from "@/lib/agents"

type AgentForm = {
  name: string
  description: string
  systemInstructions: string
  model: string
  toolKeys: AgentToolKey[]
  autonomyLevel: AgentAutonomyLevel
  requireApproval: boolean
}

type AgentDetails = {
  agent: AgentRecord
  history: AgentRunRecord[]
  approvals: AgentApprovalRecord[]
}

type AgentExecutionEvent = {
  type: string
  message?: string
  text?: string
  runId?: string
  toolName?: string
  toolCallId?: string
  input?: unknown
  output?: unknown
  steps?: unknown
  action?: string
  approvalId?: string
  error?: string
  persistenceWarning?: string
  usage?: unknown
}

const EMPTY_FORM: AgentForm = {
  name: "",
  description: "",
  systemInstructions: "",
  model: DEFAULT_AGENT_MODEL,
  toolKeys: [],
  autonomyLevel: "balanced",
  requireApproval: true,
}

const TOOL_ICONS = {
  calculator: Calculator,
  datetime: Clock3,
  data_analysis: CircleDot,
  web_search: Globe,
  http_api: ShieldCheck,
  sql_database: Database,
} satisfies Record<AgentToolKey, typeof Globe>

const STATUS_LABELS: Record<AgentStatus, string> = {
  draft: "Draft",
  active: "Active",
  paused: "Paused",
  archived: "Archived",
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isAgentTool(value: unknown): value is AgentTool {
  return (
    isRecord(value) &&
    typeof value.key === "string" &&
    typeof value.label === "string" &&
    typeof value.enabled === "boolean" &&
    (value.available === undefined || typeof value.available === "boolean") &&
    (value.availability_reason === undefined ||
      typeof value.availability_reason === "string" ||
      value.availability_reason === null)
  )
}

function isAgentToolAvailability(value: unknown): value is AgentToolAvailability {
  return (
    isRecord(value) &&
    typeof value.key === "string" &&
    typeof value.label === "string" &&
    typeof value.description === "string" &&
    typeof value.permission === "string" &&
    typeof value.available === "boolean" &&
    (typeof value.unavailableReason === "string" || value.unavailableReason === null)
  )
}

function isAgentRecord(value: unknown): value is AgentRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    (typeof value.description === "string" || value.description === null) &&
    typeof value.system_instructions === "string" &&
    typeof value.model === "string" &&
    (value.status === "draft" ||
      value.status === "active" ||
      value.status === "paused" ||
      value.status === "archived") &&
    (value.autonomy_level === "supervised" ||
      value.autonomy_level === "balanced" ||
      value.autonomy_level === "autonomous") &&
    typeof value.require_approval === "boolean" &&
    Array.isArray(value.enabled_tools) &&
    value.enabled_tools.every(isAgentTool) &&
    (typeof value.owner_email === "string" || value.owner_email === null) &&
    typeof value.created_at === "string" &&
    typeof value.updated_at === "string"
  )
}

function isAgentRunRecord(value: unknown): value is AgentRunRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.status === "string" &&
    typeof value.model === "string" &&
    typeof value.prompt === "string" &&
    (typeof value.output === "string" || value.output === null) &&
    (typeof value.error === "string" || value.error === null) &&
    "steps" in value &&
    (value.started_at === null || typeof value.started_at === "string") &&
    (value.completed_at === null || typeof value.completed_at === "string") &&
    typeof value.created_at === "string"
  )
}

function isAgentApprovalRecord(value: unknown): value is AgentApprovalRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.agent_run_id === "string" &&
    typeof value.requested_action === "string" &&
    (value.status === "pending" ||
      value.status === "approved" ||
      value.status === "rejected" ||
      value.status === "cancelled") &&
    typeof value.requested_at === "string"
  )
}

function getApiError(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback
}

async function consumeAgentStream(
  response: Response,
  onEvent: (event: AgentExecutionEvent) => void,
) {
  if (!response.body) throw new Error("The agent returned an empty execution stream.")
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  const dispatch = (frame: string) => {
    const dataLine = frame.split(/\r?\n/).find((line) => line.startsWith("data:"))
    if (!dataLine) return
    let event: unknown
    try {
      event = JSON.parse(dataLine.slice(5).trim())
    } catch {
      throw new Error("The agent returned an invalid execution event.")
    }
    if (isRecord(event) && typeof event.type === "string") {
      onEvent(event as AgentExecutionEvent)
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      buffer = buffer.replace(/\r\n/g, "\n")
      let boundary = buffer.indexOf("\n\n")
      while (boundary >= 0) {
        dispatch(buffer.slice(0, boundary))
        buffer = buffer.slice(boundary + 2)
        boundary = buffer.indexOf("\n\n")
      }
      if (done) break
    }
    if (buffer.trim()) dispatch(buffer)
  } finally {
    reader.releaseLock()
  }
}

function formatExecutionData(value: unknown) {
  try {
    return JSON.stringify(value).slice(0, 700)
  } catch {
    return ""
  }
}

function formatFullExecutionData(value: unknown) {
  try {
    return JSON.stringify(value, null, 2) ?? ""
  } catch {
    return ""
  }
}

async function requestJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { cache: "no-store", ...init })
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    if (response.ok) throw new Error("The server returned an invalid response.")
  }
  if (!response.ok) throw new Error(getApiError(payload, "The request could not be completed."))
  return payload
}

function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? "Unknown date"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date)
}

function getInitialForm(agent?: AgentRecord): AgentForm {
  if (!agent) return { ...EMPTY_FORM }
  const supportedKeys = new Set<string>(AGENT_TOOLS.map((tool) => tool.key))
  return {
    name: agent.name,
    description: agent.description ?? "",
    systemInstructions: agent.system_instructions,
    model: AGENT_MODELS.some((model) => model.id === agent.model) ? agent.model : "",
    toolKeys: agent.enabled_tools
      .map((tool) => tool.key)
      .filter((key): key is AgentToolKey => supportedKeys.has(key)),
    autonomyLevel: agent.autonomy_level,
    requireApproval: agent.require_approval,
  }
}

export function AgentsManager() {
  const [agents, setAgents] = useState<AgentRecord[]>([])
  const [toolCatalog, setToolCatalog] = useState<AgentToolAvailability[]>([])
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState("")
  const [successMessage, setSuccessMessage] = useState("")
  const [search, setSearch] = useState("")
  const [formOpen, setFormOpen] = useState(false)
  const [editingAgent, setEditingAgent] = useState<AgentRecord | null>(null)
  const [form, setForm] = useState<AgentForm>(EMPTY_FORM)
  const [formError, setFormError] = useState("")
  const [saving, setSaving] = useState(false)
  const [busyAgentId, setBusyAgentId] = useState<string | null>(null)
  const [details, setDetails] = useState<AgentDetails | null>(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [detailsError, setDetailsError] = useState("")
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [expandedRunIds, setExpandedRunIds] = useState<Set<string>>(() => new Set())
  const [deletingRunIds, setDeletingRunIds] = useState<Set<string>>(() => new Set())
  const [clearingAllHistory, setClearingAllHistory] = useState(false)
  const [historyError, setHistoryError] = useState("")
  const [runPrompt, setRunPrompt] = useState("")
  const [runOutput, setRunOutput] = useState("")
  const [runError, setRunError] = useState("")
  const [runBusy, setRunBusy] = useState(false)
  const [runId, setRunId] = useState<string | null>(null)
  const [runEvents, setRunEvents] = useState<AgentExecutionEvent[]>([])

  const loadAgents = useCallback(async () => {
    try {
      const payload = await requestJson("/api/agents")
      setListError("")
      if (
        !isRecord(payload) ||
        !Array.isArray(payload.agents) ||
        !payload.agents.every(isAgentRecord) ||
        !Array.isArray(payload.toolCatalog) ||
        !payload.toolCatalog.every(isAgentToolAvailability)
      ) {
        throw new Error("The server returned an invalid agents list.")
      }
      setAgents(payload.agents)
      setToolCatalog(payload.toolCatalog)
    } catch (error) {
      setListError(error instanceof Error ? error.message : "Could not load agents.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(loadAgents)
  }, [loadAgents])

  const filteredAgents = useMemo(
    () =>
      agents.filter((agent) =>
        `${agent.name} ${agent.description ?? ""} ${agent.system_instructions}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
      ),
    [agents, search],
  )

  const activeCount = agents.filter((agent) => agent.status === "active").length
  const supportedToolKeys = new Set<string>(AGENT_TOOLS.map((tool) => tool.key))
  const toolCount = new Set(
    agents.flatMap((agent) =>
      agent.enabled_tools.filter((tool) => supportedToolKeys.has(tool.key)).map((tool) => tool.key),
    ),
  ).size

  function showSuccess(message: string) {
    setSuccessMessage(message)
    setListError("")
  }

  function openCreateForm() {
    setEditingAgent(null)
    setForm({ ...EMPTY_FORM })
    setFormError("")
    setFormOpen(true)
  }

  function openEditForm(agent: AgentRecord) {
    setEditingAgent(agent)
    setForm(getInitialForm(agent))
    setFormError("")
    setDetailsOpen(false)
    setFormOpen(true)
  }

  function toggleRunExpanded(runId: string) {
    setExpandedRunIds((current) => {
      const next = new Set(current)
      if (next.has(runId)) next.delete(runId)
      else next.add(runId)
      return next
    })
  }

  function toggleTool(toolKey: AgentToolKey) {
    setForm((current) => ({
      ...current,
      toolKeys: current.toolKeys.includes(toolKey)
        ? current.toolKeys.filter((key) => key !== toolKey)
        : [...current.toolKeys, toolKey],
    }))
  }

  async function submitForm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setFormError("")
    setSuccessMessage("")
    try {
      const payload = await requestJson(
        editingAgent ? `/api/agents/${editingAgent.id}` : "/api/agents",
        {
          method: editingAgent ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        },
      )
      if (!isRecord(payload) || !isAgentRecord(payload.agent)) {
        throw new Error("The server returned an invalid agent.")
      }
      const savedAgent = payload.agent
      setAgents((current) =>
        editingAgent
          ? current.map((agent) => (agent.id === savedAgent.id ? savedAgent : agent))
          : [savedAgent, ...current],
      )
      setFormOpen(false)
      showSuccess(editingAgent ? "Agent changes saved." : "Agent created as a draft.")
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not save this agent.")
    } finally {
      setSaving(false)
    }
  }

  async function changeStatus(agent: AgentRecord) {
    const status = agent.status === "active" ? "paused" : "active"
    setBusyAgentId(agent.id)
    setListError("")
    setSuccessMessage("")
    try {
      const payload = await requestJson(`/api/agents/${agent.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "status", status }),
      })
      if (!isRecord(payload) || !isAgentRecord(payload.agent)) {
        throw new Error("The server returned an invalid agent.")
      }
      const updatedAgent = payload.agent
      setAgents((current) => current.map((item) => (item.id === agent.id ? updatedAgent : item)))
      showSuccess(status === "active" ? "Agent activated." : "Agent paused.")
    } catch (error) {
      setListError(error instanceof Error ? error.message : "Could not update agent status.")
    } finally {
      setBusyAgentId(null)
    }
  }

  async function duplicateAgent(agent: AgentRecord) {
    setBusyAgentId(agent.id)
    setListError("")
    setSuccessMessage("")
    try {
      const payload = await requestJson(`/api/agents/${agent.id}/duplicate`, { method: "POST" })
      if (!isRecord(payload) || !isAgentRecord(payload.agent)) {
        throw new Error("The server returned an invalid agent.")
      }
      const duplicate = payload.agent
      setAgents((current) => [duplicate, ...current])
      showSuccess("Agent duplicated as a draft.")
    } catch (error) {
      setListError(error instanceof Error ? error.message : "Could not duplicate agent.")
    } finally {
      setBusyAgentId(null)
    }
  }

  async function deleteAgent(agent: AgentRecord) {
    const confirmed = window.confirm(
      `Delete "${agent.name}"? Its configuration will be removed. Existing runs will remain but no longer be linked to this agent.`,
    )
    if (!confirmed) return

    setBusyAgentId(agent.id)
    setListError("")
    setSuccessMessage("")
    try {
      const response = await fetch(`/api/agents/${agent.id}`, {
        method: "DELETE",
        cache: "no-store",
      })
      if (!response.ok) {
        let payload: unknown = null
        try {
          payload = await response.json()
        } catch {
          payload = null
        }
        throw new Error(getApiError(payload, "Could not delete agent."))
      }
      setAgents((current) => current.filter((item) => item.id !== agent.id))
      if (details?.agent.id === agent.id) setDetailsOpen(false)
      showSuccess("Agent deleted.")
    } catch (error) {
      setListError(error instanceof Error ? error.message : "Could not delete agent.")
    } finally {
      setBusyAgentId(null)
    }
  }

  async function loadAgentDetails(agent: AgentRecord) {
    const payload = await requestJson(`/api/agents/${agent.id}`)
    if (
      !isRecord(payload) ||
      !isAgentRecord(payload.agent) ||
      !Array.isArray(payload.history) ||
      !payload.history.every(isAgentRunRecord) ||
      !Array.isArray(payload.approvals) ||
      !payload.approvals.every(isAgentApprovalRecord) ||
      !Array.isArray(payload.toolCatalog) ||
      !payload.toolCatalog.every(isAgentToolAvailability)
    ) {
      throw new Error("The server returned invalid agent details.")
    }
    setToolCatalog(payload.toolCatalog)
    const loadedDetails = {
      agent: payload.agent,
      history: payload.history,
      approvals: payload.approvals,
    }
    setDetails(loadedDetails)
    return loadedDetails
  }

  async function openDetails(agent: AgentRecord, resetRunState = true) {
    setDetailsOpen(true)
    setDetailsLoading(true)
    setDetailsError("")
    setHistoryError("")
    if (resetRunState) {
      setExpandedRunIds(new Set())
      setRunPrompt("")
      setRunOutput("")
      setRunError("")
      setRunId(null)
      setRunEvents([])
    }
    setDetails(null)
    try {
      await loadAgentDetails(agent)
    } catch (error) {
      setDetailsError(error instanceof Error ? error.message : "Could not load agent details.")
    } finally {
      setDetailsLoading(false)
    }
  }

  async function deleteRun(run: AgentRunRecord) {
    if (!details) return
    if (!window.confirm("Delete this execution from history? This cannot be undone.")) return

    const agent = details.agent
    setHistoryError("")
    setDeletingRunIds((current) => new Set(current).add(run.id))
    try {
      const result = await requestJson(`/api/agent/runs/${run.id}`, { method: "DELETE" })
      if (!isRecord(result) || result.deletedRunId !== run.id) {
        throw new Error("The server did not confirm deletion of this run.")
      }
      setDetails((current) =>
        current
          ? { ...current, history: current.history.filter((item) => item.id !== run.id) }
          : current,
      )
      setExpandedRunIds((current) => {
        const next = new Set(current)
        next.delete(run.id)
        return next
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not delete agent run."
      try {
        const refreshedDetails = await loadAgentDetails(agent)
        if (!refreshedDetails.history.some((item) => item.id === run.id)) {
          setHistoryError("")
          setExpandedRunIds((current) => {
            const next = new Set(current)
            next.delete(run.id)
            return next
          })
          return
        }
      } catch (refreshError) {
        const refreshMessage =
          refreshError instanceof Error ? refreshError.message : "Could not refresh execution history."
        setHistoryError(`${message} ${refreshMessage}`)
        return
      }
      setHistoryError(message)
    } finally {
      setDeletingRunIds((current) => {
        const next = new Set(current)
        next.delete(run.id)
        return next
      })
    }
  }

  async function clearAllHistory() {
    if (!details || details.history.length === 0) return
    if (!window.confirm("Delete all execution history for this agent? This cannot be undone.")) return

    setHistoryError("")
    setClearingAllHistory(true)
    try {
      const result = await requestJson(
        `/api/agents/${details.agent.id}/runs?status=all`,
        { method: "DELETE" },
      )
      if (
        !isRecord(result) ||
        !Array.isArray(result.deletedRunIds) ||
        !result.deletedRunIds.every((id) => typeof id === "string")
      ) {
        throw new Error("The server returned an invalid execution-history response.")
      }
      const deletedIds = new Set(result.deletedRunIds)
      if (deletedIds.size === 0 && details.history.length > 0) {
        const refreshedDetails = await loadAgentDetails(details.agent)
        if (refreshedDetails.history.length > 0) {
          throw new Error("Supabase did not confirm deletion of the agent's execution history.")
        }
        return
      }
      setDetails((current) =>
        current
          ? { ...current, history: current.history.filter((run) => !deletedIds.has(run.id)) }
          : current,
      )
      setExpandedRunIds((current) => {
        const next = new Set(current)
        for (const id of deletedIds) next.delete(id)
        return next
      })
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : "Could not clear execution history.")
    } finally {
      setClearingAllHistory(false)
    }
  }

  async function submitAgentRun(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!details || details.agent.status !== "active") return

    setRunBusy(true)
    setRunError("")
    setRunOutput("")
    setRunId(null)
    setRunEvents([])
    try {
      const response = await fetch("/api/agent/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ agentId: details.agent.id, prompt: runPrompt }),
      })

      if (!response.ok) {
        let payload: unknown = null
        try {
          payload = await response.json()
        } catch {
          payload = null
        }
        throw new Error(getApiError(payload, "Could not start agent run."))
      }
      setRunId(response.headers.get("X-Agent-Run-Id"))
      let streamError = ""
      await consumeAgentStream(response, (event) => {
        if (event.runId) setRunId(event.runId)
        if (event.type === "text" && event.text) {
          setRunOutput((current) => current + event.text)
        } else {
          setRunEvents((current) => [...current.slice(-29), event])
        }
        if (event.type === "error" && event.error) streamError = event.error
        if (event.type === "cancelled") streamError = event.message ?? "Agent run was cancelled."
      })
      await openDetails(details.agent, false)
      if (streamError) throw new Error(streamError)
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Agent execution failed.")
    } finally {
      setRunBusy(false)
    }
  }

  async function cancelAgentRun(targetRunId = runId) {
    if (!targetRunId) return
    try {
      await requestJson(`/api/agent/runs/${targetRunId}/cancel`, { method: "POST" })
      setRunError("Cancellation requested.")
      if (details) await openDetails(details.agent, false)
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Could not cancel agent run.")
    }
  }

  async function respondToApproval(
    approval: AgentApprovalRecord,
    decision: "approved" | "rejected",
  ) {
    if (!details) return
    setRunBusy(true)
    setRunError("")
    setRunId(approval.agent_run_id)
    setRunEvents([])
    const run = details.history.find((item) => item.id === approval.agent_run_id)
    setRunOutput(run?.output ?? "")
    try {
      const response = await fetch(`/api/agent/approvals/${approval.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ decision }),
      })
      if (!response.ok) {
        let payload: unknown = null
        try {
          payload = await response.json()
        } catch {
          payload = null
        }
        throw new Error(getApiError(payload, "Could not update this approval."))
      }
      if (response.headers.get("Content-Type")?.includes("application/json")) {
        const payload: unknown = await response.json()
        if (!isRecord(payload) || payload.pending !== true) {
          throw new Error(getApiError(payload, "Could not resume agent execution."))
        }
        await openDetails(details.agent, false)
        return
      }

      let streamError = ""
      await consumeAgentStream(response, (event) => {
        if (event.runId) setRunId(event.runId)
        if (event.type === "text" && event.text) {
          setRunOutput((current) => current + event.text)
        } else {
          setRunEvents((current) => [...current.slice(-29), event])
        }
        if (event.type === "error" && event.error) streamError = event.error
        if (event.type === "cancelled") streamError = event.message ?? "Agent run was cancelled."
      })
      await openDetails(details.agent, false)
      if (streamError) throw new Error(streamError)
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Could not resume agent execution.")
      await openDetails(details.agent, false)
    } finally {
      setRunBusy(false)
    }
  }

  const stats = [
    { label: "Total agents", value: String(agents.length), detail: "Owned by your account" },
    { label: "Active now", value: String(activeCount), detail: "Ready for configured workflows" },
    { label: "Tools enabled", value: String(toolCount), detail: "Across your agents" },
  ]

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main>
        <section className="relative overflow-hidden border-b border-border/70 px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
          <div className="pointer-events-none absolute -right-32 -top-40 h-96 w-96 rounded-full bg-primary/15 blur-3xl" />
          <div className="pointer-events-none absolute bottom-0 left-1/3 h-64 w-64 rounded-full bg-accent/10 blur-3xl" />
          <div className="relative mx-auto flex max-w-7xl flex-col justify-between gap-8 lg:flex-row lg:items-end">
            <div className="max-w-3xl">
              <p className="mb-5 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.22em] text-accent">
                <span className="h-px w-8 bg-accent" /> Agent control plane
              </p>
              <h1 className="text-4xl font-semibold tracking-tight text-foreground sm:text-6xl">
                Build agents that act.
              </h1>
              <p className="mt-6 max-w-2xl text-base leading-8 text-muted-foreground sm:text-lg">
                Create, configure, and operate autonomous systems with clear responsibilities, bounded tools, and measurable outcomes.
              </p>
            </div>
            <Button onClick={openCreateForm} className="h-12 shrink-0 bg-accent px-5 text-accent-foreground hover:bg-accent/90">
              <Plus className="mr-2 h-4 w-4" /> New agent
            </Button>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
          <div className="grid gap-4 sm:grid-cols-3">
            {stats.map((stat) => (
              <div key={stat.label} className="rounded-xl border border-border bg-card/70 p-5">
                <p className="text-xs uppercase tracking-wider text-muted-foreground">{stat.label}</p>
                <p className="mt-3 text-3xl font-semibold text-foreground">{stat.value}</p>
                <p className="mt-1 text-sm text-accent">{stat.detail}</p>
              </div>
            ))}
          </div>

          <div className="mt-12 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-2xl font-semibold text-foreground">Your agents</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Manage the autonomous workers connected to your workspace.
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                aria-label="Search agents"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search agents"
                className="h-10 w-full rounded-lg border border-border bg-card pl-9 pr-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-accent"
              />
            </div>
          </div>

          {successMessage && (
            <p role="status" className="mt-5 rounded-lg border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent">
              {successMessage}
            </p>
          )}
          {listError && (
            <div role="alert" className="mt-5 flex items-center justify-between gap-4 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
              <span>{listError}</span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLoading(true)
                  void loadAgents()
                }}
              >
                Retry
              </Button>
            </div>
          )}

          {loading ? (
            <div role="status" className="mt-8 rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
              Loading your agents…
            </div>
          ) : filteredAgents.length === 0 ? (
            <div className="mt-8 rounded-2xl border border-dashed border-border bg-card/40 p-10 text-center">
              <Bot className="mx-auto h-8 w-8 text-accent" />
              <h3 className="mt-4 font-semibold text-foreground">
                {search ? "No agents match your search" : "No agents yet"}
              </h3>
              <p className="mt-2 text-sm text-muted-foreground">
                {search ? "Try another name or description." : "Create your first agent to define its instructions, model, tools, and approval boundaries."}
              </p>
              {!search && (
                <Button onClick={openCreateForm} className="mt-5 bg-accent text-accent-foreground hover:bg-accent/90">
                  <Plus className="mr-2 h-4 w-4" /> Create your first agent
                </Button>
              )}
            </div>
          ) : (
            <div className="mt-5 grid gap-4 lg:grid-cols-2">
              {filteredAgents.map((agent) => {
                const isActive = agent.status === "active"
                const isBusy = busyAgentId === agent.id
                return (
                  <article key={agent.id} className="group rounded-2xl border border-border bg-card p-5 transition-colors hover:border-accent/50 sm:p-6">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-secondary">
                          <Bot className="h-5 w-5 text-accent" />
                        </span>
                        <div className="min-w-0">
                          <h3 className="truncate font-semibold text-foreground">{agent.name}</h3>
                          <p className="truncate text-sm text-muted-foreground">
                            {agent.description || AGENT_MODELS.find((model) => model.id === agent.model)?.label || agent.model}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void changeStatus(agent)}
                        aria-label={`${isActive ? "Pause" : "Activate"} ${agent.name}`}
                        aria-pressed={isActive}
                        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${isActive ? "bg-accent" : "bg-secondary"}`}
                      >
                        <span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-transform ${isActive ? "translate-x-6" : "translate-x-1"}`} />
                      </button>
                    </div>

                    <p className="mt-5 min-h-12 line-clamp-2 text-sm leading-6 text-muted-foreground">
                      {agent.system_instructions}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4">
                      <span className={`mr-auto flex items-center gap-1.5 text-xs font-medium ${isActive ? "text-accent" : "text-muted-foreground"}`}>
                        <CircleDot className="h-3.5 w-3.5" /> {STATUS_LABELS[agent.status]}
                      </span>
                      <span className="rounded-md bg-secondary px-2 py-1 text-[11px] text-muted-foreground">
                        {AGENT_MODELS.find((model) => model.id === agent.model)?.label ?? (agent.model || "Model not set")}
                      </span>
                      {agent.enabled_tools.map((tool) => (
                        <span key={tool.key} className="rounded-md bg-secondary px-2 py-1 text-[11px] text-muted-foreground">
                          {supportedToolKeys.has(tool.key) && tool.available !== false
                            ? tool.label
                            : `Unavailable · ${tool.label}`}
                        </span>
                      ))}
                    </div>
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <Button variant="outline" size="sm" onClick={() => void openDetails(agent)} className="border-border bg-transparent text-foreground">
                        <History className="mr-1.5 h-3.5 w-3.5" /> Details & history
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => openEditForm(agent)} className="border-border bg-transparent text-foreground">
                        <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit
                      </Button>
                      <Button variant="outline" size="sm" disabled={isBusy} onClick={() => void duplicateAgent(agent)} className="border-border bg-transparent text-foreground">
                        <Copy className="mr-1.5 h-3.5 w-3.5" /> Duplicate
                      </Button>
                      <Button variant="ghost" size="sm" disabled={isBusy} onClick={() => void deleteAgent(agent)} className="ml-auto text-muted-foreground hover:text-destructive">
                        <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete
                      </Button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      </main>
      <SiteFooter />

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-background/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-border bg-card shadow-2xl sm:max-w-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4 sm:px-6">
              <div>
                <h2 className="font-semibold text-foreground">{editingAgent ? "Edit agent" : "Create new agent"}</h2>
                <p className="mt-1 text-xs text-muted-foreground">Configure its purpose, model, tools, and operating boundaries.</p>
              </div>
              <button type="button" onClick={() => setFormOpen(false)} aria-label="Close agent form" className="rounded-lg p-2 text-muted-foreground hover:bg-secondary hover:text-foreground">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={submitForm} className="space-y-5 p-5 sm:p-6">
              <label className="block">
                <span className="text-sm font-medium text-foreground">Agent name</span>
                <input
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                  placeholder="e.g. Revenue analyst"
                  className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-accent"
                />
              </label>

              <label className="block">
                <span className="text-sm font-medium text-foreground">Description</span>
                <textarea
                  maxLength={1000}
                  rows={2}
                  value={form.description}
                  onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
                  placeholder="What is this agent responsible for?"
                  className="mt-2 w-full resize-y rounded-lg border border-border bg-background px-3 py-3 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground focus:border-accent"
                />
              </label>

              <label className="block">
                <span className="text-sm font-medium text-foreground">System instructions</span>
                <textarea
                  required
                  maxLength={20_000}
                  rows={5}
                  value={form.systemInstructions}
                  onChange={(event) => setForm((current) => ({ ...current, systemInstructions: event.target.value }))}
                  placeholder="Describe what this agent should do, how it should behave, and where it should stop."
                  className="mt-2 w-full resize-y rounded-lg border border-border bg-background px-3 py-3 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground focus:border-accent"
                />
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-sm font-medium text-foreground">AI model</span>
                  <select
                    required
                    value={form.model}
                    onChange={(event) => setForm((current) => ({ ...current, model: event.target.value }))}
                    className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-accent"
                  >
                    <option value="" disabled>Select a supported model</option>
                    {AGENT_MODELS.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
                  </select>
                  {editingAgent && form.model === "" && (
                    <span className="mt-1 block text-xs text-amber-400">
                      Current model “{editingAgent.model || "unset"}” is unsupported; choose a supported replacement.
                    </span>
                  )}
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-foreground">Autonomy level</span>
                  <select
                    value={form.autonomyLevel}
                    onChange={(event) => {
                      const autonomyLevel = AUTONOMY_LEVELS.find((level) => level.id === event.target.value)?.id
                      if (autonomyLevel) setForm((current) => ({ ...current, autonomyLevel }))
                    }}
                    className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-accent"
                  >
                    {AUTONOMY_LEVELS.map((level) => <option key={level.id} value={level.id}>{level.label}</option>)}
                  </select>
                </label>
              </div>
              <p className="-mt-3 text-xs text-muted-foreground">
                {AUTONOMY_LEVELS.find((level) => level.id === form.autonomyLevel)?.description}
              </p>

              <fieldset>
                <legend className="text-sm font-medium text-foreground">Available tools</legend>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {AGENT_TOOLS.map((tool) => {
                    const selected = form.toolKeys.includes(tool.key)
                    const availability = toolCatalog.find((item) => item.key === tool.key)
                    const available = availability?.available ?? false
                    const ToolIcon = TOOL_ICONS[tool.key]
                    return (
                      <button
                        type="button"
                        key={tool.key}
                        aria-pressed={selected}
                        disabled={!available && !selected}
                        onClick={() => toggleTool(tool.key)}
                        className={`flex items-center gap-3 rounded-lg border p-3 text-left transition-colors ${selected && available ? "border-accent bg-accent/10 text-accent" : "border-border bg-background text-muted-foreground hover:border-accent/50"} disabled:cursor-not-allowed disabled:opacity-50`}
                      >
                        <ToolIcon className="h-4 w-4 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-sm">{tool.label}</span>
                          <span className="block text-xs text-muted-foreground">
                            {available
                              ? tool.description
                              : availability?.unavailableReason ?? "Tool availability is unknown."}
                          </span>
                        </span>
                        {selected && available && <Check className="ml-auto h-4 w-4 shrink-0" />}
                        {!available && <span className="ml-auto text-[10px] font-medium uppercase">Unavailable</span>}
                      </button>
                    )
                  })}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Web Search and Approved HTTP API require server-side configuration. Workspace data stays owner-scoped; arbitrary SQL is unavailable.
                </p>
              </fieldset>

              <label className="flex items-start gap-3 rounded-lg border border-border bg-background p-3">
                <input
                  type="checkbox"
                  checked={form.requireApproval}
                  onChange={(event) => setForm((current) => ({ ...current, requireApproval: event.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                />
                <span>
                  <span className="block text-sm font-medium text-foreground">Require approval for actions</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Pause external actions for review. Persistent memory writes and approved HTTP API calls always require approval.
                  </span>
                </span>
              </label>
              <p className="-mt-3 text-xs text-muted-foreground">
                Supervised agents require approval before every tool action. Autonomous agents still cannot bypass approval for memory writes or HTTP API calls.
              </p>

              {formError && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">{formError}</p>}
              <div className="flex flex-col-reverse gap-2 border-t border-border pt-5 sm:flex-row sm:justify-end">
                <Button type="button" variant="outline" disabled={saving} onClick={() => setFormOpen(false)} className="border-border bg-transparent text-foreground">
                  Cancel
                </Button>
                <Button type="submit" disabled={saving} className="bg-accent text-accent-foreground hover:bg-accent/90">
                  {saving ? <Activity className="mr-2 h-4 w-4 animate-pulse" /> : <WandSparkles className="mr-2 h-4 w-4" />}
                  {saving ? "Saving…" : editingAgent ? "Save changes" : "Create agent"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {detailsOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-background/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-border bg-card shadow-2xl sm:max-w-3xl sm:rounded-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card/95 px-5 py-4 backdrop-blur sm:px-6">
              <div>
                <h2 className="font-semibold text-foreground">{details?.agent.name ?? "Agent details"}</h2>
                <p className="mt-1 text-xs text-muted-foreground">Configuration and recent execution history</p>
              </div>
              <button type="button" onClick={() => setDetailsOpen(false)} aria-label="Close agent details" className="rounded-lg p-2 text-muted-foreground hover:bg-secondary hover:text-foreground">
                <X className="h-5 w-5" />
              </button>
            </div>

            {detailsLoading ? (
              <p role="status" className="p-8 text-center text-sm text-muted-foreground">Loading agent details…</p>
            ) : detailsError ? (
              <div role="alert" className="m-5 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{detailsError}</div>
            ) : details ? (
              <div className="space-y-7 p-5 sm:p-6">
                <section className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-border bg-background p-4">
                    <p className="text-xs uppercase tracking-wider text-muted-foreground">Execution status</p>
                    <p className="mt-2 flex items-center gap-2 font-medium text-foreground"><CircleDot className="h-4 w-4 text-accent" />{STATUS_LABELS[details.agent.status]}</p>
                  </div>
                  <div className="rounded-xl border border-border bg-background p-4">
                    <p className="text-xs uppercase tracking-wider text-muted-foreground">Owner</p>
                    <p className="mt-2 truncate font-medium text-foreground">{details.agent.owner_email ?? "Your account"}</p>
                  </div>
                  <div className="rounded-xl border border-border bg-background p-4">
                    <p className="text-xs uppercase tracking-wider text-muted-foreground">AI model</p>
                    <p className="mt-2 font-medium text-foreground">{AGENT_MODELS.find((model) => model.id === details.agent.model)?.label ?? (details.agent.model || "Not set")}</p>
                  </div>
                  <div className="rounded-xl border border-border bg-background p-4">
                    <p className="text-xs uppercase tracking-wider text-muted-foreground">Created</p>
                    <p className="mt-2 flex items-center gap-2 font-medium text-foreground"><Clock3 className="h-4 w-4 text-muted-foreground" />{formatDate(details.agent.created_at)}</p>
                  </div>
                  <div className="rounded-xl border border-border bg-background p-4">
                    <p className="text-xs uppercase tracking-wider text-muted-foreground">Autonomy</p>
                    <p className="mt-2 font-medium capitalize text-foreground">{details.agent.autonomy_level}</p>
                  </div>
                  <div className="rounded-xl border border-border bg-background p-4">
                    <p className="text-xs uppercase tracking-wider text-muted-foreground">Approval policy</p>
                    <p className="mt-2 flex items-center gap-2 font-medium text-foreground">
                      <ShieldCheck className="h-4 w-4 text-accent" />
                      {details.agent.require_approval ? "Approval required" : "Approval not required"}
                    </p>
                  </div>
                </section>

                {details.agent.description && (
                  <section>
                    <h3 className="text-sm font-semibold text-foreground">Description</h3>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{details.agent.description}</p>
                  </section>
                )}
                <section>
                  <h3 className="text-sm font-semibold text-foreground">System instructions</h3>
                  <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-background p-4 font-sans text-sm leading-6 text-muted-foreground">{details.agent.system_instructions}</pre>
                </section>
                <section>
                  <h3 className="text-sm font-semibold text-foreground">Enabled tools</h3>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {details.agent.enabled_tools.length > 0 ? details.agent.enabled_tools.map((tool) => (
                      <span key={tool.key} className="rounded-md bg-secondary px-2.5 py-1.5 text-xs text-foreground">
                        {supportedToolKeys.has(tool.key) && tool.available !== false
                          ? tool.label
                          : `Unavailable · ${tool.label}`}
                      </span>
                    )) : <span className="text-sm text-muted-foreground">No tools enabled.</span>}
                  </div>
                </section>

                <section>
                  <h3 className="text-sm font-semibold text-foreground">Run agent</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Uses the saved instructions and model with bounded, server-enforced tools. Sensitive actions pause for your approval.
                  </p>
                  <form onSubmit={submitAgentRun} className="mt-3 space-y-3">
                    <textarea
                      required
                      maxLength={20_000}
                      rows={3}
                      value={runPrompt}
                      onChange={(event) => setRunPrompt(event.target.value)}
                      placeholder="Describe the task for this agent."
                      disabled={runBusy || details.agent.status !== "active"}
                      className="w-full resize-y rounded-lg border border-border bg-background px-3 py-3 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground focus:border-accent disabled:opacity-60"
                    />
                    {runError && <p role="alert" className="text-sm text-destructive">{runError}</p>}
                    {runOutput && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-background p-3 font-sans text-sm leading-6 text-foreground">{runOutput}</pre>}
                    {runEvents.length > 0 && (
                      <div aria-live="polite" className="max-h-64 space-y-2 overflow-auto rounded-lg border border-border bg-background p-3">
                        {runEvents.map((event, index) => (
                          <div key={`${event.type}-${event.runId ?? ""}-${index}`} className="text-xs leading-5 text-muted-foreground">
                            <span className="font-medium text-foreground">
                              {event.type === "tool_call" ? `${event.toolName ?? "Tool"} started` :
                                event.type === "tool_result" ? `${event.toolName ?? "Tool"} result` :
                                  event.type === "tool_error" ? `${event.toolName ?? "Tool"} error` :
                                    event.type === "approval_required" ? "Approval required" :
                                      event.type === "tool_unavailable" ? "Tool unavailable" :
                                        event.type === "plan" ? "Execution plan" :
                                          event.type === "step" ? "Model step" : event.type.replaceAll("_", " ")}
                            </span>
                            {event.message && <span>: {event.message}</span>}
                            {event.persistenceWarning && (
                              <p role="status" className="mt-1 text-amber-700 dark:text-amber-300">
                                {event.persistenceWarning}
                              </p>
                            )}
                            {event.action && <p className="mt-1 text-foreground">{event.action}</p>}
                            {event.type === "plan" && Array.isArray(event.steps) && (
                              <ol className="mt-1 list-inside list-decimal">
                                {event.steps.filter((step): step is string => typeof step === "string").map((step, stepIndex) => (
                                  <li key={`${stepIndex}-${step.slice(0, 24)}`}>{step}</li>
                                ))}
                              </ol>
                            )}
                            {(event.type === "tool_call" || event.type === "tool_result") && (
                              <pre className="mt-1 max-h-20 overflow-auto whitespace-pre-wrap break-all rounded bg-secondary/60 p-2 text-[11px]">
                                {formatExecutionData(event.type === "tool_call" ? event.input : event.output)}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {details.agent.status !== "active" && (
                      <p className="text-xs text-muted-foreground">Activate this agent before running it.</p>
                    )}
                    <div className="flex justify-end gap-2">
                      {runBusy && runId && (
                        <Button type="button" variant="outline" onClick={() => void cancelAgentRun()} className="border-border bg-transparent text-foreground">
                          Cancel run
                        </Button>
                      )}
                      <Button type="submit" disabled={runBusy || details.agent.status !== "active" || !runPrompt.trim()} className="bg-accent text-accent-foreground hover:bg-accent/90">
                        {runBusy ? <Activity className="mr-2 h-4 w-4 animate-pulse" /> : <WandSparkles className="mr-2 h-4 w-4" />}
                        {runBusy ? "Running…" : "Run agent"}
                      </Button>
                    </div>
                  </form>
                </section>

                <section>
                  <div className="flex items-center justify-between gap-4">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <History className="h-4 w-4 text-accent" /> Execution history
                    </h3>
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-muted-foreground">Most recent 50 runs</span>
                      {details.history.length > 0 && (
                        <button
                          type="button"
                          disabled={clearingAllHistory}
                          onClick={() => void clearAllHistory()}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {clearingAllHistory ? "Clearing…" : "Clear all history"}
                        </button>
                      )}
                    </div>
                  </div>
                  {historyError && <p role="alert" className="mt-2 text-sm text-destructive">{historyError}</p>}
                  {details.history.length === 0 ? (
                    <p className="mt-3 rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                      No execution history is linked to this agent yet.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-3">
                      {details.history.map((run) => {
                        const expanded = expandedRunIds.has(run.id)
                        const steps = Array.isArray(run.steps) ? run.steps.filter(isRecord) : []
                        const usage = isRecord(run.usage) ? run.usage : null
                        const runIsDeleting = deletingRunIds.has(run.id)
                        const statusClass =
                          run.status === "completed"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : run.status === "failed"
                              ? "border-destructive/30 bg-destructive/10 text-destructive"
                              : "border-border bg-secondary/60 text-muted-foreground"

                        return (
                          <article key={run.id} className="rounded-xl border border-border bg-background p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className={`rounded-full border px-2 py-0.5 text-xs font-medium capitalize ${statusClass}`}>
                                {run.status === "completed"
                                  ? "Completed"
                                  : run.status === "failed"
                                    ? "Failed"
                                    : run.status.replaceAll("_", " ")}
                              </span>
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-muted-foreground">{formatDate(run.started_at ?? run.created_at)}</span>
                                <button
                                  type="button"
                                  aria-label={runIsDeleting ? "Deleting run" : "Delete run"}
                                  title="Delete run"
                                  disabled={runIsDeleting || clearingAllHistory}
                                  onClick={() => void deleteRun(run)}
                                  className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                            <p className="mt-2 text-sm text-foreground">{run.prompt}</p>
                            <div className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                              <span>
                                Tokens: {typeof usage?.totalTokens === "number" ? usage.totalTokens : "—"}
                              </span>
                              {usage && (
                                <span>
                                  {typeof usage.inputTokens === "number" ? usage.inputTokens : 0} in
                                  {" / "}
                                  {typeof usage.outputTokens === "number" ? usage.outputTokens : 0} out
                                </span>
                              )}
                            </div>
                            {run.output ? (
                              <div className="mt-2 line-clamp-2 text-sm leading-6 text-muted-foreground">
                                <ReactMarkdown>{run.output}</ReactMarkdown>
                              </div>
                            ) : (
                              <p className="mt-2 text-sm text-muted-foreground">
                                {run.error ? "No final response was recorded." : "No output was recorded."}
                              </p>
                            )}
                            <button
                              type="button"
                              aria-expanded={expanded}
                              aria-controls={`run-details-${run.id}`}
                              onClick={() => toggleRunExpanded(run.id)}
                              className="mt-2 text-xs font-medium text-accent/80 underline-offset-4 hover:text-accent hover:underline"
                            >
                              {expanded ? "Show less" : "Show full output"}
                            </button>
                            {expanded && (
                              <div id={`run-details-${run.id}`} className="mt-3 space-y-4 border-t border-border pt-3">
                                <section>
                                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                    Final response
                                  </h4>
                                  {run.output ? (
                                    <div className="mt-2 text-sm leading-6 text-foreground [&_h1]:mb-2 [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_li]:my-1 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-3 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_strong]:font-semibold [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-5">
                                      <ReactMarkdown>{run.output}</ReactMarkdown>
                                    </div>
                                  ) : (
                                    <p className="mt-2 text-sm text-muted-foreground">No final response was recorded.</p>
                                  )}
                                  {run.error && <p className="mt-2 text-sm text-destructive">{run.error}</p>}
                                </section>
                                <section>
                                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                    Execution log
                                  </h4>
                                  {steps.length > 0 ? (
                                    <ol className="mt-2 space-y-3 border-l border-border pl-3">
                                      {steps.map((step, index) => {
                                        const label =
                                          step.type === "tool_call"
                                            ? `${typeof step.toolName === "string" ? step.toolName : "Tool"} started`
                                            : step.type === "tool_result"
                                              ? `${typeof step.toolName === "string" ? step.toolName : "Tool"} completed`
                                              : step.type === "tool_error"
                                                ? `${typeof step.toolName === "string" ? step.toolName : "Tool"} failed`
                                                : step.type === "plan"
                                                  ? "Execution plan"
                                                  : step.type === "step"
                                                    ? "Model step"
                                                    : typeof step.type === "string"
                                                      ? step.type.replaceAll("_", " ")
                                                      : "Execution event"

                                        return (
                                          <li key={`${run.id}-step-${index}`} className="text-xs leading-5 text-muted-foreground">
                                            <p className="font-medium text-foreground">{label}</p>
                                            {typeof step.message === "string" && <p>{step.message}</p>}
                                            {typeof step.action === "string" && (
                                              <p className="mt-1 text-foreground">{step.action}</p>
                                            )}
                                            {step.type === "plan" && Array.isArray(step.steps) && (
                                              <ol className="mt-1 list-inside list-decimal">
                                                {step.steps.filter((item): item is string => typeof item === "string").map((item, itemIndex) => (
                                                  <li key={`${index}-${itemIndex}`}>{item}</li>
                                                ))}
                                              </ol>
                                            )}
                                            {(step.type === "tool_call" && step.input !== undefined) ||
                                            (step.type === "tool_result" && step.output !== undefined) ? (
                                              <pre className="mt-1 overflow-auto whitespace-pre-wrap break-words rounded bg-secondary/60 p-2 text-[11px] leading-5">
                                                {formatFullExecutionData(
                                                  step.type === "tool_call" ? step.input : step.output,
                                                )}
                                              </pre>
                                            ) : null}
                                          </li>
                                        )
                                      })}
                                    </ol>
                                  ) : (
                                    <p className="mt-2 text-sm text-muted-foreground">No execution events were recorded.</p>
                                  )}
                                </section>
                              </div>
                            )}
                            {details.approvals
                              .filter((approval) => approval.agent_run_id === run.id)
                              .map((approval) => {
                                const approvalInput = getAgentApprovalInput(approval.context)
                                return (
                                  <div key={approval.id} className="mt-3 rounded-lg border border-accent/40 bg-accent/5 p-3">
                                    <p className="text-sm font-medium text-foreground">Approval required</p>
                                    <p className="mt-1 text-sm text-muted-foreground">{approval.requested_action}</p>
                                    {approvalInput ? (
                                      <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border/60 bg-background/60 p-3 text-xs text-muted-foreground">
                                        {approvalInput}
                                      </pre>
                                    ) : (
                                      <p className="mt-2 text-xs text-amber-300">
                                        Request details are unavailable or too large. Approval is disabled; reject this request.
                                      </p>
                                    )}
                                    <div className="mt-3 flex flex-wrap gap-2">
                                      <Button
                                        type="button"
                                        size="sm"
                                        disabled={runBusy || !approvalInput}
                                        onClick={() => void respondToApproval(approval, "approved")}
                                        className="bg-accent text-accent-foreground hover:bg-accent/90"
                                      >
                                        Approve
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={runBusy}
                                        onClick={() => void respondToApproval(approval, "rejected")}
                                        className="border-border bg-transparent text-foreground"
                                      >
                                        Reject
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        disabled={runBusy}
                                        onClick={() => void cancelAgentRun(run.id)}
                                        className="text-muted-foreground"
                                      >
                                        Cancel run
                                      </Button>
                                    </div>
                                  </div>
                                )
                              })}
                          </article>
                        )
                      })}
                    </div>
                  )}
                </section>

                <div className="flex justify-end border-t border-border pt-4">
                  <Button variant="outline" onClick={() => openEditForm(details.agent)} className="border-border bg-transparent text-foreground">
                    <Pencil className="mr-2 h-4 w-4" /> Edit agent
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}
