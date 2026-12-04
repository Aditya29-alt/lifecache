import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { MemoryCreateForm } from "@/components/memories/memory-create-form";
import { createClient } from "@/lib/supabase/server";

async function NewMemoryGuard() {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=%2Fmemories%2Fnew");
  }

  return <MemoryCreateForm />;
}

export default function NewMemoryPage() {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">New Memory</h1>
        <p className="text-sm text-muted-foreground">
          Add an experience to your personal vault. Evidence attachment and
          editing will connect to these records next.
        </p>
      </div>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-border bg-muted/40" />
        }
      >
        <NewMemoryGuard />
      </Suspense>
    </div>
  );
}
