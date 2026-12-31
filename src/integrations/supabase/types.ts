export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  public: {
    Tables: {
      anonymous_usage: {
        Row: {
          anon_cookie_hash: string;
          anon_key: string;
          first_seen_at: string;
          ip_hash: string;
          last_generation_at: string | null;
          last_seen_at: string;
          network_key: string;
          pro_tier_generations: number;
          total_generations: number;
          user_agent_hash: string;
        };
        ComputedFields: never;
        Insert: {
          anon_cookie_hash: string;
          anon_key: string;
          first_seen_at?: string;
          ip_hash: string;
          last_generation_at?: string | null;
          last_seen_at?: string;
          network_key: string;
          pro_tier_generations?: number;
          total_generations?: number;
          user_agent_hash: string;
        };
        Update: {
          anon_cookie_hash?: string;
          anon_key?: string;
          first_seen_at?: string;
          ip_hash?: string;
          last_generation_at?: string | null;
          last_seen_at?: string;
          network_key?: string;
          pro_tier_generations?: number;
          total_generations?: number;
          user_agent_hash?: string;
        };
        Relationships: [];
      };
      api_keys: {
        Row: {
          created_at: string;
          id: string;
          key_hash: string;
          key_prefix: string;
          last_used_at: string | null;
          name: string | null;
          revoked_at: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          key_hash: string;
          key_prefix: string;
          last_used_at?: string | null;
          name?: string | null;
          revoked_at?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          key_hash?: string;
          key_prefix?: string;
          last_used_at?: string | null;
          name?: string | null;
          revoked_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      brand_profiles: {
        Row: {
          banned_words: string[];
          created_at: string;
          id: string;
          signature: string | null;
          tone: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          banned_words?: string[];
          created_at?: string;
          id?: string;
          signature?: string | null;
          tone?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          banned_words?: string[];
          created_at?: string;
          id?: string;
          signature?: string | null;
          tone?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      compliance_checks: {
        Row: {
          board: string;
          checked_at: string;
          copy_generation_id: string | null;
          id: string;
          passed: boolean;
          violations: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          board?: string;
          checked_at?: string;
          copy_generation_id?: string | null;
          id?: string;
          passed: boolean;
          violations?: NonNullable<Json>;
        };
        Update: {
          board?: string;
          checked_at?: string;
          copy_generation_id?: string | null;
          id?: string;
          passed?: boolean;
          violations?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: "compliance_checks_copy_generation_id_fkey";
            columns: ["copy_generation_id"];
            isOneToOne: false;
            referencedRelation: "copy_generations";
            referencedColumns: ["id"];
          },
        ];
      };
      copy_generations: {
        Row: {
          batch_id: string | null;
          content: string;
          copy_type: string;
          created_at: string;
          fha_compliance_check: boolean;
          generation_latency_ms: number | null;
          generation_number: number | null;
          id: string;
          language: string;
          model_used: string | null;
          property_id: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          batch_id?: string | null;
          content: string;
          copy_type: string;
          created_at?: string;
          fha_compliance_check?: boolean;
          generation_latency_ms?: number | null;
          generation_number?: number | null;
          id?: string;
          language?: string;
          model_used?: string | null;
          property_id: string;
          user_id?: string | null;
        };
        Update: {
          batch_id?: string | null;
          content?: string;
          copy_type?: string;
          created_at?: string;
          fha_compliance_check?: boolean;
          generation_latency_ms?: number | null;
          generation_number?: number | null;
          id?: string;
          language?: string;
          model_used?: string | null;
          property_id?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "copy_generations_property_id_fkey";
            columns: ["property_id"];
            isOneToOne: false;
            referencedRelation: "properties";
            referencedColumns: ["id"];
          },
        ];
      };
      elite_waitlist: {
        Row: {
          created_at: string;
          email: string;
          id: string;
          name: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          email: string;
          id?: string;
          name?: string | null;
        };
        Update: {
          created_at?: string;
          email?: string;
          id?: string;
          name?: string | null;
        };
        Relationships: [];
      };
      enrichment_cache: {
        Row: {
          cache_key: string;
          created_at: string;
          enrichment_data: NonNullable<Json>;
          id: string;
          perplexity_raw: Json | null;
        };
        ComputedFields: never;
        Insert: {
          cache_key: string;
          created_at?: string;
          enrichment_data?: NonNullable<Json>;
          id?: string;
          perplexity_raw?: Json | null;
        };
        Update: {
          cache_key?: string;
          created_at?: string;
          enrichment_data?: NonNullable<Json>;
          id?: string;
          perplexity_raw?: Json | null;
        };
        Relationships: [];
      };
      enrichments: {
        Row: {
          created_at: string;
          enrichment_latency_ms: number | null;
          enrichment_model_version: string | null;
          id: string;
          key_sources: Json | null;
          market_overview: string | null;
          median_home_value: number | null;
          nearby_amenities: Json | null;
          perplexity_raw_response: Json | null;
          property_id: string;
          schools: Json | null;
          transit_options: Json | null;
          walkability_score: number | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          enrichment_latency_ms?: number | null;
          enrichment_model_version?: string | null;
          id?: string;
          key_sources?: Json | null;
          market_overview?: string | null;
          median_home_value?: number | null;
          nearby_amenities?: Json | null;
          perplexity_raw_response?: Json | null;
          property_id: string;
          schools?: Json | null;
          transit_options?: Json | null;
          walkability_score?: number | null;
        };
        Update: {
          created_at?: string;
          enrichment_latency_ms?: number | null;
          enrichment_model_version?: string | null;
          id?: string;
          key_sources?: Json | null;
          market_overview?: string | null;
          median_home_value?: number | null;
          nearby_amenities?: Json | null;
          perplexity_raw_response?: Json | null;
          property_id?: string;
          schools?: Json | null;
          transit_options?: Json | null;
          walkability_score?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "enrichments_property_id_fkey";
            columns: ["property_id"];
            isOneToOne: false;
            referencedRelation: "properties";
            referencedColumns: ["id"];
          },
        ];
      };
      generation_costs: {
        Row: {
          copy_cost_usd: number | null;
          copy_input_tokens: number | null;
          copy_output_tokens: number | null;
          created_at: string;
          enrichment_cost_usd: number | null;
          enrichment_input_tokens: number | null;
          enrichment_output_tokens: number | null;
          extraction_cost_usd: number | null;
          extraction_input_tokens: number | null;
          extraction_output_tokens: number | null;
          id: string;
          key_source: string | null;
          photo_analysis_cost_usd: number | null;
          photo_analysis_input_tokens: number | null;
          photo_analysis_model_version: string | null;
          photo_analysis_output_tokens: number | null;
          property_id: string;
          total_cost_usd: number | null;
          total_input_tokens: number | null;
          total_output_tokens: number | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          copy_cost_usd?: number | null;
          copy_input_tokens?: number | null;
          copy_output_tokens?: number | null;
          created_at?: string;
          enrichment_cost_usd?: number | null;
          enrichment_input_tokens?: number | null;
          enrichment_output_tokens?: number | null;
          extraction_cost_usd?: number | null;
          extraction_input_tokens?: number | null;
          extraction_output_tokens?: number | null;
          id?: string;
          key_source?: string | null;
          photo_analysis_cost_usd?: number | null;
          photo_analysis_input_tokens?: number | null;
          photo_analysis_model_version?: string | null;
          photo_analysis_output_tokens?: number | null;
          property_id: string;
          total_cost_usd?: never;
          total_input_tokens?: never;
          total_output_tokens?: never;
          user_id?: string | null;
        };
        Update: {
          copy_cost_usd?: number | null;
          copy_input_tokens?: number | null;
          copy_output_tokens?: number | null;
          created_at?: string;
          enrichment_cost_usd?: number | null;
          enrichment_input_tokens?: number | null;
          enrichment_output_tokens?: number | null;
          extraction_cost_usd?: number | null;
          extraction_input_tokens?: number | null;
          extraction_output_tokens?: number | null;
          id?: string;
          key_source?: string | null;
          photo_analysis_cost_usd?: number | null;
          photo_analysis_input_tokens?: number | null;
          photo_analysis_model_version?: string | null;
          photo_analysis_output_tokens?: number | null;
          property_id?: string;
          total_cost_usd?: never;
          total_input_tokens?: never;
          total_output_tokens?: never;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "generation_costs_property_id_fkey";
            columns: ["property_id"];
            isOneToOne: false;
            referencedRelation: "properties";
            referencedColumns: ["id"];
          },
        ];
      };
      listing_outcomes: {
        Row: {
          copy_generation_id: string | null;
          created_at: string;
          days_on_market: number | null;
          event_type: string;
          id: string;
          metadata: NonNullable<Json>;
          property_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          copy_generation_id?: string | null;
          created_at?: string;
          days_on_market?: number | null;
          event_type: string;
          id?: string;
          metadata?: NonNullable<Json>;
          property_id?: string | null;
        };
        Update: {
          copy_generation_id?: string | null;
          created_at?: string;
          days_on_market?: number | null;
          event_type?: string;
          id?: string;
          metadata?: NonNullable<Json>;
          property_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "listing_outcomes_copy_generation_id_fkey";
            columns: ["copy_generation_id"];
            isOneToOne: false;
            referencedRelation: "copy_generations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "listing_outcomes_property_id_fkey";
            columns: ["property_id"];
            isOneToOne: false;
            referencedRelation: "properties";
            referencedColumns: ["id"];
          },
        ];
      };
      mcp_tool_calls: {
        Row: {
          created_at: string;
          id: string;
          tool: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          tool: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          tool?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      mls_rules: {
        Row: {
          active: boolean;
          board: string;
          created_at: string;
          guidance: string | null;
          id: string;
          pattern: string;
          rule_type: string;
          severity: string;
          updated_at: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          board?: string;
          created_at?: string;
          guidance?: string | null;
          id?: string;
          pattern: string;
          rule_type?: string;
          severity?: string;
          updated_at?: string;
          version?: number;
        };
        Update: {
          active?: boolean;
          board?: string;
          created_at?: string;
          guidance?: string | null;
          id?: string;
          pattern?: string;
          rule_type?: string;
          severity?: string;
          updated_at?: string;
          version?: number;
        };
        Relationships: [];
      };
      oauth_access_tokens: {
        Row: {
          client_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          revoked_at: string | null;
          scope: string | null;
          token_hash: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          client_id: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          revoked_at?: string | null;
          scope?: string | null;
          token_hash: string;
          user_id: string;
        };
        Update: {
          client_id?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          revoked_at?: string | null;
          scope?: string | null;
          token_hash?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "oauth_access_tokens_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "oauth_clients";
            referencedColumns: ["client_id"];
          },
        ];
      };
      oauth_authorization_codes: {
        Row: {
          client_id: string;
          code_challenge: string;
          code_challenge_method: string;
          code_hash: string;
          created_at: string;
          expires_at: string;
          id: string;
          redirect_uri: string;
          resource: string | null;
          scope: string | null;
          used_at: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          client_id: string;
          code_challenge: string;
          code_challenge_method?: string;
          code_hash: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          redirect_uri: string;
          resource?: string | null;
          scope?: string | null;
          used_at?: string | null;
          user_id: string;
        };
        Update: {
          client_id?: string;
          code_challenge?: string;
          code_challenge_method?: string;
          code_hash?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          redirect_uri?: string;
          resource?: string | null;
          scope?: string | null;
          used_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "oauth_authorization_codes_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "oauth_clients";
            referencedColumns: ["client_id"];
          },
        ];
      };
      oauth_clients: {
        Row: {
          client_id: string;
          client_name: string | null;
          client_secret_hash: string | null;
          created_at: string;
          grant_types: NonNullable<Json>;
          metadata: NonNullable<Json>;
          redirect_uris: NonNullable<Json>;
          response_types: NonNullable<Json>;
          scope: string | null;
          token_endpoint_auth_method: string;
        };
        ComputedFields: never;
        Insert: {
          client_id?: string;
          client_name?: string | null;
          client_secret_hash?: string | null;
          created_at?: string;
          grant_types?: NonNullable<Json>;
          metadata?: NonNullable<Json>;
          redirect_uris: NonNullable<Json>;
          response_types?: NonNullable<Json>;
          scope?: string | null;
          token_endpoint_auth_method?: string;
        };
        Update: {
          client_id?: string;
          client_name?: string | null;
          client_secret_hash?: string | null;
          created_at?: string;
          grant_types?: NonNullable<Json>;
          metadata?: NonNullable<Json>;
          redirect_uris?: NonNullable<Json>;
          response_types?: NonNullable<Json>;
          scope?: string | null;
          token_endpoint_auth_method?: string;
        };
        Relationships: [];
      };
      properties: {
        Row: {
          address: string;
          baths: number | null;
          beds: number | null;
          byok_fallback: boolean | null;
          created_at: string;
          dedupe_key: string | null;
          enrichment_step: string | null;
          existing_listing_raw: string | null;
          extraction_latency_ms: number | null;
          extraction_model_version: string | null;
          extraction_status: string | null;
          failed_step: string | null;
          fha_categories: Json | null;
          fha_compliance_score: number | null;
          fha_compliant_listing_parts: string | null;
          fha_violations: Json | null;
          id: string;
          ip_hash: string | null;
          is_public: boolean;
          listing_agent: string | null;
          listing_office: string | null;
          mls_number: string | null;
          perplexity_extract_raw: Json | null;
          price: number | null;
          property_type: string | null;
          secondary_language: string | null;
          source: string | null;
          source_url: string | null;
          sqft: number | null;
          status: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          address: string;
          baths?: number | null;
          beds?: number | null;
          byok_fallback?: boolean | null;
          created_at?: string;
          dedupe_key?: string | null;
          enrichment_step?: string | null;
          existing_listing_raw?: string | null;
          extraction_latency_ms?: number | null;
          extraction_model_version?: string | null;
          extraction_status?: string | null;
          failed_step?: string | null;
          fha_categories?: Json | null;
          fha_compliance_score?: number | null;
          fha_compliant_listing_parts?: string | null;
          fha_violations?: Json | null;
          id?: string;
          ip_hash?: string | null;
          is_public?: boolean;
          listing_agent?: string | null;
          listing_office?: string | null;
          mls_number?: string | null;
          perplexity_extract_raw?: Json | null;
          price?: number | null;
          property_type?: string | null;
          secondary_language?: string | null;
          source?: string | null;
          source_url?: string | null;
          sqft?: number | null;
          status?: string;
          user_id?: string | null;
        };
        Update: {
          address?: string;
          baths?: number | null;
          beds?: number | null;
          byok_fallback?: boolean | null;
          created_at?: string;
          dedupe_key?: string | null;
          enrichment_step?: string | null;
          existing_listing_raw?: string | null;
          extraction_latency_ms?: number | null;
          extraction_model_version?: string | null;
          extraction_status?: string | null;
          failed_step?: string | null;
          fha_categories?: Json | null;
          fha_compliance_score?: number | null;
          fha_compliant_listing_parts?: string | null;
          fha_violations?: Json | null;
          id?: string;
          ip_hash?: string | null;
          is_public?: boolean;
          listing_agent?: string | null;
          listing_office?: string | null;
          mls_number?: string | null;
          perplexity_extract_raw?: Json | null;
          price?: number | null;
          property_type?: string | null;
          secondary_language?: string | null;
          source?: string | null;
          source_url?: string | null;
          sqft?: number | null;
          status?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      property_photos: {
        Row: {
          analysis: Json | null;
          created_at: string;
          error_message: string | null;
          id: string;
          property_id: string;
          status: string;
          storage_path: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          analysis?: Json | null;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          property_id: string;
          status?: string;
          storage_path: string;
          user_id: string;
        };
        Update: {
          analysis?: Json | null;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          property_id?: string;
          status?: string;
          storage_path?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "property_photos_property_id_fkey";
            columns: ["property_id"];
            isOneToOne: false;
            referencedRelation: "properties";
            referencedColumns: ["id"];
          },
        ];
      };
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean;
          created_at: string;
          current_period_end: string | null;
          current_period_start: string | null;
          id: string;
          plan: string;
          status: string;
          stripe_customer_id: string;
          stripe_subscription_id: string;
          trial_end: string | null;
          trial_start: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          current_period_start?: string | null;
          id?: string;
          plan?: string;
          status?: string;
          stripe_customer_id: string;
          stripe_subscription_id: string;
          trial_end?: string | null;
          trial_start?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          current_period_start?: string | null;
          id?: string;
          plan?: string;
          status?: string;
          stripe_customer_id?: string;
          stripe_subscription_id?: string;
          trial_end?: string | null;
          trial_start?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      user_provider_keys: {
        Row: {
          ciphertext: string;
          created_at: string;
          enabled: boolean;
          id: string;
          is_valid: boolean;
          iv: string;
          key_hint: string;
          last_verified_at: string | null;
          provider: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          ciphertext: string;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          is_valid?: boolean;
          iv: string;
          key_hint: string;
          last_verified_at?: string | null;
          provider: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          ciphertext?: string;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          is_valid?: boolean;
          iv?: string;
          key_hint?: string;
          last_verified_at?: string | null;
          provider?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      published_listings: {
        Row: Pick<
          Database["public"]["Tables"]["properties"]["Row"],
          | "id"
          | "address"
          | "property_type"
          | "created_at"
          | "beds"
          | "baths"
          | "price"
          | "mls_number"
          | "status"
        >;
        Relationships: [];
      };
      published_copy: {
        Row: Pick<
          Database["public"]["Tables"]["copy_generations"]["Row"],
          "property_id" | "copy_type" | "content"
        >;
        Relationships: [];
      };
    };
    Functions: {
      guest_result: { Args: { listing: string; token: string }; Returns: Json };
      refund_anonymous_generation: {
        Args: { p_anon_key: string; p_is_pro_tier: boolean };
        Returns: undefined;
      };
      reserve_anonymous_generation: {
        Args: {
          p_anon_cookie_hash: string;
          p_anon_key: string;
          p_ip_hash: string;
          p_is_pro_tier: boolean;
          p_network_key: string;
          p_pro_tier_limit?: number;
          p_total_limit?: number;
          p_user_agent_hash: string;
        };
        Returns: {
          allowed: boolean;
          error_code: string;
          pro_tier_generations: number;
          total_generations: number;
        }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
