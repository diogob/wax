export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  api: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      claim_username: { Args: { name: string }; Returns: string };
      health: { Args: never; Returns: string };
      ignored_senders: {
        Args: never;
        Returns: Database["api"]["CompositeTypes"]["ignored_sender"][];
        SetofOptions: {
          from: "*";
          to: "ignored_sender";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      inbox: {
        Args: never;
        Returns: Database["api"]["CompositeTypes"]["inbox_message"][];
        SetofOptions: {
          from: "*";
          to: "inbox_message";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      mark_read: { Args: { id: string }; Returns: undefined };
      message: {
        Args: { id: string };
        Returns: Database["api"]["CompositeTypes"]["message"];
        SetofOptions: {
          from: "*";
          to: "message";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      my_username: { Args: never; Returns: string };
      outbox: {
        Args: never;
        Returns: Database["api"]["CompositeTypes"]["outbox_message"][];
        SetofOptions: {
          from: "*";
          to: "outbox_message";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      profile: {
        Args: { username: string };
        Returns: Database["api"]["CompositeTypes"]["profile"];
        SetofOptions: {
          from: "*";
          to: "profile";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      remove_github_proof: { Args: { id: string }; Returns: undefined };
      search: {
        Args: { query: string };
        Returns: Database["api"]["CompositeTypes"]["search_result"][];
        SetofOptions: {
          from: "*";
          to: "search_result";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      set_sender_status: {
        Args: {
          status: Database["api"]["Enums"]["sender_status"];
          username: string;
        };
        Returns: undefined;
      };
      unread_count: { Args: never; Returns: number };
    };
    Enums: {
      sender_status: "new" | "accepted" | "ignored";
    };
    CompositeTypes: {
      ignored_sender: {
        username: string | null;
        ignored_at: string | null;
      };
      inbox_message: {
        id: string | null;
        sender: string | null;
        sender_fingerprint: string | null;
        sent_at: string | null;
        status: Database["api"]["Enums"]["sender_status"] | null;
        unread: boolean | null;
      };
      message: {
        id: string | null;
        sender: string | null;
        sender_fingerprint: string | null;
        recipient: string | null;
        recipient_fingerprint: string | null;
        sent_at: string | null;
        signed: string | null;
      };
      outbox_message: {
        id: string | null;
        recipient: string | null;
        recipient_fingerprint: string | null;
        sent_at: string | null;
      };
      profile: {
        username: string | null;
        keys: Database["api"]["CompositeTypes"]["profile_key"][] | null;
        proofs: Database["api"]["CompositeTypes"]["profile_proof"][] | null;
      };
      profile_key: {
        fingerprint: string | null;
        published_at: string | null;
        replaced_by: string | null;
        revoked_at: string | null;
      };
      profile_proof: {
        id: string | null;
        github: string | null;
        gist_id: string | null;
        fingerprint: string | null;
        verified_at: string | null;
        stale: boolean | null;
      };
      search_result: {
        username: string | null;
        fingerprint: string | null;
        published_at: string | null;
        github: string[] | null;
      };
    };
  };
  service: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      add_github_proof: {
        Args: {
          fingerprint: string;
          gist_id: string;
          github: string;
          signed: string;
          user_id: string;
          username: string;
        };
        Returns: string;
      };
      correspondents: {
        Args: { recipient: string; sender_id: string };
        Returns: {
          recipient: string;
          recipient_fingerprint: string;
          recipient_public_key: string;
          sender: string;
          sender_fingerprint: string;
          sender_public_key: string;
        }[];
      };
      create_key_challenge: {
        Args: { fingerprint: string; user_id: string };
        Returns: {
          expires_at: string;
          nonce: string;
          username: string;
        }[];
      };
      current_key: {
        Args: { user_id: string };
        Returns: {
          fingerprint: string;
          nonce: string;
          public_key: string;
          replaced_public_key: string;
        }[];
      };
      delete_account: {
        Args: { user_id: string; username: string };
        Returns: string[];
      };
      message_notified: { Args: { id: string }; Returns: undefined };
      own_key: {
        Args: { fingerprint: string; user_id: string };
        Returns: {
          fingerprint: string;
          public_key: string;
        }[];
      };
      publish_key: {
        Args: {
          fingerprint: string;
          nonce: string;
          public_key: string;
          replaces?: string;
          user_id: string;
          username: string;
        };
        Returns: string;
      };
      revoke_key: {
        Args: { fingerprint: string; revocation: string; user_id: string };
        Returns: string;
      };
      signer: {
        Args: { user_id: string };
        Returns: {
          fingerprint: string;
          public_key: string;
          username: string;
        }[];
      };
      store_message: {
        Args: {
          id: string;
          recipient: string;
          recipient_fingerprint: string;
          sender_fingerprint: string;
          sender_id: string;
          sent: string;
          signed: string;
          username: string;
        };
        Returns: {
          email: string;
          notify: boolean;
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  } ? keyof (
      & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
      & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"]
    )
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
} ? (
    & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"]
  )[TableName] extends {
    Row: infer R;
  } ? R
  : never
  : DefaultSchemaTableNameOrOptions extends keyof (
    & DefaultSchema["Tables"]
    & DefaultSchema["Views"]
  ) ? (
      & DefaultSchema["Tables"]
      & DefaultSchema["Views"]
    )[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R;
    } ? R
    : never
  : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  } ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends
    {
      Insert: infer I;
    } ? I
  : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I;
    } ? I
    : never
  : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  } ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends
    {
      Update: infer U;
    } ? U
  : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U;
    } ? U
    : never
  : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  } ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
} ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  } ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
} ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][
    CompositeTypeName
  ]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never;

export const Constants = {
  api: {
    Enums: {
      sender_status: ["new", "accepted", "ignored"],
    },
  },
  service: {
    Enums: {},
  },
} as const;
