export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type CaptureSourceType =
  | "note"
  | "image"
  | "document"
  | "link"
  | "audio";

export type ProcessingStatus =
  | "pending"
  | "processing"
  | "ready"
  | "failed";

export type ExtractionStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed";

export type ExtractionReviewStatus =
  | "pending_review"
  | "accepted"
  | "edited";

export type KgEntityType =
  | "person"
  | "place"
  | "event"
  | "organization"
  | "topic"
  | "fact";

export type KgEpistemicKind = "explicit_fact" | "ai_interpretation";

type Relationship = {
  foreignKeyName: string;
  columns: string[];
  isOneToOne?: boolean;
  referencedRelation: string;
  referencedColumns: string[];
};

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          email: string | null;
          full_name: string | null;
          avatar_url: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email?: string | null;
          full_name?: string | null;
          avatar_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string | null;
          full_name?: string | null;
          avatar_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      captures: {
        Row: {
          id: string;
          user_id: string;
          source_type: CaptureSourceType;
          title: string | null;
          raw_text: string | null;
          extracted_text: string | null;
          storage_bucket: string | null;
          storage_path: string | null;
          mime_type: string | null;
          file_size_bytes: number | null;
          occurred_at: string | null;
          metadata: Json;
          processing_status: ProcessingStatus;
          processing_error: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          source_type: CaptureSourceType;
          title?: string | null;
          raw_text?: string | null;
          extracted_text?: string | null;
          storage_bucket?: string | null;
          storage_path?: string | null;
          mime_type?: string | null;
          file_size_bytes?: number | null;
          occurred_at?: string | null;
          metadata?: Json;
          processing_status?: ProcessingStatus;
          processing_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          source_type?: CaptureSourceType;
          title?: string | null;
          raw_text?: string | null;
          extracted_text?: string | null;
          storage_bucket?: string | null;
          storage_path?: string | null;
          mime_type?: string | null;
          file_size_bytes?: number | null;
          occurred_at?: string | null;
          metadata?: Json;
          processing_status?: ProcessingStatus;
          processing_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      memories: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          summary: string;
          occurred_start: string | null;
          occurred_end: string | null;
          location: string | null;
          tags: string[];
          confidence_score: number | null;
          metadata: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          summary: string;
          occurred_start?: string | null;
          occurred_end?: string | null;
          location?: string | null;
          tags?: string[];
          confidence_score?: number | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          summary?: string;
          occurred_start?: string | null;
          occurred_end?: string | null;
          location?: string | null;
          tags?: string[];
          confidence_score?: number | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      memory_evidence: {
        Row: {
          id: string;
          user_id: string;
          memory_id: string;
          capture_id: string;
          excerpt: string | null;
          rationale: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          memory_id: string;
          capture_id: string;
          excerpt?: string | null;
          rationale?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          memory_id?: string;
          capture_id?: string;
          excerpt?: string | null;
          rationale?: string | null;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
      evidence_chunks: {
        Row: {
          id: string;
          user_id: string;
          capture_id: string;
          chunk_index: number;
          content: string;
          occurred_at: string | null;
          embedding: string | number[] | null;
          fts: string | null;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          capture_id: string;
          chunk_index: number;
          content: string;
          occurred_at?: string | null;
          embedding?: string | number[] | null;
          metadata?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          capture_id?: string;
          chunk_index?: number;
          content?: string;
          occurred_at?: string | null;
          embedding?: string | number[] | null;
          metadata?: Json;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
      memory_extractions: {
        Row: {
          id: string;
          user_id: string;
          memory_id: string;
          status: ExtractionStatus;
          review_status: ExtractionReviewStatus;
          model: string | null;
          extraction: Json | null;
          error_message: string | null;
          analyzed_at: string | null;
          reviewed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          memory_id: string;
          status?: ExtractionStatus;
          review_status?: ExtractionReviewStatus;
          model?: string | null;
          extraction?: Json | null;
          error_message?: string | null;
          analyzed_at?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          memory_id?: string;
          status?: ExtractionStatus;
          review_status?: ExtractionReviewStatus;
          model?: string | null;
          extraction?: Json | null;
          error_message?: string | null;
          analyzed_at?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      kg_entities: {
        Row: {
          id: string;
          user_id: string;
          entity_type: KgEntityType;
          canonical_name: string;
          normalized_name: string;
          description: string | null;
          epistemic_kind: KgEpistemicKind;
          confidence: number | null;
          metadata: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          entity_type: KgEntityType;
          canonical_name: string;
          normalized_name: string;
          description?: string | null;
          epistemic_kind?: KgEpistemicKind;
          confidence?: number | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          entity_type?: KgEntityType;
          canonical_name?: string;
          normalized_name?: string;
          description?: string | null;
          epistemic_kind?: KgEpistemicKind;
          confidence?: number | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      kg_entity_aliases: {
        Row: {
          id: string;
          user_id: string;
          entity_id: string;
          entity_type: KgEntityType;
          alias: string;
          normalized_alias: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          entity_id: string;
          entity_type: KgEntityType;
          alias: string;
          normalized_alias: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          entity_id?: string;
          entity_type?: KgEntityType;
          alias?: string;
          normalized_alias?: string;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
      kg_entity_mentions: {
        Row: {
          id: string;
          user_id: string;
          entity_id: string;
          memory_id: string;
          extraction_id: string | null;
          epistemic_kind: KgEpistemicKind;
          confidence: number | null;
          source_refs: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          entity_id: string;
          memory_id: string;
          extraction_id?: string | null;
          epistemic_kind?: KgEpistemicKind;
          confidence?: number | null;
          source_refs?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          entity_id?: string;
          memory_id?: string;
          extraction_id?: string | null;
          epistemic_kind?: KgEpistemicKind;
          confidence?: number | null;
          source_refs?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      kg_relationships: {
        Row: {
          id: string;
          user_id: string;
          source_entity_id: string;
          relationship_type: string;
          target_entity_id: string;
          epistemic_kind: KgEpistemicKind;
          confidence: number | null;
          metadata: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          source_entity_id: string;
          relationship_type: string;
          target_entity_id: string;
          epistemic_kind?: KgEpistemicKind;
          confidence?: number | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          source_entity_id?: string;
          relationship_type?: string;
          target_entity_id?: string;
          epistemic_kind?: KgEpistemicKind;
          confidence?: number | null;
          metadata?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      kg_relationship_sources: {
        Row: {
          id: string;
          user_id: string;
          relationship_id: string;
          memory_id: string;
          extraction_id: string | null;
          epistemic_kind: KgEpistemicKind;
          confidence: number | null;
          source_refs: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          relationship_id: string;
          memory_id: string;
          extraction_id?: string | null;
          epistemic_kind?: KgEpistemicKind;
          confidence?: number | null;
          source_refs?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          relationship_id?: string;
          memory_id?: string;
          extraction_id?: string | null;
          epistemic_kind?: KgEpistemicKind;
          confidence?: number | null;
          source_refs?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
    };
    Views: Record<string, never>;
    Functions: {
      search_evidence_chunks: {
        Args: {
          query_embedding: string | number[];
          query_text?: string;
          match_count?: number;
          start_date?: string | null;
          end_date?: string | null;
          similarity_threshold?: number;
        };
        Returns: {
          chunk_id: string;
          capture_id: string;
          chunk_index: number;
          content: string;
          occurred_at: string | null;
          capture_title: string | null;
          source_type: CaptureSourceType;
          storage_path: string | null;
          semantic_score: number;
          lexical_score: number;
          combined_score: number;
        }[];
      };
    };
  };
}

export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
export type Capture = Database["public"]["Tables"]["captures"]["Row"];
export type Memory = Database["public"]["Tables"]["memories"]["Row"];
export type MemoryEvidence = Database["public"]["Tables"]["memory_evidence"]["Row"];
export type EvidenceChunk = Database["public"]["Tables"]["evidence_chunks"]["Row"];
export type MemoryExtractionRow =
  Database["public"]["Tables"]["memory_extractions"]["Row"];
export type KgEntityRow = Database["public"]["Tables"]["kg_entities"]["Row"];
export type KgEntityAliasRow =
  Database["public"]["Tables"]["kg_entity_aliases"]["Row"];
export type KgEntityMentionRow =
  Database["public"]["Tables"]["kg_entity_mentions"]["Row"];
export type KgRelationshipRow =
  Database["public"]["Tables"]["kg_relationships"]["Row"];
export type KgRelationshipSourceRow =
  Database["public"]["Tables"]["kg_relationship_sources"]["Row"];
export type SearchEvidenceResult =
  Database["public"]["Functions"]["search_evidence_chunks"]["Returns"][number];
