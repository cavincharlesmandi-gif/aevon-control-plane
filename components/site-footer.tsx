import { Hexagon } from "lucide-react"

export function SiteFooter() {
  return (
    <footer className="border-t border-border bg-card">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 py-8 sm:flex-row sm:px-6 lg:px-8">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary">
            <Hexagon className="h-4 w-4 text-primary-foreground" strokeWidth={2.5} />
          </span>
          <span className="text-sm font-semibold text-foreground">Aevon</span>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          {"\u00A9"} {new Date().getFullYear()} Aevon Labs. Agentic AI for autonomous decision-making.
        </p>
        <div className="flex items-center gap-5 text-xs text-muted-foreground">
          <a href="#platform" className="hover:text-foreground">Platform</a>
          <a href="#workspace" className="hover:text-foreground">Workspace</a>
          <a href="#" className="hover:text-foreground">Privacy</a>
        </div>
      </div>
    </footer>
  )
}
