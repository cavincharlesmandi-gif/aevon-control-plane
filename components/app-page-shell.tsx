import type { LucideIcon } from "lucide-react"
import { ArrowUpRight, CheckCircle2, CircleDot, Hexagon } from "lucide-react"
import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"

type PageStat = { label: string; value: string; detail: string }
type PageItem = { icon: LucideIcon; title: string; description: string; status?: string }

type AppPageShellProps = {
  eyebrow: string
  title: string
  description: string
  stats: PageStat[]
  items: PageItem[]
  cta: string
}

export function AppPageShell({ eyebrow, title, description, stats, items, cta }: AppPageShellProps) {
  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main>
        <section className="relative overflow-hidden border-b border-border/70 px-4 py-20 sm:px-6 lg:px-8 lg:py-28">
          <div className="pointer-events-none absolute -right-40 -top-40 h-96 w-96 rounded-full bg-primary/15 blur-3xl" />
          <div className="pointer-events-none absolute bottom-0 left-1/3 h-64 w-64 rounded-full bg-accent/10 blur-3xl" />
          <div className="relative mx-auto max-w-7xl">
            <div className="max-w-3xl">
              <p className="mb-5 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.22em] text-accent">
                <span className="h-px w-8 bg-accent" /> {eyebrow}
              </p>
              <h1 className="text-4xl font-semibold tracking-tight text-foreground sm:text-6xl">{title}</h1>
              <p className="mt-6 max-w-2xl text-base leading-8 text-muted-foreground sm:text-lg">{description}</p>
              <a href="#overview" className="mt-8 inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent/90">
                {cta} <ArrowUpRight className="h-4 w-4" />
              </a>
            </div>
          </div>
        </section>

        <section id="overview" className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
          <div className="grid gap-4 sm:grid-cols-3">
            {stats.map((stat) => (
              <div key={stat.label} className="rounded-xl border border-border bg-card/70 p-5">
                <p className="text-xs uppercase tracking-wider text-muted-foreground">{stat.label}</p>
                <p className="mt-3 text-3xl font-semibold text-foreground">{stat.value}</p>
                <p className="mt-1 text-sm text-accent">{stat.detail}</p>
              </div>
            ))}
          </div>

          <div className="mt-12 grid gap-8 lg:grid-cols-[0.8fr_1.2fr]">
            <div className="rounded-2xl border border-border bg-card p-6 sm:p-8">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary"><Hexagon className="h-5 w-5 text-primary-foreground" /></span>
                <div><p className="font-semibold text-foreground">Aevon control plane</p><p className="text-xs text-muted-foreground">Autonomous systems, one surface</p></div>
              </div>
              <div className="mt-8 space-y-5">
                {["Observe every decision", "Set policy boundaries", "Measure outcomes"].map((label) => (
                  <div key={label} className="flex items-center gap-3 text-sm text-muted-foreground"><CheckCircle2 className="h-4 w-4 text-accent" />{label}</div>
                ))}
              </div>
            </div>
            <div className="space-y-3">
              {items.map((item) => {
                const Icon = item.icon
                return <div key={item.title} className="flex items-start gap-4 rounded-xl border border-border bg-card/60 p-5 transition-colors hover:border-accent/50">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-accent"><Icon className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="font-medium text-foreground">{item.title}</h2>{item.status && <span className="flex items-center gap-1 text-xs text-accent"><CircleDot className="h-3 w-3" />{item.status}</span>}</div><p className="mt-1 text-sm leading-6 text-muted-foreground">{item.description}</p></div>
                </div>
              })}
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  )
}
        
