import { ArrowRight, Sparkles, Zap, Clock, Activity } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AgentCore } from "@/components/agent-core"

const highlights = [
  { icon: Zap, label: "12-week autonomous program" },
  { icon: Clock, label: "Real-time decisioning" },
  { icon: Activity, label: "99.98% uptime SLA" },
]

export function HeroSection() {
  return (
    <section id="platform" className="relative overflow-hidden">
      {/* Angular polygon backdrop */}
      <div
        className="absolute inset-0 bg-card"
        style={{ clipPath: "polygon(0 0, 100% 0, 100% 78%, 0 100%)" }}
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 opacity-60"
        style={{
          background:
            "radial-gradient(60% 50% at 80% 10%, rgba(0,112,243,0.22), transparent), radial-gradient(50% 50% at 10% 30%, rgba(0,212,178,0.16), transparent)",
        }}
        aria-hidden="true"
      />

      <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-2 lg:gap-8 lg:px-8 lg:py-24">
        <div>
          <span className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs font-medium text-accent">
            <Sparkles className="h-3.5 w-3.5" />
            Agentic AI Platform
          </span>

          <h1 className="mt-6 text-balance text-4xl font-semibold leading-tight tracking-tight text-foreground sm:text-5xl lg:text-6xl">
            Master Agentic AI for{" "}
            <span className="text-accent">Autonomous Decision-Making</span>
          </h1>

          <p className="mt-5 max-w-xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg">
            Deploy autonomous agents that perceive, reason, and act across your
            entire stack — from analytics and security to robotics, commerce,
            and customer messaging.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button
              size="lg"
              className="bg-accent text-accent-foreground hover:bg-accent/90"
            >
              Start building
              <ArrowRight className="ml-1 h-4 w-4" />
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="border-border bg-transparent text-foreground hover:bg-secondary"
            >
              View live demo
            </Button>
          </div>

          {/* Bright highlight bar */}
          <div className="mt-10 overflow-hidden rounded-xl border border-primary/30 bg-primary/10">
            <ul className="flex flex-col divide-y divide-primary/15 sm:flex-row sm:divide-x sm:divide-y-0">
              {highlights.map((h) => (
                <li
                  key={h.label}
                  className="flex items-center gap-2.5 px-4 py-3 text-sm font-medium text-foreground"
                >
                  <h.icon className="h-4 w-4 shrink-0 text-accent" />
                  {h.label}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="relative flex items-center justify-center py-4 lg:py-0">
          <AgentCore />
        </div>
      </div>
    </section>
  )
}
