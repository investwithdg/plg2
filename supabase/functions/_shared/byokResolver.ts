// Resolves decrypted BYOK provider keys for a user from the user_provider_keys table.
// BYOK_ENCRYPTION_KEY must be configured; if it is absent this returns inactive silently
// so a missing secret never breaks a generation.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { decryptProviderKey } from "./byokCrypto.ts";

export interface ByokKeys {
  openai: string | null;
  perplexity: string | null;
  active: boolean;
}

export async function resolveByokKeys(
  supabase: ReturnType<typeof createClient>,
  userId: string,
): Promise<ByokKeys> {
  if (!Deno.env.get("BYOK_ENCRYPTION_KEY")) return { openai: null, perplexity: null, active: false };
  try {
    const { data, error } = await (supabase.from("user_provider_keys" as never) as any)
      .select("provider, ciphertext, iv")
      .eq("user_id", userId)
      .in("provider", ["openai", "perplexity"])
      .eq("enabled", true)
      .eq("is_valid", true);

    if (error || !data?.length) return { openai: null, perplexity: null, active: false };

    let openai: string | null = null;
    let perplexity: string | null = null;
    for (const row of data) {
      const plaintext = await decryptProviderKey(row.ciphertext, row.iv, userId, row.provider);
      if (row.provider === "openai") openai = plaintext;
      if (row.provider === "perplexity") perplexity = plaintext;
    }
    return { openai, perplexity, active: !!(openai && perplexity) };
  } catch {
    return { openai: null, perplexity: null, active: false };
  }
}
