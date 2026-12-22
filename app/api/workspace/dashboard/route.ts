import { NextResponse } from "next/server"
import { getAgentApiContext } from "@/lib/agents-server"

export const dynamic = "force-dynamic"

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
  requested_action: string
  context: unknown
  status: string
  requested_at: string
}

type DashboardApprovalView = DashboardApproval & { agent_id: string | null }

function trimRun(run: DashboardRun): DashboardRun {
  return {
    ...run,
    prompt: run.prompt.slice(0, 500),
    output: run.output?.slice(0, 1000) ?? null,
    error: run.error?.slice(0, 500) ?? null,
    error_message: run.error_message?.slice(0, 500) ?? null,
  }
}

function trimStep(step: DashboardStep): DashboardStep {
  const data = isRecord(step.data) ? step.data : null
  let output: string | null = null
  if (data && data.output !== undefined) {
    try {
      output = (typeof data.output === "string" ? data.output : JSON.stringify(data.output)).slice(0, 500)
    } catch {
      output = "Output unavailable."
    }
  }
  return {
    ...step,
    message: step.message?.slice(0, 500) ?? null,
    text_content: step.text_content?.slice(0, 1000) ?? null,
    data: data
      ? {
          ...(typeof data.toolName === "string" ? { toolName: data.toolName.slice(0, 100) } : {}),
          ...(output !== null ? { output } : {}),
        }
      : {},
  }
}

function trimApproval(approval: DashboardApproval): DashboardApproval {
  const context = isRecord(approval.context) ? approval.context : null
  const input = context && isRecord(context.input) ? context.input : null
  return { ...approval, context: input ? { input } : {} }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

async function countRows(
  supabase: NonNullable<Awaited<ReturnType<typeof getAgentApiContext>>>["supabase"],
  table: "agents" | "agent_runs" | "agent_approvals",
  userId: string,
  status?: string,
) {
  let query = supabase.from(table).select("id", { count: "exact", head: true }).eq("user_id", userId)
  if (status) query = query.eq("status", status)
  return query
}

export async function GET() {
  const context = await getAgentApiContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 })
  }

  const userId = context.user.id
  const [
    totalAgentsResult,
    activeAgentsResult,
    pausedAgentsResult,
    runningTasksResult,
    completedTasksResult,
    failedTasksResult,
    pendingApprovalsResult,
    agentsResult,
    activeRunsResult,
    recentRunsResult,
    recentStepsResult,
    approvalsResult,
  ] = await Promise.all([
    countRows(context.supabase, "agents", userId),
    countRows(context.supabase, "agents", userId, "active"),
    countRows(context.supabase, "agents", userId, "paused"),
    countRows(context.supabase, "agent_runs", userId, "running"),
    countRows(context.supabase, "agent_runs", userId, "completed"),
    countRows(context.supabase, "agent_runs", userId, "failed"),
    countRows(context.supabase, "agent_approvals", userId, "pending"),
    context.supabase
      .from("agents")
      .select("id,name,status,created_at,updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(100)
      .returns<DashboardAgent[]>(),
    context.supabase
      .from("agent_runs")
      .select("id,agent_id,status,model,prompt,output,error,error_message,usage,started_at,completed_at,created_at,updated_at")
      .eq("user_id", userId)
      .eq("status", "running")
      .order("started_at", { ascending: false })
      .limit(25)
      .returns<DashboardRun[]>(),
    context.supabase
      .from("agent_runs")
      .select("id,agent_id,status,model,prompt,output,error,error_message,usage,started_at,completed_at,created_at,updated_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50)
      .returns<DashboardRun[]>(),
    context.supabase
      .from("agent_run_steps")
      .select("id,agent_run_id,sequence_no,step_type,status,message,text_content,data,started_at,completed_at,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(150)
      .returns<DashboardStep[]>(),
    context.supabase
      .from("agent_approvals")
      .select("id,agent_run_id,requested_action,context,status,requested_at")
      .eq("user_id", userId)
      .eq("status", "pending")
      .order("requested_at", { ascending: false })
      .limit(20)
      .returns<DashboardApproval[]>(),
  ])

  const queryErrors = [
    totalAgentsResult.error,
    activeAgentsResult.error,
    pausedAgentsResult.error,
    runningTasksResult.error,
    completedTasksResult.error,
    failedTasksResult.error,
    pendingApprovalsResult.error,
    agentsResult.error,
    activeRunsResult.error,
    recentRunsResult.error,
    recentStepsResult.error,
    approvalsResult.error,
  ].filter(Boolean)

  if (queryErrors.length > 0) {
    console.error("Could not load workspace dashboard data.", queryErrors)
    return NextResponse.json({ error: "Could not load workspace dashboard data." }, { status: 500 })
  }

  const approvals = approvalsResult.data ?? []
  const approvalRunIds = [...new Set(approvals.map((approval) => approval.agent_run_id))]
  let approvalAgentIds = new Map<string, string | null>()
  if (approvalRunIds.length > 0) {
    const { data: approvalRuns, error: approvalRunsError } = await context.supabase
      .from("agent_runs")
      .select("id,agent_id")
      .eq("user_id", userId)
      .in("id", approvalRunIds)
      .returns<Array<{ id: string; agent_id: string | null }>>()

    if (approvalRunsError) {
      console.error("Could not load agents for pending workspace approvals.", approvalRunsError)
      return NextResponse.json({ error: "Could not load workspace approval details." }, { status: 500 })
    }
    approvalAgentIds = new Map((approvalRuns ?? []).map((run) => [run.id, run.agent_id]))
  }

  return NextResponse.json(
    {
      stats: {
        totalAgents: totalAgentsResult.count ?? 0,
        activeAgents: activeAgentsResult.count ?? 0,
        pausedAgents: pausedAgentsResult.count ?? 0,
        runningTasks: runningTasksResult.count ?? 0,
        completedTasks: completedTasksResult.count ?? 0,
        failedTasks: failedTasksResult.count ?? 0,
        pendingApprovals: pendingApprovalsResult.count ?? 0,
      },
      agents: agentsResult.data ?? [],
      activeRuns: (activeRunsResult.data ?? []).map(trimRun),
      recentRuns: (recentRunsResult.data ?? []).map(trimRun),
      recentSteps: (recentStepsResult.data ?? []).map(trimStep),
      approvals: approvals.map((approval): DashboardApprovalView => ({
        ...trimApproval(approval),
        agent_id: approvalAgentIds.get(approval.agent_run_id) ?? null,
      })),
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  )
}
