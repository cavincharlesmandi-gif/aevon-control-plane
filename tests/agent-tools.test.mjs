import assert from "node:assert/strict"
import test from "node:test"
import {
  AGENT_MEMORY_WRITE_TOOL,
  AGENT_TOOL_REGISTRY,
  executeRegisteredAgentTool,
  getAgentToolAvailability,
  getAgentToolCatalog,
  requiresApproval,
} from "../lib/agent-tool-registry.ts"

function context(overrides = {}) {
  return {
    signal: new AbortController().signal,
    ...overrides,
  }
}

function createQueryClient(rows) {
  const calls = []
  const query = {
    select(columns) {
      calls.push(["select", columns])
      return this
    },
    eq(column, value) {
      calls.push(["eq", column, value])
      return this
    },
    order(column, options) {
      calls.push(["order", column, options])
      return this
    },
    limit(count) {
      calls.push(["limit", count])
      return this
    },
    then(resolve, reject) {
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject)
    },
  }

  return {
    calls,
    from(table) {
      calls.push(["from", table])
      return query
    },
  }
}

test("registry exposes configured tools and reports missing external integrations as unavailable", (t) => {
  const originalTavilyKey = process.env.TAVILY_API_KEY
  const originalApiUrl = process.env.AEVON_APPROVED_API_URL
  delete process.env.TAVILY_API_KEY
  delete process.env.AEVON_APPROVED_API_URL
  t.after(() => {
    if (originalTavilyKey === undefined) delete process.env.TAVILY_API_KEY
    else process.env.TAVILY_API_KEY = originalTavilyKey
    if (originalApiUrl === undefined) delete process.env.AEVON_APPROVED_API_URL
    else process.env.AEVON_APPROVED_API_URL = originalApiUrl
  })

  assert.deepEqual(Object.keys(AGENT_TOOL_REGISTRY), [
    "calculator",
    "datetime",
    "data_analysis",
    "web_search",
    "http_api",
    "sql_database",
  ])
  assert.equal(getAgentToolAvailability("web_search").available, false)
  assert.match(getAgentToolAvailability("web_search").unavailableReason, /TAVILY_API_KEY/)
  assert.equal(getAgentToolAvailability("http_api").available, false)
  assert.match(getAgentToolAvailability("http_api").unavailableReason, /HTTPS base URL/)
  assert.equal(getAgentToolCatalog().length, 6)
})

test("calculator and date tools return finite JSON-compatible results", async () => {
  const calculator = await executeRegisteredAgentTool(
    "calculator",
    { operation: "multiply", left: 3, right: 7 },
    context(),
  )
  assert.deepEqual(JSON.parse(JSON.stringify(calculator)), {
    operation: "multiply",
    left: 3,
    right: 7,
    result: 21,
  })
  await assert.rejects(
    executeRegisteredAgentTool(
      "calculator",
      { operation: "divide", left: 1, right: 0 },
      context(),
    ),
    /Cannot divide by zero/,
  )

  const date = await executeRegisteredAgentTool(
    "datetime",
    { operation: "add", value: "2026-01-01T00:00:00.000Z", amount: 2, unit: "days" },
    context(),
  )
  assert.deepEqual(JSON.parse(JSON.stringify(date)), {
    iso: "2026-01-03T00:00:00.000Z",
    epochMs: Date.parse("2026-01-03T00:00:00.000Z"),
  })
})

test("structured analysis ignores non-finite fields and remains JSON serializable", async () => {
  const result = await executeRegisteredAgentTool(
    "data_analysis",
    { records: [{ score: 2 }, { score: 4, label: "ok" }] },
    context(),
  )
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    rowCount: 2,
    fields: ["score", "label"],
    numericSummary: {
      score: { count: 2, sum: 6, min: 2, max: 4, average: 3 },
    },
  })
  await assert.rejects(
    executeRegisteredAgentTool("data_analysis", { records: new Array(251).fill({}) }, context()),
    /up to 250/,
  )
})

