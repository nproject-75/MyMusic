/**
 * TypeScript types for the MyMusic Supabase schema (architecture B:
 * the owner-public catalogue from supabase/migrations/0001_init.sql).
 * Regenerate from a linked project with the Supabase CLI:
 *
 *   supabase gen types typescript --project-id <staging-ref> > src/lib/database.types.ts
 *
 * It contains no connection URLs or keys; the browser client uses only
 * the public anon key and Row Level Security remains the authorization
 * boundary. (Architecture-A tables/functions were removed with the A
 * migrations — see docs/v2/salvage-map.md.)
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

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
      cloud_tracks: {
        Row: {
          id: string;
          title: string;
          artist: string;
          album: string;
          year: number | null;
          genre: string | null;
          duration: number;
          fingerprint: string | null;
          file_size: number;
          storage_path: string;
          artwork_path: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          artist?: string;
          album?: string;
          year?: number | null;
          genre?: string | null;
          duration?: number;
          fingerprint?: string | null;
          file_size: number;
          storage_path: string;
          artwork_path?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          title?: string;
          artist?: string;
          album?: string;
          year?: number | null;
          genre?: string | null;
          duration?: number;
          fingerprint?: string | null;
          file_size?: number;
          storage_path?: string;
          artwork_path?: string | null;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
