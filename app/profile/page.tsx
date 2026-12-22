import { redirect } from "next/navigation"
import { ProfileForm } from "@/components/profile-form"
import { SiteFooter } from "@/components/site-footer"
import { SiteHeader } from "@/components/site-header"
import { createClient } from "@/lib/supabase/server"

export default async function ProfilePage() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()

  if (error || !user) {
    redirect("/auth/login?next=%2Fprofile")
  }

  const metadataName = user.user_metadata.full_name
  const fullName = typeof metadataName === "string" ? metadataName : ""

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-accent">Account settings</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-foreground">Your profile</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Manage the profile details associated with your authenticated account.
        </p>
        <ProfileForm email={user.email ?? ""} initialFullName={fullName} />
      </main>
      <SiteFooter />
    </div>
  )
}
