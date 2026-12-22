"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Bot,
  Check,
  CheckCircle2,
  Clock3,
  Database,
  History,
  LoaderCircle,
  Radio,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Timer,
  X,
  Zap,
} from "lucide-react"
import { SiteHeader } from "@/components/site-header"
import { Button } from "@/components/ui/button"
import { getAgentApprovalInput } from "@/lib/agents"

type DashboardStats = {
  totalAgents: number
  activeAgents: number
  pausedAgents: number
  runningTasks: number
  completedTasks: number
  failedTasks: number
  pendingApprovals: number
}

type DashboardAgent = {
  id: string
  name: string
  status: string
  created_at: string
  updated_at: string
}

type DashboardRun = {
  id: string
  agent_id: string | null
  status: string
  model: string
  prompt: string
  output: string | null
  error: string | null
  error_message: string | null
  usage: unknown
  started_at: string | null
  completed_at: string | null
  created_at: string
  updated_at: string
}

type DashboardStep = {
  id: string
  agent_run_id: string
  sequence_no: number
  step_type: string
  status: string
  message: string | null
  text_content: string | null
  data: unknown
  started_at: string | null
  completed_at: string | null
  created_at: string
}

type DashboardApproval = {
  id: string
  agent_run_id: string
  agent_id: string | null
  requested_action: string
  context: unknown
  status: string
  requested_at: string
}

type DashboardData = {
  stats: DashboardStats
  agents: DashboardAgent[]
  activeRuns: DashboardRun[]
  recentRuns: DashboardRun[]
  recentSteps: DashboardStep[]
  approvals: DashboardApproval[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string"
}

function isAgent(value: unknown): value is DashboardAgent {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.status === "string" &&
    typeof value.created_at === "string" &&
    typeof value.updated_at === "string"
  )
}

function isRun(value: unknown): value is DashboardRun {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    isStringOrNull(value.agent_id) &&
    typeof value.status === "string" &&
    typeof value.model === "string" &&
    typeof value.prompt === "string" &&
    isStringOrNull(value.output) &&
    isStringOrNull(value.error) &&
    isStringOrNull(value.error_message) &&
    isStringOrNull(value.started_at) &&
    isStringOrNull(value.completed_at) &&
    typeof value.created_at === "string" &&
    typeof value.updated_at === "string"
  )
}

function isStep(value: unknown): value is DashboardStep {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.agent_run_id === "string" &&
    isStringOrNull(value.agent_id) &&
    typeof value.sequence_no === "number" &&
    typeof value.step_type === "string" &&
    typeof value.status === "string" &&
    isStringOrNull(value.message) &&
    isStringOrNull(value.text_content) &&
    isStringOrNull(value.started_at) &&
    isStringOrNull(value.completed_at) &&
    typeof value.created_at === "string"
  )
}

function isApproval(value: unknown): value is DashboardApproval {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.agent_run_id === "string" &&
    typeof value.requested_action === "string" &&
    typeof value.status === "string" &&
    typeof value.requested_at === "string"
  )
}

function parseDashboard(value: unknown): DashboardData | null {
  if (
    !isRecord(value) ||
    !Array.isArray(value.agents) ||
    !value.agents.every(isAgent) ||
    !Array.isArray(value.activeRuns) ||
    !value.activeRuns.every(isRun) ||
    !Array.isArray(value.recentRuns) ||
    !value.recentRuns.every(isRun) ||
    !Array.isArray(value.recentSteps) ||
    !value.recentSteps.every(isStep) ||
    !Array.isArray(value.approvals) ||
    !value.approvals.every(isApproval)
  ) {
    return null
  }
  if (!isRecord(value.stats)) return null
  const stats = value.stats

  const statKeys: Array<keyof DashboardStats> = [
    "totalAgents",
    "activeAgents",
    "pausedAgents",
    "runningTasks",
    "completedTasks",
    "failedTasks",
    "pendingApprovals",
  ]
  if (!statKeys.every((key) => Number.isInteger(stats[key]) && (stats[key] as number) >= 0)) {
    return null
  }
  return value as unknown as DashboardData
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-US", {
    notation: value >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(value)
}

