import Link from "next/link";
import {
  Activity,
  Clock,
  FileSearch,
  Layers,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

const pipelineStages = [
  {
    step: "01",
    title: "Capture Fragments",
    description:
      "Ingest raw notes, receipts, screenshots, and documents into isolated per-user storage with preserved provenance.",
    icon: Layers,
  },
  {
    step: "02",
    title: "Extract & Embed",
    description:
      "Server-side Gemini pipelines extract timestamps, entities, and structured summaries indexed with pgvector and full-text search.",
    icon: Sparkles,
  },
  {
    step: "03",
    title: "Reconstruct Chronology",
    description:
      "Query across time and meaning to synthesize coherent memories backed by direct links to primary evidence.",
    icon: Clock,
  },
] as const;

export default function HomePage() {
  return (
    <div className="flex flex-1 flex-col bg-background">
      <header className="border-b border-border/60">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <FileSearch className="size-4" />
            </div>
            <span className="text-base font-semibold tracking-tight">
              LifeCache
            </span>
          </div>
          <div className="flex items-center gap-3">
            <Badge variant="secondary" className="hidden sm:inline-flex">
              Vault Ready
            </Badge>
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={<Link href="/api/health" />}
            >
              <Activity className="size-3.5" />
              Health
            </Button>
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link href="/login" />}
            >
              Sign in
            </Button>
            <Button
              size="sm"
              nativeButton={false}
              render={<Link href="/signup" />}
            >
              Get started
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center gap-12 px-6 py-16">
        <section className="flex flex-col items-start gap-6">
          <Badge variant="outline" className="gap-1.5 px-3 py-1">
            <ShieldCheck className="size-3.5" />
            Evidence-Backed Memory Architecture
          </Badge>
          <div className="space-y-4">
            <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
              Turn fragmented digital traces into verifiable, chronological
              memories.
            </h1>
            <p className="max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
              LifeCache ingests scattered personal artifacts, indexes them with
              hybrid semantic and temporal retrieval, and reconstructs life
              events with traceable citations to original sources.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="lg"
              nativeButton={false}
              render={<Link href="/timeline" />}
            >
              Open Timeline
            </Button>
            <Button
              variant="outline"
              size="lg"
              nativeButton={false}
              render={<Link href="/login" />}
            >
              Sign in to Vault
            </Button>
            <span className="text-sm text-muted-foreground">
              Auth, pgvector schema, and private Storage wired for Milestone 1.2.
            </span>
          </div>
        </section>

        <Separator />

        <section className="grid gap-6 md:grid-cols-3">
          {pipelineStages.map((stage) => {
            const Icon = stage.icon;
            return (
              <Card key={stage.step} className="border-border/70">
                <CardHeader className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex size-9 items-center justify-center rounded-md bg-muted text-foreground">
                      <Icon className="size-4" />
                    </div>
                    <span className="font-mono text-xs text-muted-foreground">
                      {stage.step}
                    </span>
                  </div>
                  <CardTitle className="text-lg">{stage.title}</CardTitle>
                </CardHeader>
                <CardContent>
                  <CardDescription className="text-sm leading-6">
                    {stage.description}
                  </CardDescription>
                </CardContent>
              </Card>
            );
          })}
        </section>
      </main>
    </div>
  );
}
