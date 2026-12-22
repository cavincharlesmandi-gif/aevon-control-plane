"use client"

import { useState } from "react"
import type { FormEvent } from "react"
import { ArrowLeft, Loader2, Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  authRedirectUrlFor,
  createClient,
  getAuthErrorMessage,
} from "@/lib/supabase/client"

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("")
  const [status, setStatus] = useState<"idle" | "loading" | "error" | "success">("idle")
  const [message, setMessage] = useState("")

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStatus("loading")
    setMessage("")

    try {
      const { error } = await createClient().auth.resetPasswordForEmail(email.trim(), {
        redirectTo: authRedirectUrlFor("/auth/reset-password"),
      })
      if (error) throw error

      setStatus("success")
      setMessage("If an account exists for that email, a password reset link is on its way.")
    } catch (error) {
      setStatus("error")
      setMessage(getAuthErrorMessage(error instanceof Error ? error.message : ""))
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4 py-12">
      <div className="pointer-events-none absolute -left-32 top-10 h-80 w-80 rounded-full bg-primary/15 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 bottom-0 h-96 w-96 rounded-full bg-accent/10 blur-3xl" />
      <section className="relative w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl sm:p-10">
        <p className="text-sm font-medium text-accent">Account recovery</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Reset your password</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Enter your account email and we&apos;ll send a secure reset link if an account matches.
        </p>

        <form onSubmit={handleSubmit} className="mt-8 space-y-4">
          <label className="block">
            <span className="mb-2 block text-sm font-medium text-foreground">Email address</span>
            <span className="relative block">
              <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <input
                required
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
                className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-accent"
              />
            </span>
          </label>
          {status !== "idle" && (
            <p
              role={status === "error" ? "alert" : "status"}
              className={`rounded-lg border px-3 py-2 text-sm ${
                status === "error"
                  ? "border-destructive/30 bg-destructive/10 text-destructive"
                  : "border-accent/30 bg-accent/10 text-accent"
              }`}
            >
              {status === "loading" ? "Sending reset link..." : message}
            </p>
          )}
          <Button
            disabled={status === "loading"}
            type="submit"
            className="h-11 w-full bg-accent text-accent-foreground hover:bg-accent/90"
          >
            {status === "loading" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send reset link"}
          </Button>
        </form>

        <a href="/auth/login" className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back to sign in
        </a>
      </section>
    </main>
  )
}