function formatDate(value: string | null) {
  if (!value) return "—"
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return "—"
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

function formatDuration(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return "Duration unavailable"
  const seconds = Math.floor(durationMs / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

function formatElapsed(start: string | null, end?: string | null) {
  if (!start) return "Duration unavailable"
  const startTime = new Date(start).getTime()
  const endTime = end ? new Date(end).getTime() : Date.now()
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime < startTime) {
    return "Duration unavailable"
  }
  return formatDuration(endTime - startTime)
}

function getStatusTone(status: string) {
  if (status === "active" || status === "completed" || status === "approved") {
    return "border-accent/30 bg-accent/10 text-accent"
  }
  if (status === "running" || status === "awaiting_approval" || status === "pending") {
    return "border-sky-400/30 bg-sky-400/10 text-sky-300"
  }
  if (status === "failed" || status === "rejected" || status === "cancelled") {
    return "border-destructive/30 bg-destructive/10 text-destructive"
  }
  return "border-border bg-secondary/60 text-muted-foreground"
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ${getStatusTone(status)}`}>
      {status === "running" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
      {status.replaceAll("_", " ")}
    </span>
  )
}

function Panel({
  title,
  icon: Icon,
  action,
  children,
  className = "",
}: {
  title: string
  icon: typeof Activity
  action?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={`min-w-0 rounded-2xl border border-border/80 bg-card/80 p-5 shadow-[0_16px_50px_-36px_rgba(0,0,0,0.8)] sm:p-6 ${className}`}>
      <div className="mb-5 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2.5 text-sm font-semibold text-foreground">
          <Icon className="h-4 w-4 text-accent" />
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>
}

function getStepToolName(step: DashboardStep) {
  if (!isRecord(step.data)) return step.step_type.replaceAll("_", " ")
  const toolName = step.data.toolName
  return typeof toolName === "string" ? toolName.replaceAll("_", " ") : step.step_type.replaceAll("_", " ")
}

function getStepDetails(step: DashboardStep) {
  if (step.text_content) return step.text_content.slice(0, 1000)
  if (isRecord(step.data) && step.data.output !== undefined) {
    try {
      const output = step.data.output
      return (typeof output === "string" ? output : JSON.stringify(output)).slice(0, 500)
    } catch {
      return "Structured output unavailable."
    }
  }
  return step.message ?? ""
}

function readUsage(value: unknown) {
  if (!isRecord(value)) return { input: 0, output: 0, total: 0 }
  const input = typeof value.inputTokens === "number" && Number.isFinite(value.inputTokens) ? value.inputTokens : 0
  const output = typeof value.outputTokens === "number" && Number.isFinite(value.outputTokens) ? value.outputTokens : 0
  const total = typeof value.totalTokens === "number" && Number.isFinite(value.totalTokens) ? value.totalTokens : input + output
  return { input, output, total }
}

async function consumeApprovalResponse(response: Response) {
  const contentType = response.headers.get("content-type") ?? ""
  if (contentType.includes("application/json")) {
    const body: unknown = await response.json()
    if (response.ok && isRecord(body) && body.pending === true) return
    throw new Error(isRecord(body) && typeof body.error === "string" ? body.error : "Could not update approval.")
  }
  if (!response.ok) throw new Error("Could not resume the approved agent run.")
  if (!response.body) throw new Error("The agent returned an empty execution stream.")

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let streamError = ""
  const inspectFrame = (frame: string) => {
    const dataLine = frame.split(/\r?\n/).find((line) => line.startsWith("data:"))
    if (!dataLine) return
    try {
      const event: unknown = JSON.parse(dataLine.slice(5).trim())
      if (isRecord(event) && event.type === "error") {
        streamError = typeof event.error === "string" ? event.error : "Agent execution failed."
      }
      if (isRecord(event) && event.type === "cancelled") {
        streamError = typeof event.message === "string" ? event.message : "Agent run was cancelled."
      }
    } catch {
      streamError = "The agent returned an invalid execution event."
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop() ?? ""
      for (const frame of frames) inspectFrame(frame)
      if (done) break
    }
    if (buffer.trim()) inspectFrame(buffer)
  } finally {
    reader.releaseLock()
  }
  if (streamError) throw new Error(streamError)
}

export function WorkspaceDashboard() {
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState("")
  const [approvalMessage, setApprovalMessage] = useState("")
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const requestInFlight = useRef(false)
  const manualRefreshPending = useRef(false)
  const loadDashboardRef = useRef<(manual?: boolean) => Promise<void>>(async () => {})

  const loadDashboard = useCallback(async (manual = false) => {
    if (requestInFlight.current) {
      if (manual) {
        setRefreshing(true)
        manualRefreshPending.current = true
      }
      return
    }
    requestInFlight.current = true
    if (manual) setRefreshing(true)
    try {
      const response = await fetch("/api/workspace/dashboard", { cache: "no-store" })
      let payload: unknown = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok) {
        const message = isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : response.status === 401
            ? "Sign in to view your workspace."
            : "Could not load workspace data."
        throw new Error(message)
      }
      const parsed = parseDashboard(payload)
      if (!parsed) throw new Error("The server returned invalid workspace data.")
      setDashboard(parsed)
      setUpdatedAt(new Date().toISOString())
      setError("")
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load workspace data.")
    } finally {
      requestInFlight.current = false
      setLoading(false)
      if (manual) setRefreshing(false)
      if (manualRefreshPending.current) {
        manualRefreshPending.current = false
        void loadDashboardRef.current(true)
      }
    }
  }, [])

  useEffect(() => {
    loadDashboardRef.current = loadDashboard
  }, [loadDashboard])

  useEffect(() => {
    void loadDashboardRef.current()
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadDashboardRef.current()
    }, 15_000)
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void loadDashboardRef.current()
    }
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => {
      window.clearInterval(intervalId)
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [])

  const agentNames = useMemo(
    () => new Map((dashboard?.agents ?? []).map((agent) => [agent.id, agent.name])),
    [dashboard?.agents],
  )
  const stepsByRun = useMemo(() => {
    const grouped = new Map<string, DashboardStep[]>()
    for (const step of dashboard?.recentSteps ?? []) {
      const current = grouped.get(step.agent_run_id) ?? []
      current.push(step)
      grouped.set(step.agent_run_id, current)
    }
    return grouped
  }, [dashboard?.recentSteps])

  const activities = useMemo(() => {
    if (!dashboard) return []
    const stepActivities = dashboard.recentSteps.map((step) => ({
      id: `step-${step.id}`,
      title: step.step_type === "tool_call" ? getStepToolName(step) : step.step_type.replaceAll("_", " "),
      detail: step.message ?? getStepDetails(step),
      status: step.status,
      agent: agentNames.get(dashboard.recentRuns.find((run) => run.id === step.agent_run_id)?.agent_id ?? "") ?? "Agent",
      timestamp: step.completed_at ?? step.created_at,
    }))
    const runActivities = dashboard.recentRuns.map((run) => ({
      id: `run-${run.id}`,
      title: `Run ${run.status.replaceAll("_", " ")}`,
      detail: run.prompt,
      status: run.status,
      agent: agentNames.get(run.agent_id ?? "") ?? "Agent",
      timestamp: run.completed_at ?? run.updated_at ?? run.created_at,
    }))
    return [...stepActivities, ...runActivities]
      .sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime())
      .slice(0, 12)
  }, [agentNames, dashboard])

  const performance = useMemo(() => {
    if (!dashboard) return []
    const grouped = new Map<string, { runs: number; completed: number; failed: number; durations: number[] }>()
    for (const run of dashboard.recentRuns) {
      if (!run.agent_id) continue
      const current = grouped.get(run.agent_id) ?? { runs: 0, completed: 0, failed: 0, durations: [] }
      current.runs += 1
      if (run.status === "completed") {
        current.completed += 1
        if (run.started_at && run.completed_at) {
          const duration = new Date(run.completed_at).getTime() - new Date(run.started_at).getTime()
          if (Number.isFinite(duration) && duration >= 0) current.durations.push(duration)
        }
      }
      if (run.status === "failed") current.failed += 1
      grouped.set(run.agent_id, current)
    }
    return [...grouped.entries()]
      .map(([agentId, metrics]) => ({
        agentId,
        name: agentNames.get(agentId) ?? "Agent",
        ...metrics,
        successRate: metrics.completed + metrics.failed > 0
          ? Math.round((metrics.completed / (metrics.completed + metrics.failed)) * 100)
          : null,
        averageDuration: metrics.durations.length > 0
          ? metrics.durations.reduce((sum, duration) => sum + duration, 0) / metrics.durations.length
          : null,
      }))
      .sort((left, right) => right.runs - left.runs)
      .slice(0, 6)
  }, [agentNames, dashboard])

  const tokenUsage = useMemo(() => {
    return (dashboard?.recentRuns ?? []).reduce(
      (total, run) => {
        const usage = readUsage(run.usage)
        return {
          input: total.input + usage.input,
          output: total.output + usage.output,
          total: total.total + usage.total,
        }
      },
      { input: 0, output: 0, total: 0 },
    )
  }, [dashboard?.recentRuns])

  const toolUsage = useMemo(() => {
    const counts = new Map<string, { total: number; failed: number }>()
    for (const step of dashboard?.recentSteps ?? []) {
      if (step.step_type !== "tool_call") continue
      const name = getStepToolName(step)
      const current = counts.get(name) ?? { total: 0, failed: 0 }
      current.total += 1
      if (step.status === "failed") current.failed += 1
      counts.set(name, current)
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, ...count }))
      .sort((left, right) => right.total - left.total)
      .slice(0, 6)
  }, [dashboard?.recentSteps])

  async function respondToApproval(approval: DashboardApproval, decision: "approved" | "rejected") {
    setBusyApprovalId(approval.id)
    setApprovalMessage("")
    setError("")
    try {
      const response = await fetch(`/api/agent/approvals/${approval.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ decision }),
      })
      await consumeApprovalResponse(response)
      setApprovalMessage(decision === "approved" ? "Approval recorded." : "Request rejected.")
      await loadDashboard(true)
    } catch (approvalError) {
      setError(approvalError instanceof Error ? approvalError.message : "Could not update approval.")
      await loadDashboard()
    } finally {
      setBusyApprovalId(null)
    }
  }

  const stats = dashboard?.stats
  const metrics = stats
    ? [
        { label: "Total agents", value: stats.totalAgents, icon: Bot, tone: "text-sky-300" },
        { label: "Active agents", value: stats.activeAgents, icon: Activity, tone: "text-accent" },
        { label: "Paused agents", value: stats.pausedAgents, icon: Timer, tone: "text-amber-300" },
        { label: "Running tasks", value: stats.runningTasks, icon: Zap, tone: "text-sky-300" },
        { label: "Completed tasks", value: stats.completedTasks, icon: CheckCircle2, tone: "text-accent" },
        { label: "Failed tasks", value: stats.failedTasks, icon: AlertCircle, tone: "text-rose-300" },
        { label: "Pending approvals", value: stats.pendingApprovals, icon: ShieldCheck, tone: "text-amber-300" },
      ]
    : []

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
        <div className="relative mb-8 overflow-hidden rounded-3xl border border-border bg-card/70 p-6 sm:p-8">
          <div className="pointer-events-none absolute -right-20 -top-32 h-72 w-72 rounded-full bg-accent/10 blur-3xl" />
          <div className="relative flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
            <div className="max-w-3xl">
              <p className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-accent">
                <span className="h-px w-7 bg-accent" /> Operational workspace
              </p>
              <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">Agent operations</h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
                Live execution state, approvals, history, and usage from your agent workspace.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-xs text-muted-foreground">
                {updatedAt ? `Updated ${formatDate(updatedAt)}` : "Waiting for workspace data"}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={refreshing || loading}
                onClick={() => void loadDashboard(true)}
                className="border-border bg-background/70 text-foreground"
              >
                <RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                Refresh
              </Button>
              <Link href="/agents" className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-semibold text-accent-foreground hover:bg-accent/90">
                Manage agents <ArrowUpRight className="ml-2 h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-6 flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="flex-1">{error}</span>
            {!dashboard && <Button variant="outline" size="sm" onClick={() => void loadDashboard(true)} className="border-destructive/40 bg-transparent text-foreground">Retry</Button>}
          </div>
        )}
        {approvalMessage && (
          <div role="status" className="mb-6 rounded-xl border border-accent/25 bg-accent/5 px-4 py-3 text-sm text-accent">
            {approvalMessage}
          </div>
        )}

        {loading && !dashboard ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 7 }, (_, index) => (
              <div key={index} className="h-28 animate-pulse rounded-2xl border border-border bg-card/70" />
            ))}
            <div className="col-span-full py-4 text-center text-sm text-muted-foreground">
              <LoaderCircle className="mr-2 inline h-4 w-4 animate-spin" /> Loading owner-scoped workspace records…
            </div>
          </div>
        ) : dashboard ? (
          <>
            <section aria-label="Workspace statistics" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
              {metrics.map((metric) => {
                const Icon = metric.icon
                return (
                  <div key={metric.label} className="rounded-2xl border border-border/80 bg-card/80 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{metric.label}</p>
                      <Icon className={`h-4 w-4 ${metric.tone}`} />
                    </div>
                    <p className="mt-4 text-3xl font-semibold tracking-tight text-foreground">{formatNumber(metric.value)}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">Your account</p>
                  </div>
                )
              })}
            </section>

            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              <Panel title="Live Agent Status" icon={Radio}>
                {dashboard.agents.length === 0 ? (
                  <EmptyState>No agents yet. Create an agent to see its operational status here.</EmptyState>
                ) : (
                  <div className="space-y-2">
                    {dashboard.agents.slice(0, 8).map((agent) => {
                      const run = dashboard.activeRuns.find((item) => item.agent_id === agent.id)
                      const latestStep = run ? (stepsByRun.get(run.id) ?? [])[0] : null
                      return (
                        <div key={agent.id} className="flex items-center gap-3 rounded-xl border border-border/70 bg-background/40 p-3">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${run ? "animate-pulse bg-accent" : agent.status === "active" ? "bg-sky-400" : "bg-slate-500"}`} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-foreground">{agent.name}</p>
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">
                              {run
                                ? latestStep?.message ?? "Run active · waiting for latest event"
                                : `Updated ${formatDate(agent.updated_at)}`}
                            </p>
                          </div>
                          <StatusBadge status={run ? "running" : agent.status} />
                        </div>
                      )
                    })}
                    {dashboard.agents.length > 8 && (
                      <Link href="/agents" className="block pt-1 text-center text-xs text-accent hover:underline">
                        Manage all agents
                      </Link>
                    )}
                  </div>
                )}
              </Panel>

              <Panel title="Execution Progress" icon={Activity} action={<span className="text-[10px] uppercase tracking-wide text-muted-foreground">Live refresh · 15 sec</span>}>
                {dashboard.activeRuns.length === 0 ? (
                  <EmptyState>No tasks are running right now.</EmptyState>
                ) : (
                  <div className="space-y-4">
                    {dashboard.activeRuns.slice(0, 5).map((run) => {
                      const runSteps = stepsByRun.get(run.id) ?? []
                      const completedModelSteps = runSteps.filter((step) => step.step_type === "model" && step.status === "completed").length
                      const progress = Math.min(100, Math.round((completedModelSteps / 12) * 100))
                      const latestStep = runSteps[0]
                      return (
                        <div key={run.id} className="rounded-xl border border-border/70 bg-background/40 p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-foreground">{agentNames.get(run.agent_id ?? "") ?? "Agent run"}</p>
                              <p className="mt-1 truncate text-xs text-muted-foreground">{latestStep?.message ?? run.prompt}</p>
                            </div>
                            <span className="shrink-0 text-xs tabular-nums text-accent">{completedModelSteps}/12 steps</span>
                          </div>
                          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-secondary">
                            <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${progress}%` }} />
                          </div>
                          <div className="mt-2 flex justify-between text-[10px] text-muted-foreground">
                            <span>Started {formatDate(run.started_at)}</span>
                            <span>{formatElapsed(run.started_at)} elapsed</span>
                          </div>
                        </div>
                      )
                    })}
                    {dashboard.stats.runningTasks > dashboard.activeRuns.length && (
                      <p className="text-center text-xs text-muted-foreground">
                        Showing {dashboard.activeRuns.length} of {dashboard.stats.runningTasks} running tasks.
                      </p>
                    )}
                  </div>
                )}
              </Panel>
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              <Panel title="Terminal Logs" icon={Terminal} action={<span className="text-[10px] uppercase tracking-wide text-muted-foreground">Latest 40 events</span>}>
                {dashboard.recentSteps.length === 0 ? (
                  <EmptyState>Execution logs will appear when an agent starts a run.</EmptyState>
                ) : (
                  <div className="max-h-[390px] space-y-2 overflow-auto rounded-xl border border-border bg-[#04111d] p-3 font-mono text-[11px] leading-5">
                    {dashboard.recentSteps.slice(0, 40).map((step) => (
                      <div key={step.id} className="border-b border-border/50 pb-2 last:border-0">
                        <div className="flex flex-wrap gap-x-2">
                          <span className="text-slate-500">{formatDate(step.completed_at ?? step.created_at)}</span>
                          <span className="text-sky-300">{getStepToolName(step)}</span>
                          <span className={step.status === "failed" ? "text-rose-300" : step.status === "completed" ? "text-accent" : "text-amber-300"}>
                            [{step.status}]
                          </span>
                        </div>
                        <p className="mt-0.5 break-words text-slate-300">{getStepDetails(step) || "Execution step recorded."}</p>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>

              <Panel title="Recent Agent Activities" icon={History}>
                {activities.length === 0 ? (
                  <EmptyState>Agent run and execution events will appear here.</EmptyState>
                ) : (
                  <ol className="space-y-1">
                    {activities.map((activity) => (
                      <li key={activity.id} className="relative flex gap-3 py-2.5">
                        <span className="relative mt-1 flex h-4 w-4 shrink-0 items-center justify-center">
                          <span className="h-2 w-2 rounded-full bg-accent" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                            <p className="truncate text-xs font-medium capitalize text-foreground">{activity.agent} · {activity.title}</p>
                            <time className="text-[10px] text-muted-foreground">{formatDate(activity.timestamp)}</time>
                          </div>
                          <p className="mt-1 truncate text-xs text-muted-foreground">{activity.detail}</p>
                        </div>
                        <StatusBadge status={activity.status} />
                      </li>
                    ))}
                  </ol>
                )}
              </Panel>
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              <Panel title="Execution History" icon={Database} action={<Link href="/agents" className="text-xs text-accent hover:underline">Open agent history</Link>}>
                {dashboard.recentRuns.length === 0 ? (
                  <EmptyState>No execution history yet. Start an agent run to populate this view.</EmptyState>
                ) : (
                  <div className="space-y-2">
                    {dashboard.recentRuns.slice(0, 8).map((run) => (
                      <div key={run.id} className="flex items-center gap-3 rounded-xl border border-border/70 bg-background/40 p-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-medium text-foreground">{agentNames.get(run.agent_id ?? "") ?? "Agent"}</p>
                            <StatusBadge status={run.status} />
                          </div>
                          <p className="mt-1 truncate text-xs text-muted-foreground">{run.error_message ?? run.error ?? run.output ?? run.prompt}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-[10px] text-muted-foreground">{formatDate(run.completed_at ?? run.updated_at ?? run.created_at)}</p>
                          <p className="mt-1 text-[10px] text-muted-foreground">{formatElapsed(run.started_at, run.completed_at)}</p>
                        </div>
                      </div>
                    ))}
                    <p className="pt-1 text-center text-[10px] text-muted-foreground">
                      Dashboard analytics uses {dashboard.recentRuns.length} most recent run{dashboard.recentRuns.length === 1 ? "" : "s"}.
                    </p>
                  </div>
                )}
              </Panel>

              <Panel title="Agent Performance" icon={Zap} action={<span className="text-[10px] uppercase tracking-wide text-muted-foreground">Latest 50 runs</span>}>
                {performance.length === 0 ? (
                  <EmptyState>Performance metrics will appear after agents complete runs.</EmptyState>
                ) : (
                  <div className="space-y-4">
                    {performance.map((item) => (
                      <div key={item.agentId}>
                        <div className="mb-2 flex items-center justify-between gap-3">
                          <p className="truncate text-sm font-medium text-foreground">{item.name}</p>
                          <p className="shrink-0 text-xs text-muted-foreground">
                            {item.completed} done · {item.failed} failed
                            {item.successRate !== null ? ` · ${item.successRate}% success` : ""}
                          </p>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                          <div className="h-full rounded-full bg-accent" style={{ width: `${item.successRate ?? 0}%` }} />
                        </div>
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          {item.averageDuration !== null ? `Average completed run · ${formatDuration(item.averageDuration)}` : `${item.runs} recent run${item.runs === 1 ? "" : "s"}`}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              <Panel title="Token Usage" icon={Zap} action={<span className="text-[10px] uppercase tracking-wide text-muted-foreground">Latest 50 runs</span>}>
                {dashboard.recentRuns.length === 0 ? (
                  <EmptyState>Token usage will appear after an agent run.</EmptyState>
                ) : (
                  <div>
                    <p className="text-3xl font-semibold tracking-tight text-foreground">{formatNumber(tokenUsage.total)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Reported tokens across {dashboard.recentRuns.length} most recent run{dashboard.recentRuns.length === 1 ? "" : "s"}.
                    </p>
                    <div className="mt-5 grid grid-cols-2 gap-3">
                      <div className="rounded-xl border border-border bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Input tokens</p>
                        <p className="mt-2 text-lg font-semibold text-sky-300">{formatNumber(tokenUsage.input)}</p>
                      </div>
                      <div className="rounded-xl border border-border bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Output tokens</p>
                        <p className="mt-2 text-lg font-semibold text-accent">{formatNumber(tokenUsage.output)}</p>
                      </div>
                    </div>
                  </div>
                )}
              </Panel>

              <Panel title="Tool Usage" icon={Terminal} action={<span className="text-[10px] uppercase tracking-wide text-muted-foreground">Latest 150 execution steps</span>}>
                {toolUsage.length === 0 ? (
                  <EmptyState>Tool activity will appear when an agent calls a configured tool.</EmptyState>
                ) : (
                  <div className="space-y-3">
                    {toolUsage.map((tool) => {
                      const max = toolUsage[0]?.total ?? 1
                      return (
                        <div key={tool.name}>
                          <div className="mb-1.5 flex items-center justify-between gap-3 text-xs">
                            <span className="font-medium text-foreground">{tool.name}</span>
                            <span className="text-muted-foreground">{tool.total} calls{tool.failed ? ` · ${tool.failed} failed` : ""}</span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                            <div className="h-full rounded-full bg-sky-400" style={{ width: `${Math.round((tool.total / max) * 100)}%` }} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </Panel>
            </div>

            <div className="mt-5">
              <Panel title="Approval Requests" icon={ShieldCheck} action={<span className="text-xs text-muted-foreground">{dashboard.stats.pendingApprovals} pending</span>}>
                {dashboard.approvals.length === 0 ? (
                  <EmptyState>There are no pending approval requests.</EmptyState>
                ) : (
                  <div className="space-y-3">
                    {dashboard.approvals.map((approval) => {
                      const approvalInput = getAgentApprovalInput(approval.context)
                      return (
                        <div key={approval.id} className="flex flex-col gap-4 rounded-xl border border-border/70 bg-background/40 p-4 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-medium text-foreground">{approval.requested_action}</p>
                              <StatusBadge status={approval.status} />
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {agentNames.get(approval.agent_id ?? "") ?? "Agent"} · requested {formatDate(approval.requested_at)}
                            </p>
                            {approvalInput ? (
                              <pre className="mt-3 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border/60 bg-secondary/40 p-3 text-xs text-muted-foreground">
                                {approvalInput}
                              </pre>
                            ) : (
                              <p className="mt-3 text-xs text-amber-300">
                                Request details are unavailable or too large. Approval is disabled; reject this request.
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={busyApprovalId !== null}
                              onClick={() => void respondToApproval(approval, "rejected")}
                              variant="outline"
                              className="border-border bg-transparent text-foreground"
                            >
                              {busyApprovalId === approval.id ? <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <X className="mr-1.5 h-3.5 w-3.5" />}
                              Reject
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={busyApprovalId !== null || !approvalInput}
                              onClick={() => void respondToApproval(approval, "approved")}
                              className="bg-accent text-accent-foreground hover:bg-accent/90"
                            >
                              {busyApprovalId === approval.id ? <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Check className="mr-1.5 h-3.5 w-3.5" />}
                              Approve
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                    {dashboard.stats.pendingApprovals > dashboard.approvals.length && (
                      <p className="text-center text-xs text-muted-foreground">
                        Showing {dashboard.approvals.length} of {dashboard.stats.pendingApprovals} pending requests.
                      </p>
                    )}
                  </div>
                )}
              </Panel>
            </div>
          </>
        ) : (
          !loading && (
            <div className="rounded-2xl border border-border bg-card/70 px-6 py-12 text-center">
              <AlertCircle className="mx-auto h-8 w-8 text-muted-foreground" />
              <p className="mt-3 text-sm text-foreground">Workspace data is not available.</p>
              <Button variant="outline" onClick={() => void loadDashboard(true)} className="mt-4 border-border bg-transparent text-foreground">Try again</Button>
            </div>
          )
        )}

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-5 text-xs text-muted-foreground">
          <span className="flex items-center gap-2"><Clock3 className="h-3.5 w-3.5" /> Automatically refreshes every 15 seconds while this page is open.</span>
          <Link href="/agents" className="inline-flex items-center gap-1 text-accent hover:underline">Open agent control plane <ArrowUpRight className="h-3.5 w-3.5" /></Link>
        </div>
      </main>
    </div>
  )
}
