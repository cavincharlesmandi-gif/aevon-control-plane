"use client"

import { useState } from "react"
import type { FormEvent } from "react"
import { LockKeyhole, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient, getAuthErrorMessage } from "@/lib/supabase/client"

export function ResetPasswordForm() {
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [status, setStatus] = useState<"idle" | "loading" | "error" | "success">("idle")
  const [message, setMessage] = useState("")

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (password !== confirmPassword) {
      setStatus("error")
      setMessage("The passwords do not match.")
      return
    }

    setStatus("loading")
    setMessage("")

    try {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      })
      const result = await response.json()

      if (!response.ok) {
        throw new Error(typeof result.error === "string" ? result.error : "Password update failed.")
      }

      const { error: signOutError } = await createClient().auth.signOut({ scope: "local" })
      if (signOutError) {
        setStatus("error")
        setMessage("Your password changed, but this session could not be cleared. Sign out before leaving this device.")
        return
      }

      setStatus("success")
      setMessage("Your password has been updated. Sign in with your new password.")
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
      <section className="relative w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl sm:p-10">
        <p className="text-sm font-medium text-accent">Account recovery</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Choose a new password</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Use at least 8 characters. Your reset link is tied to your verified Supabase session.
        </p>

        {status === "success" ? (
          <div className="mt-8 space-y-4">
            <p role="status" className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-sm text-accent">
              {message}
            </p>
            <a href="/auth/login" className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-foreground hover:bg-accent/90">
              Return to sign in
            </a>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-8 space-y-4">
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-foreground">New password</span>
              <span className="relative block">
                <LockKeyhole className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <input
                  required
                  minLength={8}
                  maxLength={128}
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="h-11 w-full rounded-lg border border-border bg-background pl-10 pr-3 text-sm text-foreground outline-none focus:border-accent"
                />
              </span>
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-foreground">Confirm new password</span>
              <input
                required
                minLength={8}
                maxLength={128}
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-accent"
              />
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
                {status === "loading" ? "Updating password..." : message}
              </p>
            )}
            <Button
              disabled={status === "loading"}
              type="submit"
              className="h-11 w-full bg-accent text-accent-foreground hover:bg-accent/90"
            >
              {status === "loading" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Update password"}
            </Button>
          </form>
        )}
      </section>
    </main>
  )
}
