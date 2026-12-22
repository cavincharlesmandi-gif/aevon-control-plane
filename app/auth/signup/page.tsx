"use client"

import { useState } from "react"
import type { FormEvent } from "react"
import Link from "next/link"
import { ArrowLeft, ArrowRight, Check, Hexagon, Loader2, LockKeyhole, Mail, Sparkles, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  authRedirectUrlFor,
  createClient,
  getAuthErrorMessage,
} from "@/lib/supabase/client"

type FormStatus = "idle" | "loading" | "error" | "success"

export default function SignupPage() {
  const [displayName, setDisplayName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [status, setStatus] = useState<FormStatus>("idle")
  const [message, setMessage] = useState("")

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage("")

    if (!displayName.trim()) {
      setStatus("error")
      setMessage("Enter your display name.")
      return
    }

    if (password !== confirmPassword) {
      setStatus("error")
      setMessage("Passwords do not match.")
      return
    }

    setStatus("loading")

    try {
      const { data, error } = await createClient().auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: authRedirectUrlFor("/auth/login?verified=1"),
          data: { full_name: displayName.trim() },
        },
      })
      if (error) throw error

      if (data.session) {
        window.location.replace("/")
        return
      }

      setStatus("success")
      setMessage("Check your email for a verification link to finish creating your account.")
    } catch (error) {
      setStatus("error")
      setMessage(
        getAuthErrorMessage(error instanceof Error ? error.message : ""),
      )
    }
  }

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
            <p className="text-sm font-medium text-accent">Get started</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
              Create your account
            </h2>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              We will email you a link to verify your address.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-8 space-y-4">
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-foreground">Display name</span>
              <div className="relative">
                <UserRound className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <input
                  required
                  maxLength={100}
                  autoComplete="name"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="Your name"
                  className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-3 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-accent"
                />
              </div>
            </label>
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
                  minLength={8}
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="At least 8 characters"
                  className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-3 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-accent"
                />
              </div>
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-foreground">Confirm password</span>
              <div className="relative">
                <LockKeyhole className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <input
                  required
                  minLength={8}
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="Re-enter your password"
                  className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-3 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-accent"
                />
              </div>
            </label>
            {status !== "idle" && status !== "loading" && (
              <p
                role={status === "error" ? "alert" : "status"}
                className={`rounded-lg border px-3 py-2 text-sm ${
                  status === "error"
                    ? "border-destructive/30 bg-destructive/10 text-destructive"
                    : "border-accent/30 bg-accent/10 text-accent"
                }`}
              >
                {message}
              </p>
            )}
            <Button
              disabled={status === "loading"}
              type="submit"
              className="h-11 w-full bg-accent text-accent-foreground hover:bg-accent/90"
            >
              {status === "loading" ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Creating account...
                </>
              ) : (
                <>
                  Create account
                  <ArrowRight className="ml-auto h-4 w-4" />
                </>
              )}
            </Button>
          </form>

          {status === "loading" && (
            <p role="status" className="mt-3 text-center text-sm text-muted-foreground">
              Creating your secure account...
            </p>
          )}

          <Link
            href="/auth/login"
            className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" /> Back to sign in
          </Link>
        </section>
      </div>
    </main>
  )
}
