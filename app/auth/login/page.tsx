"use client"

import { Suspense, useEffect, useState } from "react"
import type { FormEvent } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { ArrowRight, Check, Hexagon, Loader2, LockKeyhole, Mail, Sparkles } from "lucide-react"
import type { AuthChangeEvent } from "@supabase/supabase-js"
import { Button } from "@/components/ui/button"
import {
  createClient,
  getAuthErrorMessage,
  getSafeNextPath,
} from "@/lib/supabase/client"

type FormStatus = "idle" | "loading" | "error"

function LoginForm() {
  const searchParams = useSearchParams()
  const nextPath = getSafeNextPath(searchParams.get("next"))
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [status, setStatus] = useState<FormStatus>("idle")
  const [message, setMessage] = useState("")

  useEffect(() => {
    const { data: listener } = createClient().auth.onAuthStateChange(
      (event: AuthChangeEvent) => {
        if (event === "SIGNED_IN") window.location.replace(nextPath)
      },
    )
    return () => listener.subscription.unsubscribe()
  }, [nextPath])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStatus("loading")
    setMessage("")

    try {
      const supabase = createClient()
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      })
      if (error) throw error

      window.location.replace(nextPath)
    } catch (error) {
      setStatus("error")
      setMessage(
        getAuthErrorMessage(error instanceof Error ? error.message : ""),
      )
    }
  }

  const verified = searchParams.get("verified") === "1"
  const callbackError = searchParams.get("error")
  const callbackMessage =
    callbackError === "password_reset_expired"
      ? "That password reset link is invalid or has expired. Request a new one."
      : callbackError === "verification_failed"
        ? "That verification link is invalid or has expired. Request a new one."
        : ""

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-12">
      <div className="pointer-events-none absolute -left-32 top-10 h-80 w-80 rounded-full bg-primary/15 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 bottom-0 h-96 w-96 rounded-full bg-accent/10 blur-3xl" />
      <div className="relative grid w-full max-w-5xl overflow-hidden rounded-2xl border border-border bg-card shadow-2xl lg:grid-cols-[1fr_0.85fr]">
        <section className="hidden border-r border-border bg-secondary/40 p-10 lg:flex lg:flex-col lg:justify-between">
          <Link href="/" className="flex items-center gap-2 text-foreground">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
              <Hexagon className="h-5 w-5 text-primary-foreground" />
            </span>
            <span className="text-lg font-semibold">Aevon</span>
          </Link>
          <div>
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.22em] text-accent">
              <Sparkles className="h-4 w-4" /> Autonomous control plane
            </p>
            <h1 className="mt-5 text-4xl font-semibold leading-tight text-foreground">
              Make every decision observable, governed, and autonomous.
            </h1>
            <div className="mt-8 space-y-4">
              {[
                "Deploy production-ready agents",
                "Set approval policies in minutes",
                "Monitor every action in real time",
              ].map((item) => (
                <div key={item} className="flex items-center gap-3 text-sm text-muted-foreground">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent/15 text-accent">
                    <Check className="h-3 w-3" />
                  </span>
                  {item}
                </div>
              ))}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Secure access powered by Supabase Auth</p>
        </section>

        <section className="p-6 sm:p-10">
          <Link href="/" className="flex items-center gap-2 text-foreground lg:hidden">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary">
              <Hexagon className="h-4 w-4 text-primary-foreground" />
            </span>
            <span className="font-semibold">Aevon</span>
          </Link>
          <div className="mt-10 lg:mt-16">
            <p className="text-sm font-medium text-accent">
              Welcome back
            </p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
              Sign in to your workspace
            </h2>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              Access your agents, policies, and live telemetry.
            </p>
          </div>

          {verified && (
            <p role="status" className="mt-5 rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-sm text-accent">
              Email verified. You can now sign in.
            </p>
          )}
          {callbackMessage && (
            <p role="alert" className="mt-5 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {callbackMessage}
            </p>
          )}

          <form onSubmit={handleSubmit} className="mt-8 space-y-4">
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-foreground">Email address</span>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <input
                  required
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@company.com"
                  className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-3 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-accent"
                />
              </div>
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-foreground">Password</span>
              <div className="relative">
                <LockKeyhole className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <input
                  required
                  minLength={6}
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your password"
                  className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-3 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-accent"
                />
              </div>
            </label>
            {status === "error" && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {message}
              </p>
            )}
            <Button
              disabled={status === "loading"}
              type="submit"
              className="h-11 w-full bg-accent text-accent-foreground hover:bg-accent/90"
            >
              {status === "loading" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                "Sign in"
              )}
              <ArrowRight className="ml-auto h-4 w-4" />
            </Button>
          </form>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-sm">
            <Link href="/auth/signup" className="font-medium text-accent hover:underline">
              Create account
            </Link>
            <a href="/auth/forgot-password" className="text-muted-foreground hover:text-foreground">
              Forgot password?
            </a>
          </div>

          <p className="mt-6 text-center text-xs leading-5 text-muted-foreground">
            By continuing, you agree to Aevon&apos;s secure access policies.
          </p>
        </section>
      </div>
    </main>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">Loading secure sign-in...</main>}>
      <LoginForm />
    </Suspense>
  )
}
