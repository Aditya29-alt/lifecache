import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { MemoryForm } from "@/components/memories/memory-form";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { listMemoryEvidenceWithUrls } from "@/lib/memories/evidence";
import { getUserMemoryById } from "@/lib/memories/queries";
import { memoryIdSchema } from "@/lib/schemas/memory";
import { createClient } from "@/lib/supabase/server";

interface EditMemoryPageProps {
  params: Promise<{ id: string }>;
}

async function EditMemoryLoader({ params }: EditMemoryPageProps) {
  await connection();
  const { id } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/memories/${id}/edit`)}`);
  }

  const parsedId = memoryIdSchema.safeParse(id);
  if (!parsedId.success) {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <AlertTriangle className="size-4 text-destructive" />
            Memory not found
          </CardTitle>
          <CardDescription>
            The provided memory identifier is invalid.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/timeline" />}
          >
            <ArrowLeft className="size-3.5" />
            Back to Timeline
          </Button>
        </CardFooter>
      </Card>
    );
  }

  let memory = null;
  let loadError: string | null = null;
  try {
    memory = await getUserMemoryById(supabase, user.id, parsedId.data);
  } catch (err) {
    loadError =
      err instanceof Error ? err.message : "Unable to load this memory.";
  }

  if (loadError) {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-destructive">
            <AlertTriangle className="size-4" />
            Failed to load memory
          </CardTitle>
          <CardDescription>{loadError}</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/timeline" />}
          >
            <ArrowLeft className="size-3.5" />
            Back to Timeline
          </Button>
        </CardFooter>
      </Card>
    );
  }

  if (!memory) {
    return (
      <Card className="border-dashed">
        <CardHeader>
          <CardTitle className="text-base">Memory not found</CardTitle>
          <CardDescription>
            This memory does not exist or you do not have permission to edit it.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/timeline" />}
          >
            <ArrowLeft className="size-3.5" />
            Back to Timeline
          </Button>
        </CardFooter>
      </Card>
    );
  }

  const initialEvidence = await listMemoryEvidenceWithUrls(
    supabase,
    user.id,
    memory.id,
  ).catch(() => []);

  return (
    <MemoryForm
      mode="edit"
      initialMemory={memory}
      initialEvidence={initialEvidence}
    />
  );
}

export default function EditMemoryPage({ params }: EditMemoryPageProps) {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Edit Memory</h1>
        <p className="text-sm text-muted-foreground">
          Revise your memory title, description, or optional event date.
        </p>
      </div>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-border bg-muted/40" />
        }
      >
        <EditMemoryLoader params={params} />
      </Suspense>
    </div>
  );
}
