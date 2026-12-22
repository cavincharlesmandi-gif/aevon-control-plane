"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Hexagon, Menu, X, SlidersHorizontal, Bot, Activity, BookOpen } from "lucide-react"
import type { LucideIcon } from "lucide-react"
import type { AuthChangeEvent, Session } from "@supabase/supabase-js"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { createClient, getAuthErrorMessage } from "@/lib/supabase/client"

const navLinks = [
  { label: "Platform", href: "/platform" },
  { label: "Workspace", href: "/workspace" },
  { label: "Agents", href: "/agents" },
  { label: "Docs", href: "/docs" },
]

const quickConfig: { label: string; desc: string; href: string; icon: LucideIcon }[] = [
  { label: "Agent Settings", desc: "Autonomy & approval rules", href: "/workspace", icon: SlidersHorizontal },
  { label: "Deploy Agent", desc: "Spin up a new agent", href: "/workspace", icon: Bot },
  { label: "Live Telemetry", desc: "Throughput & latency", href: "/workspace", icon: Activity },
  { label: "Documentation", desc: "Guides & API reference", href: "/docs", icon: BookOpen },
]

export function SiteHeader() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [signedIn, setSignedIn] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [authMessage, setAuthMessage] = useState("")

  useEffect(() => {
    const { data: { subscription } } = createClient().auth.onAuthStateChange(
      (_event: AuthChangeEvent, session: Session | null) =>
        setSignedIn(Boolean(session?.user)),
    )
    return () => subscription.unsubscribe()
  }, [])

  async function handleSignOut() {
    setSigningOut(true)
    setAuthMessage("")

    try {
      const { error } = await createClient().auth.signOut()
      if (error) throw error
      router.replace("/auth/login")
    } catch (error) {
      setAuthMessage(
        getAuthErrorMessage(error instanceof Error ? error.message : ""),
      )
      setSigningOut(false)
    }
  }

  return (
    <>
    <header className="sticky top-0 z-50 border-b border-border/70 bg-background/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-2">
          <span className="relative flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
            <Hexagon className="h-5 w-5 text-primary-foreground" strokeWidth={2.5} />
          </span>
          <span className="text-lg font-semibold tracking-tight text-foreground">Aevon</span>
        </Link>

        <nav className="hidden items-center gap-8 md:flex">
          {navLinks.map((link) => (
            <a
              key={link.label}
              href={link.href}
              className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-3 md:flex">
          {signedIn ? (
            <>
              <a href="/profile" className="inline-flex h-10 items-center justify-center rounded-md px-4 text-sm font-medium text-foreground transition-colors hover:bg-secondary">
                Profile
              </a>
              <Button disabled={signingOut} onClick={handleSignOut} variant="outline" className="border-border bg-transparent text-foreground">
                {signingOut ? "Signing out..." : "Sign out"}
              </Button>
              <a href="/workspace" className="inline-flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent/90">
                Launch console
              </a>
            </>
          ) : (
            <>
              <a href="/auth/login" className="inline-flex h-10 items-center justify-center rounded-md px-4 text-sm font-medium text-foreground transition-colors hover:bg-secondary">
                Sign in
              </a>
              <a href="/auth/login?next=%2Fworkspace" className="inline-flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent/90">
                Launch console
              </a>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex h-10 w-10 items-center justify-center rounded-lg border border-border text-foreground md:hidden"
          aria-label="Toggle navigation menu"
          aria-expanded={open}
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>
    </header>

      {/* Mobile overlay drawer */}
      <div
        className={cn(
          "fixed inset-0 z-50 md:hidden",
          open ? "pointer-events-auto" : "pointer-events-none",
        )}
        aria-hidden={!open}
      >
        {/* Backdrop */}
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setOpen(false)}
          className={cn(
            "absolute inset-0 bg-background/80 backdrop-blur-sm transition-opacity duration-300",
            open ? "opacity-100" : "opacity-0",
          )}
        />
        {/* Drawer panel */}
        <div
          className={cn(
            "absolute right-0 top-0 flex h-full w-[85%] max-w-sm flex-col border-l border-border bg-card shadow-2xl transition-transform duration-300",
            open ? "translate-x-0" : "translate-x-full",
          )}
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-4">
            <span className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary">
                <Hexagon className="h-4 w-4 text-primary-foreground" strokeWidth={2.5} />
              </span>
              <span className="font-semibold text-foreground">Aevon</span>
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close navigation menu"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-border text-foreground"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-5">
            <nav className="flex flex-col gap-1">
              {navLinks.map((link) => (
                <a
                  key={link.label}
                  href={link.href}
                  onClick={() => setOpen(false)}
                  className="rounded-lg px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  {link.label}
                </a>
              ))}
            </nav>

            <p className="mt-6 px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Quick configuration
            </p>
            <div className="mt-2 flex flex-col gap-2">
              {quickConfig.map((item) => (
                <a
                  key={item.label}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-3 rounded-xl border border-border bg-secondary/40 p-3 transition-colors hover:border-accent/50 hover:bg-secondary"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-card text-accent">
                    <item.icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-foreground">{item.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">{item.desc}</span>
                  </span>
                </a>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-border px-4 py-4">
            {signedIn ? (
              <>
                <a href="/profile" onClick={() => setOpen(false)} className="inline-flex h-10 w-full items-center justify-center rounded-md border border-border bg-transparent px-4 text-sm font-medium text-foreground transition-colors hover:bg-secondary">
                  Profile
                </a>
                <Button disabled={signingOut} onClick={handleSignOut} variant="outline" className="w-full border-border bg-transparent text-foreground">
                  {signingOut ? "Signing out..." : "Sign out"}
                </Button>
                <a href="/workspace" onClick={() => setOpen(false)} className="inline-flex h-10 w-full items-center justify-center rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent/90">
                  Launch console
                </a>
              </>
            ) : (
              <>
                <a href="/auth/login" onClick={() => setOpen(false)} className="inline-flex h-10 w-full items-center justify-center rounded-md border border-border bg-transparent px-4 text-sm font-medium text-foreground transition-colors hover:bg-secondary">
                  Sign in
                </a>
                <a href="/auth/login?next=%2Fworkspace" onClick={() => setOpen(false)} className="inline-flex h-10 w-full items-center justify-center rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent/90">
                  Launch console
                </a>
              </>
            )}
          </div>
        </div>
      </div>
      {authMessage && (
        <p role="alert" className="fixed right-4 top-20 z-[60] rounded-lg border border-destructive/30 bg-card px-4 py-3 text-sm text-destructive shadow-lg">
          {authMessage}
        </p>
      )}
    </>
  )
}
