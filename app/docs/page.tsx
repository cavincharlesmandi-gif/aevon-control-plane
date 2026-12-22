import { BookOpen, Code2, KeyRound, LifeBuoy } from "lucide-react"
import { AppPageShell } from "@/components/app-page-shell"

export default function DocsPage() {
  return <AppPageShell eyebrow="Developer docs" title="Build with an agentic foundation." description="Get from first connection to production-grade autonomy with practical guides for APIs, skills, policy, and observability." cta="Read the getting started guide" stats={[{ label: "API endpoints", value: "38", detail: "Versioned and typed" }, { label: "SDK languages", value: "5", detail: "With examples" }, { label: "Community", value: "12K", detail: "Builders and operators" }]} items={[{ icon: BookOpen, title: "Getting started", description: "Connect your first system and run an agent safely in minutes." }, { icon: Code2, title: "API & SDK reference", description: "Compose runs, tools, skills, and events with predictable interfaces." }, { icon: KeyRound, title: "Security & policy", description: "Learn how identity, permissions, approval gates, and audit logs work together." }, { icon: LifeBuoy, title: "Guides & support", description: "Patterns for production rollout, reliability, and scaling autonomous systems." }]} />
}