test("configured web search and approved HTTP tools use bounded, fixed integrations", async (t) => {
  const originalEnvironment = {
    tavilyKey: process.env.TAVILY_API_KEY,
    tavilyDepth: process.env.TAVILY_SEARCH_DEPTH,
    tavilyCount: process.env.TAVILY_MAX_RESULTS,
    approvedUrl: process.env.AEVON_APPROVED_API_URL,
    approvedToken: process.env.AEVON_APPROVED_API_TOKEN,
  }
  const originalFetch = globalThis.fetch
  process.env.TAVILY_API_KEY = "unit-test-key"
  process.env.TAVILY_SEARCH_DEPTH = "advanced"
  process.env.TAVILY_MAX_RESULTS = "2"
  process.env.AEVON_APPROVED_API_URL = "https://api.example.test/v1/"
  process.env.AEVON_APPROVED_API_TOKEN = "unit-test-token"
  t.after(() => {
    for (const [key, value] of [
      ["TAVILY_API_KEY", originalEnvironment.tavilyKey],
      ["TAVILY_SEARCH_DEPTH", originalEnvironment.tavilyDepth],
      ["TAVILY_MAX_RESULTS", originalEnvironment.tavilyCount],
      ["AEVON_APPROVED_API_URL", originalEnvironment.approvedUrl],
      ["AEVON_APPROVED_API_TOKEN", originalEnvironment.approvedToken],
    ]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    globalThis.fetch = originalFetch
  })

  const fetchCalls = []
  globalThis.fetch = async (url, options) => {
    fetchCalls.push({ url: String(url), options })
    if (String(url) === "https://api.tavily.com/search") {
      return Response.json({
        results: [
          { title: "Result", url: "https://example.test", content: "Summary" },
          { title: "Second", url: "https://example.test/2", content: "Another" },
        ],
      })
    }
    return Response.json({ accepted: true })
  }

  assert.equal(getAgentToolAvailability("web_search").available, true)
  assert.equal(getAgentToolAvailability("http_api").available, true)
  const webResults = await executeRegisteredAgentTool(
    "web_search",
    { query: "test query" },
    context(),
  )
  assert.equal(webResults.length, 2)
  const httpResult = await executeRegisteredAgentTool(
    "http_api",
    { path: "reports/current", method: "POST", body: { format: "summary" } },
    context(),
  )
  assert.deepEqual(httpResult, { status: 200, data: { accepted: true } })
  assert.equal(fetchCalls[0].options.body.includes('"search_depth":"advanced"'), true)
  assert.equal(fetchCalls[1].url, "https://api.example.test/v1/reports/current")
  assert.equal(fetchCalls[1].options.redirect, "error")
  assert.equal(fetchCalls[1].options.headers.Authorization, "Bearer unit-test-token")
  await assert.rejects(
    executeRegisteredAgentTool(
      "http_api",
      { path: "../outside", method: "GET" },
      context(),
    ),
    /invalid path segment/,
  )
})

test("workspace context queries remain scoped to both the owner and selected agent", async (t) => {
  const cases = [
    {
      action: "recent_runs",
      table: "agent_runs",
      rows: [
        {
          id: "run-1",
          status: "completed",
          prompt: "Question",
          output: "Answer",
          messages: [{ role: "user", content: "Question" }],
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ],
    },
    {
      action: "recent_memory",
      table: "agent_memory",
      rows: [{ memory_key: "preference", memory_type: "note", content: { text: "Brief" } }],
    },
  ]

  for (const item of cases) {
    await t.test(item.action, async () => {
      const supabase = createQueryClient(item.rows)
      const result = await executeRegisteredAgentTool(
        "sql_database",
        { action: item.action, count: 2 },
        context({ supabase, userId: "owner-id", agentId: "agent-id" }),
      )
      assert.deepEqual(result, item.rows.map((row) => item.action === "recent_runs"
        ? {
            id: row.id,
            status: row.status,
            prompt: row.prompt,
            output: row.output,
            conversation: [{ role: "user", content: "Question" }],
            created_at: row.created_at,
          }
        : row))
      assert.ok(supabase.calls.some((call) => call[0] === "from" && call[1] === item.table))
      assert.ok(supabase.calls.some((call) => call[0] === "eq" && call[1] === "user_id" && call[2] === "owner-id"))
      assert.ok(supabase.calls.some((call) => call[0] === "eq" && call[1] === "agent_id" && call[2] === "agent-id"))
    })
  }
})

test("governance requires approval for supervised, configured external, and persistent-write actions", async () => {
  assert.equal(
    requiresApproval("calculator", { autonomyLevel: "supervised", requireApproval: false }),
    true,
  )
  assert.equal(
    requiresApproval("calculator", { autonomyLevel: "balanced", requireApproval: true }),
    false,
  )
  assert.equal(
    requiresApproval("web_search", { autonomyLevel: "balanced", requireApproval: true }),
    true,
  )
  assert.equal(
    requiresApproval("http_api", { autonomyLevel: "autonomous", requireApproval: false }),
    true,
  )
  assert.equal(AGENT_MEMORY_WRITE_TOOL.approval, "always")
})

test("approved memory writes use the owner-scoped atomic database RPC", async () => {
  const rpcCalls = []
  const supabase = {
    async rpc(name, args) {
      rpcCalls.push({ name, args })
      return { data: "memory-id", error: null }
    },
  }
  const result = await AGENT_MEMORY_WRITE_TOOL.execute(
    { key: "preference", text: "Keep summaries brief." },
    context({
      supabase,
      userId: "owner-id",
      agentId: "agent-id",
      runId: "run-id",
    }),
  )
  assert.deepEqual(result, { saved: true, memory_key: "preference" })
  assert.deepEqual(rpcCalls, [{
    name: "aevon_db_save_agent_memory",
    args: {
      p_agent_id: "agent-id",
      p_run_id: "run-id",
      p_memory_key: "preference",
      p_content: { text: "Keep summaries brief." },
    },
  }])
})
