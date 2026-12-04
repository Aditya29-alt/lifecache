import Link from "next/link";
import { Calendar, CalendarOff, Clock, MapPin } from "lucide-react";
import { EvidenceGallery } from "@/components/memories/evidence-gallery";
import { MemoryCardActions } from "@/components/memories/memory-card-actions";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { MemoryEvidenceItem } from "@/lib/memories/evidence";
import {
  formatMemoryCreatedAt,
  formatMemoryEventDate,
} from "@/lib/memories/queries";
import type { Memory } from "@/lib/supabase/types";

interface MemoryCardProps {
  memory: Memory;
  evidence?: MemoryEvidenceItem[];
}

export function MemoryCard({ memory, evidence = [] }: MemoryCardProps) {
  const formattedEventDate = formatMemoryEventDate(memory.occurred_start);
  const formattedCreatedAt = formatMemoryCreatedAt(memory.created_at);
  const isUndated = formattedEventDate === null;

  return (
    <Card
      className={
        isUndated
          ? "flex flex-col border-dashed border-border/80 bg-muted/20"
          : "flex flex-col border-border/70"
      }
    >
      <CardHeader className="space-y-2.5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {isUndated ? (
            <Badge
              variant="outline"
              className="gap-1.5 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
            >
              <CalendarOff className="size-3" />
              Date unknown
            </Badge>
          ) : (
            <Badge variant="secondary" className="gap-1.5">
              <Calendar className="size-3" />
              {formattedEventDate}
            </Badge>
          )}

          {memory.location && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <MapPin className="size-3" />
              {memory.location}
            </span>
          )}
        </div>

        <CardTitle className="text-lg leading-snug">
          <Link
            href={`/memories/${memory.id}`}
            className="hover:underline underline-offset-4"
          >
            {memory.title}
          </Link>
        </CardTitle>
      </CardHeader>

      <CardContent className="flex-1 space-y-4">
        <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
          {memory.summary}
        </p>

        <EvidenceGallery compact items={evidence} />

        {memory.tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {memory.tags.map((tag) => (
              <Badge key={tag} variant="outline" className="text-xs font-normal">
                #{tag}
              </Badge>
            ))}
          </div>
        )}
      </CardContent>

      <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Clock className="size-3" />
          Created {formattedCreatedAt} UTC
        </span>
        <MemoryCardActions memoryId={memory.id} memoryTitle={memory.title} />
      </CardFooter>
    </Card>
  );
}
