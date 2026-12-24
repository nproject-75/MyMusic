/**
 * TypeScript types for the MyMusic Supabase schema.
 *
 * This mirrors the version-controlled migrations in supabase/migrations
 * (01 profiles/groups through 08 account deletion, plus the owner-public
 * `cloud_tracks` table from the standalone 0001_init.sql). Regenerate it from a
 * linked staging project with the Supabase CLI when available:
 *
 *   supabase gen types typescript --project-id <staging-ref> > src/lib/database.types.ts
 *
 * Until then, keep this file in sync with migrations manually. It contains
 * no connection URLs or keys; the browser client uses only the public anon
 * key and Row Level Security remains the authorization boundary.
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
      profiles: {
        Row: {
          id: string;
          username: string;
          display_name: string;
          avatar_path: string | null;
          is_platform_admin: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          username: string;
          display_name: string;
          avatar_path?: string | null;
          is_platform_admin?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          username?: string;
          display_name?: string;
          avatar_path?: string | null;
          is_platform_admin?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      groups: {
        Row: {
          id: string;
          name: string;
          description: string | null;
          owner_id: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          description?: string | null;
          owner_id: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          description?: string | null;
          owner_id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      group_members: {
        Row: {
          group_id: string;
          user_id: string;
          role: string;
          invited_by: string | null;
          created_at: string;
        };
        Insert: {
          group_id: string;
          user_id: string;
          role?: string;
          invited_by?: string | null;
          created_at?: string;
        };
        Update: {
          group_id?: string;
          user_id?: string;
          role?: string;
          invited_by?: string | null;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
      tracks: {
        Row: {
          id: string;
          owner_id: string;
          title: string;
          artist: string;
          album: string;
          album_artist: string;
          year: number | null;
          genre: string | null;
          lyrics: string | null;
          accent: string | null;
          accent_alt: string | null;
          duration_seconds: number;
          mime_type: string;
          file_name: string;
          file_size_bytes: number;
          fingerprint: string | null;
          storage_path: string;
          friend_visibility: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          title: string;
          artist?: string;
          album?: string;
          album_artist?: string;
          year?: number | null;
          genre?: string | null;
          lyrics?: string | null;
          accent?: string | null;
          accent_alt?: string | null;
          duration_seconds?: number;
          mime_type: string;
          file_name: string;
          file_size_bytes: number;
          fingerprint?: string | null;
          storage_path: string;
          friend_visibility?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          title?: string;
          artist?: string;
          album?: string;
          album_artist?: string;
          year?: number | null;
          genre?: string | null;
          lyrics?: string | null;
          accent?: string | null;
          accent_alt?: string | null;
          duration_seconds?: number;
          mime_type?: string;
          file_name?: string;
          file_size_bytes?: number;
          fingerprint?: string | null;
          storage_path?: string;
          friend_visibility?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      group_song_access: {
        Row: {
          track_id: string;
          group_id: string;
          shared_by: string;
          created_at: string;
        };
        Insert: {
          track_id: string;
          group_id: string;
          shared_by: string;
          created_at?: string;
        };
        Update: {
          track_id?: string;
          group_id?: string;
          shared_by?: string;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
      favorites: {
        Row: {
          user_id: string;
          track_id: string;
          created_at: string;
        };
        Insert: {
          user_id: string;
          track_id: string;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          track_id?: string;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
      listening_history: {
        Row: {
          id: string;
          user_id: string;
          track_id: string;
          played_at: string;
          duration_played_seconds: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          track_id: string;
          played_at?: string;
          duration_played_seconds?: number | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          track_id?: string;
          played_at?: string;
          duration_played_seconds?: number | null;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
      app_config: {
        Row: {
          id: boolean;
          environment: string;
          provider_storage_limit_bytes: number;
          provider_max_file_bytes: number;
          provider_headroom_bytes: number;
          provider_reserved_bytes: number;
          provider_used_bytes: number;
          max_file_bytes: number;
          personal_quota_bytes: number;
          shared_quota_bytes: number;
          reservation_ttl_minutes: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: boolean;
          environment?: string;
          provider_storage_limit_bytes: number;
          provider_max_file_bytes: number;
          provider_headroom_bytes: number;
          provider_reserved_bytes?: number;
          provider_used_bytes?: number;
          max_file_bytes: number;
          personal_quota_bytes: number;
          shared_quota_bytes: number;
          reservation_ttl_minutes?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: boolean;
          environment?: string;
          provider_storage_limit_bytes?: number;
          provider_max_file_bytes?: number;
          provider_headroom_bytes?: number;
          provider_reserved_bytes?: number;
          provider_used_bytes?: number;
          max_file_bytes?: number;
          personal_quota_bytes?: number;
          shared_quota_bytes?: number;
          reservation_ttl_minutes?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      quota_counters: {
        Row: {
          user_id: string;
          reserved_bytes: number;
          used_bytes: number;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          reserved_bytes?: number;
          used_bytes?: number;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          reserved_bytes?: number;
          used_bytes?: number;
          updated_at?: string;
        };
        Relationships: Relationship[];
      };
      storage_reservations: {
        Row: {
          id: string;
          user_id: string;
          track_id: string;
          size_bytes: number;
          status: string;
          expires_at: string;
          committed_at: string | null;
          released_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          track_id: string;
          size_bytes: number;
          status?: string;
          expires_at: string;
          committed_at?: string | null;
          released_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          track_id?: string;
          size_bytes?: number;
          status?: string;
          expires_at?: string;
          committed_at?: string | null;
          released_at?: string | null;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
      friendships: {
        Row: {
          user_a_id: string;
          user_b_id: string;
          created_at: string;
        };
        Insert: {
          user_a_id: string;
          user_b_id: string;
          created_at?: string;
        };
        Update: {
          user_a_id?: string;
          user_b_id?: string;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
      friend_requests: {
        Row: {
          id: string;
          sender_id: string;
          recipient_id: string;
          status: string;
          created_at: string;
          responded_at: string | null;
        };
        Insert: {
          id?: string;
          sender_id: string;
          recipient_id: string;
          status?: string;
          responded_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          sender_id?: string;
          recipient_id?: string;
          status?: string;
          created_at?: string;
          responded_at?: string | null;
        };
        Relationships: Relationship[];
      };
      blocks: {
        Row: {
          blocker_id: string;
          blocked_id: string;
          created_at: string;
        };
        Insert: {
          blocker_id: string;
          blocked_id: string;
          created_at?: string;
        };
        Update: {
          blocker_id?: string;
          blocked_id?: string;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
      friend_song_access: {
        Row: {
          track_id: string;
          user_id: string;
          shared_by: string;
          created_at: string;
        };
        Insert: {
          track_id: string;
          user_id: string;
          shared_by: string;
          created_at?: string;
        };
        Update: {
          track_id?: string;
          user_id?: string;
          shared_by?: string;
          created_at?: string;
        };
        Relationships: Relationship[];
      };
    };
    Views: Record<string, never>;
    Functions: {
      are_friends: {
        Args: { p_a: string; p_b: string };
        Returns: boolean;
      };
      can_read_track: {
        Args: { p_track_id: string; p_user_id: string };
        Returns: boolean;
      };
      delete_my_account: {
        Args: Record<string, never>;
        Returns: undefined;
      };
      is_blocked_between: {
        Args: { p_a: string; p_b: string };
        Returns: boolean;
      };
      is_group_member: {
        Args: { p_group_id: string; p_user_id: string };
        Returns: boolean;
      };
      list_shared_with_me: {
        Args: Record<string, never>;
        Returns: Array<{
          id: string;
          owner_id: string;
          owner_username: string;
          owner_display_name: string;
          title: string;
          artist: string;
          album: string;
          duration_seconds: number;
          mime_type: string;
          file_name: string;
          file_size_bytes: number;
          storage_path: string;
          year: number | null;
          genre: string | null;
          accent: string | null;
          accent_alt: string | null;
          via: string;
          via_label: string | null;
          created_at: string;
        }>;
      };
      parse_storage_owner: {
        Args: { p_name: string };
        Returns: string;
      };
      parse_storage_track_id: {
        Args: { p_name: string };
        Returns: string;
      };
      release_reservation: {
        Args: { p_track_id: string };
        Returns: boolean;
      };
      reserve_storage: {
        Args: { p_track_id: string; p_size_bytes: number };
        Returns: Database['public']['Tables']['storage_reservations']['Row'];
      };
      respond_to_friend_request: {
        Args: { p_request_id: string; p_action: string };
        Returns: Database['public']['Tables']['friend_requests']['Row'];
      };
      search_users_by_username: {
        Args: { p_query: string };
        Returns: Array<{
          id: string;
          username: string;
          display_name: string;
          avatar_path: string | null;
          is_self: boolean;
          friendship_state: string;
        }>;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
