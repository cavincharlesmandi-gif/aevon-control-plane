# Agent execution configuration

The execution API uses the AI SDK 6 Google Generative AI provider and a server-side tool registry.
It does not expose a shell, arbitrary SQL, or messaging connector. Tool availability is determined
on the server; unconfigured integrations are shown as unavailable rather than connected.

## Required environment

Configure these values in the local environment or deployment secret store;
never put them in browser-visible `NEXT_PUBLIC_*` variables:

- `GOOGLE_GENERATIVE_AI_API_KEY` or `GEMINI_API_KEY` — Google Gemini API
  access. `GOOGLE_GENERATIVE_AI_API_KEY` takes precedence when both are set.
- `AEVON_AGENT_EXECUTION_SECRET` — a stable random secret of at least 32
  characters, shared by all application instances. It signs persisted
  execution state and AI SDK tool approvals.
- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`) — the Supabase project URL and public client key.

Optional:

- `TAVILY_API_KEY` — enables the allowlisted public-web search tool for agents
  that have Web Search enabled. No arbitrary URL fetching is supported.
- `TAVILY_SEARCH_DEPTH` — `basic` (default) or `advanced`.
- `TAVILY_MAX_RESULTS` — integer from 1 to 5; defaults to 5.
- `AEVON_APPROVED_API_URL` — an HTTPS base URL for the Approved HTTP API tool.
  The tool accepts only relative GET/POST paths under that configured base.
- `AEVON_APPROVED_API_TOKEN` — optional bearer token sent only to that configured API.
- `NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL` — optional local development redirect override.

Keep all of these values in server environment/deployment secrets. The provider receives the task,
configured instructions, and conversation context required to continue a run. Public-web queries
are sent to Tavily when that tool is enabled. Approved HTTP calls and persistent-memory writes
always require owner approval.

## Database setup

In Supabase, inspect migration history and the current schema first. Apply only
files that have not already been applied; do not rerun an already-applied
migration. In timestamp order, the required migrations are:

1. `supabase/migrations/20261212155000_aevon_agent_control_plane.sql`
2. `supabase/migrations/20261212155600_agent_management_save_rpc.sql`
3. `supabase/migrations/20261212162300_agent_execution_engine.sql`
4. `supabase/migrations/20261221100000_agent_run_error_message.sql`
5. `supabase/migrations/20261221112000_agent_run_delete_policy.sql`
6. `supabase/migrations/20261221120500_agent_tool_registry_governance.sql`
7. `supabase/migrations/20261221123000_agent_memory_approval_and_model_alignment.sql`

Migration 6 adds persisted conversation messages, enables the expanded tool catalog, and provides
owner-verified atomic memory and audit RPCs. Migration 7 makes persistent memory writes require a
matching, unused approved request, removes direct authenticated memory insert/update privileges,
and aligns saved agent models with the Google provider used at runtime.
These migrations do not disable RLS or replace existing tables. Review the existing schema inventory
and resolve any migration preflight error before proceeding. Applying a migration is not the same
as verifying it against a live Supabase project.

## Runtime boundaries

- At most twelve AI model steps and twelve tool invocations run per execution,
  with a 90-second active-execution timeout.
- Agent execution currently uses Gemini 3.5 Flash Lite through the Google provider.
- Calculator, Date and time, Structured data analysis, Web Search, Approved HTTP API, and
  Workspace data are registered tools. Web Search and Approved HTTP API are enabled only when
  configured and selected on the agent. Web results are treated as untrusted input.
- Workspace data tools read only the authenticated owner's run history and
  agent memory. They do not execute SQL. Conversation history is stored with each run and can be
  retrieved through the owner-scoped Workspace data tool.
- Memory writes and Approved HTTP API calls always pause for owner approval. Supervised execution
  pauses for approval before any registered tool; Web Search also pauses when the agent's approval
  setting is enabled.
- Terminal and messaging settings from older records are not executable.
- Runs, conversation messages, tool calls/results, model steps, approval requests and decisions,
  memory writes, final status, and supported token usage are persisted under the authenticated
  user's ownership. Approval and execution governance events are written to `audit_logs`.
- Cancelling a run aborts its model and fetch requests; approval continuation
  uses server-persisted, HMAC-verified messages rather than browser-supplied
  model history.
