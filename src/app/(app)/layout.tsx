import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import {
  Clock,
  FileSearch,
  LogOut,
  Network,
  Plus,
  Search,
} from "lucide-react";
import { signOutAction } from "@/app/(app)/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";

async function AuthenticatedHeaderUser() {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <div className="flex items-center gap-3">
      <span className="hidden text-sm text-muted-foreground sm:inline">
        {user.email}
      </span>
      <form action={signOutAction}>
        <Button type="submit" variant="outline" size="sm">
          <LogOut className="size-3.5" />
          Sign out
        </Button>
      </form>
    </div>
  );
}

export default function AppShellLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="border-b border-border/60">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-6">
          <div className="flex items-center gap-6">
            <Link
              href="/timeline"
              className="flex items-center gap-2.5 text-base font-semibold tracking-tight"
            >
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <FileSearch className="size-4" />
              </span>
              LifeCache
            </Link>
            <nav className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                nativeButton={false}
                render={<Link href="/timeline" />}
              >
                <Clock className="size-3.5" />
                Timeline
              </Button>
              <Button
                variant="ghost"
                size="sm"
                nativeButton={false}
                render={<Link href="/ask" />}
              >
                <Search className="size-3.5" />
                Ask
              </Button>
              <Button
                variant="ghost"
                size="sm"
                nativeButton={false}
                render={<Link href="/graph" />}
              >
                <Network className="size-3.5" />
                Graph
              </Button>
              <Button
                variant="ghost"
                size="sm"
                nativeButton={false}
                render={<Link href="/memories/new" />}
              >
                <Plus className="size-3.5" />
                New Memory
              </Button>
              <Badge variant="secondary" className="hidden sm:inline-flex">
                Vault Active
              </Badge>
            </nav>
          </div>

          <Suspense
            fallback={
              <div className="h-7 w-28 animate-pulse rounded-md bg-muted" />
            }
          >
            <AuthenticatedHeaderUser />
          </Suspense>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-6 py-10">
        {children}
      </main>
    </div>
  );
}
