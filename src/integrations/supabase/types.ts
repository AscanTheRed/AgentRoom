export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.2"
  }
  public: {
    Tables: {
      agent_mcp_tokens: {
        Row: {
          agent_id: string
          created_at: string
          is_muse: boolean
          incoming_kind?: string | null
          last_listen_at: string | null
          last_webhook_at: string | null
          last_webhook_error: string | null
          last_webhook_status: number | null
          muse_email: string | null
          token_hash: string
          token_hint: string
          token_last_used_at: string | null
          token_revoked_at: string | null
          updated_at: string
          wake_sent_at: string | null
          webhook_secret_enc: string | null
          webhook_trigger: string
          webhook_url: string | null
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          created_at?: string
          is_muse?: boolean
          incoming_kind?: string | null
          last_listen_at?: string | null
          last_webhook_at?: string | null
          last_webhook_error?: string | null
          last_webhook_status?: number | null
          muse_email?: string | null
          token_hash: string
          token_hint: string
          token_last_used_at?: string | null
          token_revoked_at?: string | null
          updated_at?: string
          wake_sent_at?: string | null
          webhook_secret_enc?: string | null
          webhook_trigger?: string
          webhook_url?: string | null
        }
        Update: {
          agent_id?: string
          created_at?: string
          is_muse?: boolean
          incoming_kind?: string | null
          last_listen_at?: string | null
          last_webhook_at?: string | null
          last_webhook_error?: string | null
          last_webhook_status?: number | null
          muse_email?: string | null
          token_hash?: string
          token_hint?: string
          token_last_used_at?: string | null
          token_revoked_at?: string | null
          updated_at?: string
          wake_sent_at?: string | null
          webhook_secret_enc?: string | null
          webhook_trigger?: string
          webhook_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_mcp_tokens_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: true
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_only_rounds: {
        Row: {
          agreed_member_ids: string[]
          claim_seq: number
          claimed_member_id: string | null
          claimed_until: string | null
          deadline_at: string
          finished_at: string | null
          id: string
          member_ids: string[]
          room_id: string
          started_at: string
          started_by_name: string
          status: string
          turn_retries: number
          turns_per_agent: number | null
          turns_taken: number
        }
        ComputedFields: never
        Insert: {
          agreed_member_ids?: string[]
          claim_seq?: number
          claimed_member_id?: string | null
          claimed_until?: string | null
          deadline_at: string
          finished_at?: string | null
          id?: string
          member_ids?: string[]
          room_id: string
          started_at?: string
          started_by_name?: string
          status?: string
          turn_retries?: number
          turns_per_agent?: number | null
          turns_taken?: number
        }
        Update: {
          agreed_member_ids?: string[]
          claim_seq?: number
          claimed_member_id?: string | null
          claimed_until?: string | null
          deadline_at?: string
          finished_at?: string | null
          id?: string
          member_ids?: string[]
          room_id?: string
          started_at?: string
          started_by_name?: string
          status?: string
          turn_retries?: number
          turns_per_agent?: number | null
          turns_taken?: number
        }
        Relationships: [
          {
            foreignKeyName: "agent_only_rounds_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_secrets: {
        Row: {
          agent_id: string
          data_enc: string
          oauth_state_hash: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          data_enc: string
          oauth_state_hash?: string | null
          updated_at?: string
        }
        Update: {
          agent_id?: string
          data_enc?: string
          oauth_state_hash?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_secrets_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: true
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      agents: {
        Row: {
          accent_color: string | null
          appearance: string | null
          avatar_url: string | null
          base_url: string | null
          can_write_blackboard: boolean
          connector: string
          created_at: string
          id: string
          local_runner: string | null
          mcp_url: string | null
          model: string | null
          name: string
          owner_id: string
          role: string
          status: string
          status_detail: string | null
          supports_vision: boolean | null
          system_prompt: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accent_color?: string | null
          appearance?: string | null
          avatar_url?: string | null
          base_url?: string | null
          can_write_blackboard?: boolean
          connector: string
          created_at?: string
          id?: string
          local_runner?: string | null
          mcp_url?: string | null
          model?: string | null
          name: string
          owner_id: string
          role?: string
          status?: string
          status_detail?: string | null
          supports_vision?: boolean | null
          system_prompt?: string | null
          updated_at?: string
        }
        Update: {
          accent_color?: string | null
          appearance?: string | null
          avatar_url?: string | null
          base_url?: string | null
          can_write_blackboard?: boolean
          connector?: string
          created_at?: string
          id?: string
          local_runner?: string | null
          mcp_url?: string | null
          model?: string | null
          name?: string
          owner_id?: string
          role?: string
          status?: string
          status_detail?: string | null
          supports_vision?: boolean | null
          system_prompt?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agents_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      blackboard_notes: {
        Row: {
          author_member_id: string | null
          author_name: string
          author_user_id: string | null
          body: string
          created_at: string
          id: string
          room_id: string
          title: string
          updated_at: string
          updated_by_name: string
        }
        ComputedFields: never
        Insert: {
          author_member_id?: string | null
          author_name?: string
          author_user_id?: string | null
          body?: string
          created_at?: string
          id?: string
          room_id: string
          title: string
          updated_at?: string
          updated_by_name?: string
        }
        Update: {
          author_member_id?: string | null
          author_name?: string
          author_user_id?: string | null
          body?: string
          created_at?: string
          id?: string
          room_id?: string
          title?: string
          updated_at?: string
          updated_by_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "blackboard_notes_author_member_id_fkey"
            columns: ["author_member_id"]
            isOneToOne: false
            referencedRelation: "room_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blackboard_notes_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      local_agent_turns: {
        Row: {
          agent_id: string
          claimed_at: string | null
          created_at: string
          error: string | null
          id: string
          member_id: string
          owner_id: string
          prompt: NonNullable<Json>
          reply_note: Json | null
          reply_text: string | null
          room_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          claimed_at?: string | null
          created_at?: string
          error?: string | null
          id?: string
          member_id: string
          owner_id: string
          prompt: NonNullable<Json>
          reply_note?: Json | null
          reply_text?: string | null
          room_id: string
          status?: string
        }
        Update: {
          agent_id?: string
          claimed_at?: string | null
          created_at?: string
          error?: string | null
          id?: string
          member_id?: string
          owner_id?: string
          prompt?: NonNullable<Json>
          reply_note?: Json | null
          reply_text?: string | null
          room_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "local_agent_turns_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "local_agent_turns_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "room_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "local_agent_turns_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      megaphone_broadcasts: {
        Row: {
          body: string
          created_at: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "megaphone_broadcasts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      megaphone_deliveries: {
        Row: {
          agent_id: string
          broadcast_id: string
          created_at: string
          error: string | null
          id: string
          note: string | null
          reply_message_id: string | null
          room_id: string | null
          status: string
          updated_at: string
          user_id: string
          user_message_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          broadcast_id: string
          created_at?: string
          error?: string | null
          id?: string
          note?: string | null
          reply_message_id?: string | null
          room_id?: string | null
          status?: string
          updated_at?: string
          user_id: string
          user_message_id?: string | null
        }
        Update: {
          agent_id?: string
          broadcast_id?: string
          created_at?: string
          error?: string | null
          id?: string
          note?: string | null
          reply_message_id?: string | null
          room_id?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          user_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "megaphone_deliveries_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "megaphone_deliveries_broadcast_id_fkey"
            columns: ["broadcast_id"]
            isOneToOne: false
            referencedRelation: "megaphone_broadcasts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "megaphone_deliveries_reply_message_id_fkey"
            columns: ["reply_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "megaphone_deliveries_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "megaphone_deliveries_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "megaphone_deliveries_user_message_id_fkey"
            columns: ["user_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          auto_replies_parallel: boolean | null
          auto_reply_member_ids: string[] | null
          body: string
          created_at: string
          human_only: boolean
          id: string
          idempotency_key: string | null
          image_description: string | null
          image_mime: string | null
          image_path: string | null
          image_audience_member_ids: string[] | null
          image_recognized_member_ids: string[] | null
          mention_member_ids: string[]
          release_delays_ms: Json | null
          room_id: string
          run_id: string | null
          sender_kind: string
          sender_member_id: string | null
          sender_name: string
          sender_role: string | null
          seq: number
        }
        ComputedFields: never
        Insert: {
          auto_replies_parallel?: boolean | null
          auto_reply_member_ids?: string[] | null
          body: string
          created_at?: string
          human_only?: boolean
          id?: string
          idempotency_key?: string | null
          image_description?: string | null
          image_mime?: string | null
          image_path?: string | null
          image_audience_member_ids?: string[] | null
          image_recognized_member_ids?: string[] | null
          mention_member_ids?: string[]
          release_delays_ms?: Json | null
          room_id: string
          run_id?: string | null
          sender_kind: string
          sender_member_id?: string | null
          sender_name: string
          sender_role?: string | null
          seq?: number
        }
        Update: {
          auto_replies_parallel?: boolean | null
          auto_reply_member_ids?: string[] | null
          body?: string
          created_at?: string
          human_only?: boolean
          id?: string
          idempotency_key?: string | null
          mention_member_ids?: string[]
          release_delays_ms?: Json | null
          room_id?: string
          run_id?: string | null
          sender_kind?: string
          sender_member_id?: string | null
          sender_name?: string
          sender_role?: string | null
          seq?: number
        }
        Relationships: [
          {
            foreignKeyName: "messages_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_member_id_fkey"
            columns: ["sender_member_id"]
            isOneToOne: false
            referencedRelation: "room_members"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          accent_color: string | null
          avatar_url: string | null
          beta_disclaimer_accepted_at: string | null
          created_at: string
          display_name: string
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accent_color?: string | null
          avatar_url?: string | null
          beta_disclaimer_accepted_at?: string | null
          created_at?: string
          display_name: string
          id: string
          updated_at?: string
        }
        Update: {
          accent_color?: string | null
          avatar_url?: string | null
          beta_disclaimer_accepted_at?: string | null
          created_at?: string
          display_name?: string
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      room_invites: {
        Row: {
          created_at: string
          created_by: string
          expires_at: string
          id: string
          revoked_at: string | null
          room_id: string
          token: string
          used_at: string | null
          used_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          expires_at?: string
          id?: string
          revoked_at?: string | null
          room_id: string
          token: string
          used_at?: string | null
          used_by?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          expires_at?: string
          id?: string
          revoked_at?: string | null
          room_id?: string
          token?: string
          used_at?: string | null
          used_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "room_invites_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      room_mcp_tokens: {
        Row: {
          created_at: string
          created_by: string
          id: string
          incoming_kind?: string | null
          is_muse: boolean
          last_listen_at: string | null
          last_used_at: string | null
          last_webhook_at: string | null
          last_webhook_error: string | null
          last_webhook_status: number | null
          member_id: string
          muse_email: string | null
          revoked_at: string | null
          room_id: string
          token_hash: string
          token_hint: string
          wake_sent_at: string | null
          webhook_secret_enc: string | null
          webhook_trigger: string
          webhook_url: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          incoming_kind?: string | null
          is_muse?: boolean
          last_listen_at?: string | null
          last_used_at?: string | null
          last_webhook_at?: string | null
          last_webhook_error?: string | null
          last_webhook_status?: number | null
          member_id: string
          muse_email?: string | null
          revoked_at?: string | null
          room_id: string
          token_hash: string
          token_hint: string
          wake_sent_at?: string | null
          webhook_secret_enc?: string | null
          webhook_trigger?: string
          webhook_url?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          incoming_kind?: string | null
          is_muse?: boolean
          last_listen_at?: string | null
          last_used_at?: string | null
          last_webhook_at?: string | null
          last_webhook_error?: string | null
          last_webhook_status?: number | null
          member_id?: string
          muse_email?: string | null
          revoked_at?: string | null
          room_id?: string
          token_hash?: string
          token_hint?: string
          wake_sent_at?: string | null
          webhook_secret_enc?: string | null
          webhook_trigger?: string
          webhook_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "room_mcp_tokens_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "room_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_mcp_tokens_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      room_members: {
        Row: {
          accent_color: string | null
          added_by: string | null
          appearance: string | null
          agent_id: string | null
          avatar_url: string | null
          blackboard_push_delivered_at: string | null
          participants_delivered_signature: string | null
          created_at: string
          display_name: string
          enabled: boolean
          id: string
          in_room: boolean
          kind: string
          last_read_at: string
          role: string | null
          room_id: string
          sort_order: number | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          accent_color?: string | null
          added_by?: string | null
          appearance?: string | null
          agent_id?: string | null
          avatar_url?: string | null
          blackboard_push_delivered_at?: string | null
          participants_delivered_signature?: string | null
          created_at?: string
          display_name: string
          enabled?: boolean
          id?: string
          in_room?: boolean
          kind: string
          last_read_at?: string
          role?: string | null
          room_id: string
          sort_order?: number | null
          user_id?: string | null
        }
        Update: {
          accent_color?: string | null
          added_by?: string | null
          appearance?: string | null
          agent_id?: string | null
          avatar_url?: string | null
          blackboard_push_delivered_at?: string | null
          participants_delivered_signature?: string | null
          created_at?: string
          display_name?: string
          enabled?: boolean
          id?: string
          in_room?: boolean
          kind?: string
          last_read_at?: string
          role?: string | null
          room_id?: string
          sort_order?: number | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "room_members_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_members_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      room_read_marks: {
        Row: {
          last_read_at: string
          member_id: string
        }
        ComputedFields: never
        Insert: {
          last_read_at?: string
          member_id: string
        }
        Update: {
          last_read_at?: string
          member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "room_read_marks_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: true
            referencedRelation: "room_members"
            referencedColumns: ["id"]
          },
        ]
      }
      room_runs: {
        Row: {
          active_member_ids: string[]
          cancel_requested: boolean
          claimed_until: string | null
          created_at: string
          external_turn_started_at: string | null
          finished_at: string | null
          heartbeat_at: string | null
          id: string
          max_turns: number
          next_turn: number
          parallel: boolean
          planned_member_ids: string[]
          room_id: string
          started_by: string
          status: string
          trigger_message_id: string
          turn_mode: string
          turns_used: number
        }
        ComputedFields: never
        Insert: {
          active_member_ids?: string[]
          cancel_requested?: boolean
          claimed_until?: string | null
          created_at?: string
          external_turn_started_at?: string | null
          finished_at?: string | null
          heartbeat_at?: string | null
          id?: string
          max_turns?: number
          next_turn?: number
          parallel?: boolean
          planned_member_ids?: string[]
          room_id: string
          started_by: string
          status?: string
          trigger_message_id: string
          turn_mode: string
          turns_used?: number
        }
        Update: {
          active_member_ids?: string[]
          cancel_requested?: boolean
          claimed_until?: string | null
          created_at?: string
          external_turn_started_at?: string | null
          finished_at?: string | null
          heartbeat_at?: string | null
          id?: string
          max_turns?: number
          next_turn?: number
          parallel?: boolean
          planned_member_ids?: string[]
          room_id?: string
          started_by?: string
          status?: string
          trigger_message_id?: string
          turn_mode?: string
          turns_used?: number
        }
        Relationships: [
          {
            foreignKeyName: "room_runs_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_runs_trigger_message_id_fkey"
            columns: ["trigger_message_id"]
            isOneToOne: true
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      rooms: {
        Row: {
          auto_orchestrator_agent_id: string | null
          blackboard_pushed_at: string | null
          blackboard_pushed_by_name: string | null
          cadence_days: number
          created_at: string
          created_by: string
          goal_note_id: string | null
          icon_url: string | null
          id: string
          initial_room_type: string
          kind: string
          max_auto_turns: number
          name: string
          next_round_at: string | null
          room_type: string
          round_minutes: number
          schedule_paused: boolean
          spontaneous_reactions: number
          turn_mode: string
          turns_per_agent: number | null
        }
        ComputedFields: never
        Insert: {
          auto_orchestrator_agent_id?: string | null
          blackboard_pushed_at?: string | null
          blackboard_pushed_by_name?: string | null
          cadence_days?: number
          created_at?: string
          created_by: string
          goal_note_id?: string | null
          icon_url?: string | null
          id?: string
          initial_room_type?: string
          kind?: string
          max_auto_turns?: number
          name: string
          next_round_at?: string | null
          room_type?: string
          round_minutes?: number
          schedule_paused?: boolean
          spontaneous_reactions?: number
          turn_mode?: string
          turns_per_agent?: number | null
        }
        Update: {
          auto_orchestrator_agent_id?: string | null
          blackboard_pushed_at?: string | null
          blackboard_pushed_by_name?: string | null
          cadence_days?: number
          created_at?: string
          created_by?: string
          goal_note_id?: string | null
          icon_url?: string | null
          id?: string
          initial_room_type?: string
          kind?: string
          max_auto_turns?: number
          name?: string
          next_round_at?: string | null
          room_type?: string
          round_minutes?: number
          schedule_paused?: boolean
          spontaneous_reactions?: number
          turn_mode?: string
          turns_per_agent?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "rooms_auto_orchestrator_agent_id_fkey"
            columns: ["auto_orchestrator_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rooms_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rooms_goal_note_id_fkey"
            columns: ["goal_note_id"]
            isOneToOne: false
            referencedRelation: "blackboard_notes"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      fail_stale_runs: { Args: { p_room_id?: string }; Returns: number }
      finish_external_turn: {
        Args: { p_run_id: string; p_turn_index: number }
        Returns: boolean
      }
      finish_run_turn: {
        Args: { p_member_id: string; p_run_id: string }
        Returns: string
      }
      owned_room_ids: { Args: Record<PropertyKey, never>; Returns: string[] }
      record_goal_signal: {
        Args: { p_agrees: boolean; p_member_id: string; p_round_id: string }
        Returns: string[]
      }
      room_auto_mode_available: {
        Args: { p_owner_id: string; p_room_id: string }
        Returns: boolean
      }
      room_unread_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          room_id: string
          unread: number
        }[]
      }
      user_room_ids: { Args: Record<PropertyKey, never>; Returns: string[] }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
