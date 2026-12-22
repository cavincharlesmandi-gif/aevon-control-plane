"use client"

import { useState } from "react"
import type { FormEvent } from "react"
import { Loader2, Save } from "lucide-react"
import { Button } from "@/components/ui/button"

export function ProfileForm({
  email: initialEmail,
  initialFullName,
}: {
  email: string
  initialFullName: string
}) {
  const [email, setEmail] = useState(initialEmail)
  const [fullName, setFullName] = useState(initialFullName)
  const [status, setStatus] = useState<"idle" | "loading" | "error" | "success">("idle")
  const [message, setMessage] = useState("")

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStatus("loading")
    setMessage("")

    try {
      const response = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName, email }),
      })
      const result = await response.json()

      if (!response.ok) {
        throw new Error(typeof result.error === "string" ? result.error : "Profile update failed.")
      }

      setFullName(typeof result.fullName === "string" ? result.fullName : "")
      if (typeof result.email === "string") setEmail(result.email)
      setStatus("success")
      setMessage(
        result.emailConfirmationRequired === true
          ? `Confirm the email change using the link sent to ${result.pendingEmail}.`
          : "Your profile has been updated.",
      )
    } catch (error) {
      setStatus("error")
      setMessage(error instanceof Error ? error.message : "Could not update your profile.")
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-8 space-y-5 rounded-2xl border border-border bg-card p-5 sm:p-7">
      <label className="block">
        <span className="mb-2 block text-sm font-medium text-foreground">Email address</span>
        <input
          type="email"
          required
          maxLength={320}
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-accent"
        />
        <span className="mt-2 block text-xs text-muted-foreground">Email address changes take effect after confirmation.</span>
      </label>
      <label className="block">
        <span className="mb-2 block text-sm font-medium text-foreground">Full name</span>
        <input
          type="text"
          maxLength={100}
          autoComplete="name"
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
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
          {status === "loading" ? "Saving profile..." : message}
        </p>
      )}
      <Button
        disabled={status === "loading"}
        type="submit"
        className="bg-accent text-accent-foreground hover:bg-accent/90"
      >
        {status === "loading" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Save profile
      </Button>
    </form>
  )
}
