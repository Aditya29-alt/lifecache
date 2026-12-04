import { NextResponse, type NextRequest } from "next/server";
import { normalizeEntityName } from "@/lib/graph/normalize";
import {
  getUserGraphEntityDetail,
  isMissingGraphSchemaError,
} from "@/lib/graph/queries";
import { entityIdSchema, updateEntitySchema } from "@/lib/schemas/graph";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";

interface RouteParamsContext {
  params: Promise<{ id: string }>;
}

async function authorizeEntityRequest(context: RouteParamsContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      ),
    };
  }

  const { id } = await context.params;
  const parsedId = entityIdSchema.safeParse(id);
  if (!parsedId.success) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: parsedId.error.issues[0]?.message ?? "Invalid entity ID." },
        { status: 400 },
      ),
    };
  }

  return { ok: true as const, supabase, user, entityId: parsedId.data };
}

/**
 * Returns full details, aliases, relationships, and originating memories
 * for an entity owned by the authenticated user.
 */
export async function GET(
  _request: NextRequest,
  context: RouteParamsContext,
) {
  const auth = await authorizeEntityRequest(context);
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const detail = await getUserGraphEntityDetail(
      auth.supabase,
      auth.user.id,
      auth.entityId,
    );

    if (!detail) {
      return NextResponse.json({ error: "Entity not found." }, { status: 404 });
    }

    return NextResponse.json({ detail }, { status: 200 });
  } catch (error) {
    if (
      isMissingGraphSchemaError(
        error as { code?: string | null; message?: string | null },
      )
    ) {
      return NextResponse.json(
        { error: "Knowledge graph schema is not yet applied." },
        { status: 503 },
      );
    }

    return NextResponse.json(
      { error: "Failed to load entity details." },
      { status: 500 },
    );
  }
}

/**
 * Updates an owned entity's canonical name, entity type, description, and/or aliases.
 */
export async function PATCH(
  request: NextRequest,
  context: RouteParamsContext,
) {
  const auth = await authorizeEntityRequest(context);
  if (!auth.ok) {
    return auth.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const parsed = updateEntitySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid entity update payload.",
      },
      { status: 400 },
    );
  }

  const { data: existing, error: lookupError } = await auth.supabase
    .from("kg_entities")
    .select("*")
    .eq("id", auth.entityId)
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (lookupError) {
    return NextResponse.json(
      { error: "Failed to inspect entity." },
      { status: 500 },
    );
  }

  if (!existing) {
    return NextResponse.json({ error: "Entity not found." }, { status: 404 });
  }

  const nextName = parsed.data.canonicalName ?? existing.canonical_name;
  const nextNormalized = normalizeEntityName(nextName);
  const nextType = parsed.data.entityType ?? existing.entity_type;

  if (!nextNormalized) {
    return NextResponse.json(
      { error: "Entity name must contain valid characters." },
      { status: 400 },
    );
  }

  const updates: Database["public"]["Tables"]["kg_entities"]["Update"] = {};
  if (parsed.data.canonicalName !== undefined) {
    updates.canonical_name = nextName;
    updates.normalized_name = nextNormalized;
  }
  if (parsed.data.entityType !== undefined) {
    updates.entity_type = nextType;
  }
  if (parsed.data.description !== undefined) {
    updates.description = parsed.data.description;
  }

  if (Object.keys(updates).length > 0) {
    const { error: updateError } = await auth.supabase
      .from("kg_entities")
      .update(updates)
      .eq("id", auth.entityId)
      .eq("user_id", auth.user.id);

    if (updateError) {
      if (updateError.code === "23505") {
        return NextResponse.json(
          {
            error:
              "Another entity of this type already uses that canonical name.",
          },
          { status: 409 },
        );
      }
      return NextResponse.json(
        { error: "Failed to update entity." },
        { status: 500 },
      );
    }
  }

  if (parsed.data.aliases !== undefined) {
    await auth.supabase
      .from("kg_entity_aliases")
      .delete()
      .eq("entity_id", auth.entityId)
      .eq("user_id", auth.user.id);

    const uniqueAliases = new Map<string, string>();
    for (const alias of parsed.data.aliases) {
      const normalizedAlias = normalizeEntityName(alias);
      if (
        normalizedAlias &&
        normalizedAlias !== nextNormalized &&
        !uniqueAliases.has(normalizedAlias)
      ) {
        uniqueAliases.set(normalizedAlias, alias.trim());
      }
    }

    if (uniqueAliases.size > 0) {
      const aliasRows: Database["public"]["Tables"]["kg_entity_aliases"]["Insert"][] =
        Array.from(uniqueAliases.entries()).map(([normalizedAlias, alias]) => ({
          user_id: auth.user.id,
          entity_id: auth.entityId,
          entity_type: nextType,
          alias,
          normalized_alias: normalizedAlias,
        }));

      const { error: aliasError } = await auth.supabase
        .from("kg_entity_aliases")
        .upsert(aliasRows, {
          onConflict: "user_id,entity_type,normalized_alias",
        });

      if (aliasError) {
        return NextResponse.json(
          { error: "Updated entity, but failed to save aliases." },
          { status: 500 },
        );
      }
    }
  } else if (parsed.data.entityType !== undefined) {
    await auth.supabase
      .from("kg_entity_aliases")
      .update({ entity_type: nextType })
      .eq("entity_id", auth.entityId)
      .eq("user_id", auth.user.id);
  }

  const detail = await getUserGraphEntityDetail(
    auth.supabase,
    auth.user.id,
    auth.entityId,
  );
  return NextResponse.json({ detail }, { status: 200 });
}

/**
 * Safely deletes an entity owned by the authenticated user after verifying
 * ownership and checking originating memory references unless `force=true`.
 */
export async function DELETE(
  request: NextRequest,
  context: RouteParamsContext,
) {
  const auth = await authorizeEntityRequest(context);
  if (!auth.ok) {
    return auth.response;
  }

  const { data: existing, error: lookupError } = await auth.supabase
    .from("kg_entities")
    .select("id")
    .eq("id", auth.entityId)
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (lookupError) {
    return NextResponse.json(
      { error: "Failed to verify entity ownership." },
      { status: 500 },
    );
  }

  if (!existing) {
    return NextResponse.json({ error: "Entity not found." }, { status: 404 });
  }

  const force = request.nextUrl.searchParams.get("force") === "true";

  if (!force) {
    const { count, error: refError } = await auth.supabase
      .from("kg_entity_mentions")
      .select("id", { count: "exact", head: true })
      .eq("entity_id", auth.entityId)
      .eq("user_id", auth.user.id);

    if (refError) {
      return NextResponse.json(
        { error: "Failed to check entity memory references." },
        { status: 500 },
      );
    }

    if ((count ?? 0) > 0) {
      return NextResponse.json(
        {
          error:
            "This entity is still referenced by saved memories. Pass ?force=true to confirm removal.",
          referenceCount: count,
        },
        { status: 409 },
      );
    }
  }

  const { data: deleted, error: deleteError } = await auth.supabase
    .from("kg_entities")
    .delete()
    .eq("id", auth.entityId)
    .eq("user_id", auth.user.id)
    .select("id")
    .maybeSingle();

  if (deleteError) {
    return NextResponse.json(
      { error: "Failed to delete entity." },
      { status: 500 },
    );
  }

  if (!deleted) {
    return NextResponse.json({ error: "Entity not found." }, { status: 404 });
  }

  return NextResponse.json({ deletedEntityId: deleted.id }, { status: 200 });
}
