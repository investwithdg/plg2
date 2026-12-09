import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { encryptProviderKey, maskProviderKey } from "../_shared/byokCrypto.ts";
import { resolvePlanTier } from "../_shared/planTier.ts";

type Provider = "openai" | "perplexity" | "google_maps";
const VALID_PROVIDERS: Provider[] = ["openai", "perplexity", "google_maps"];
const REQUIRED_PROVIDERS: Provider[] = ["openai", "perplexity"];

function json(body: unknown, status: number, corsHeaders: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function log(step: string, data?: Record<string, unknown>) {
  console.log(JSON.stringify({ fn: "manage-provider-keys", step, ...data, t: new Date().toISOString() }));
}

async function validateProviderKey(provider: Provider, apiKey: string): Promise<{ valid: boolean; error?: string }> {
  try {
    if (provider === "openai") {
      const res = await fetch("https://api.openai.com/v1/models", {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (res.ok) return { valid: true };
      if (res.status === 401) return { valid: false, error: "Invalid OpenAI API key." };
      if (res.status === 403) return { valid: false, error: "OpenAI key lacks required permissions." };
      return { valid: false, error: `OpenAI returned ${res.status}.` };
    }
    if (provider === "perplexity") {
      const res = await fetch("https://api.perplexity.ai/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: "sonar", messages: [{ role: "user", content: "1" }], max_tokens: 1 }),
      });
      if (res.ok || res.status === 200) return { valid: true };
      if (res.status === 401) return { valid: false, error: "Invalid Perplexity API key." };
      if (res.status === 403) return { valid: false, error: "Perplexity key lacks required permissions." };
      return { valid: false, error: `Perplexity returned ${res.status}.` };
    }
    if (provider === "google_maps") {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=test&key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url);
      if (!res.ok) return { valid: false, error: `Google Maps returned ${res.status}.` };
      const data = await res.json();
      if (data.status === "REQUEST_DENIED") return { valid: false, error: "Google Maps key denied. Enable Geocoding API." };
      if (data.status === "OK" || data.status === "ZERO_RESULTS") return { valid: true };
      return { valid: false, error: `Google Maps status: ${data.status}.` };
    }
    return { valid: false, error: "Unknown provider." };
  } catch (err) {
    return { valid: false, error: `Validation error: ${err instanceof Error ? err.message : "unknown"}` };
  }
}

function providerKeysTable(supabase: ReturnType<typeof createClient>) {
  return supabase.from("user_provider_keys" as never) as any;
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  try {
    const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401, corsHeaders);
    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims(token);
    if (claimsError || !claimsData?.claims) return json({ error: "unauthorized" }, 401, corsHeaders);
    const userId = claimsData.claims.sub as string;

    // Pro/Elite gate
    const { data: subRows } = await supabase
      .from("subscriptions")
      .select("plan, status")
      .eq("user_id", userId);
    const plan = resolvePlanTier(subRows);
    if (plan !== "pro" && plan !== "elite") {
      return json({ error: "forbidden_plan", message: "BYOK requires a Pro or Elite plan." }, 403, corsHeaders);
    }

    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "";

    switch (action) {
      case "list": {
        const { data, error } = await providerKeysTable(supabase)
          .select("provider, key_hint, is_valid, last_verified_at, enabled")
          .eq("user_id", userId);
        if (error) throw error;
        return json({ keys: data ?? [] }, 200, corsHeaders);
      }

      case "upsert": {
        const provider = body.provider as Provider;
        const rawKey = typeof body.key === "string" ? body.key.trim() : "";
        if (!VALID_PROVIDERS.includes(provider)) return json({ error: "invalid_provider" }, 400, corsHeaders);
        if (!rawKey) return json({ error: "key_required" }, 400, corsHeaders);

        log("validate_start", { userId, provider });
        const validation = await validateProviderKey(provider, rawKey);
        if (!validation.valid) return json({ error: "invalid_key", message: validation.error }, 422, corsHeaders);

        const { ciphertext, iv } = await encryptProviderKey(rawKey, userId, provider);
        const keyHint = maskProviderKey(rawKey);
        const now = new Date().toISOString();

        // Reset enabled to false on key update — user must re-enable after changing a key
        const { error: upsertErr } = await providerKeysTable(supabase).upsert(
          { user_id: userId, provider, ciphertext, iv, key_hint: keyHint, is_valid: true, last_verified_at: now, enabled: false, updated_at: now },
          { onConflict: "user_id,provider" },
        );
        if (upsertErr) throw upsertErr;

        // Disable BYOK if an existing enabled key was replaced (re-enable required after update)
        await providerKeysTable(supabase)
          .update({ enabled: false, updated_at: now })
          .eq("user_id", userId)
          .neq("provider", provider);

        log("upsert_ok", { userId, provider });
        return json({ ok: true, key_hint: keyHint }, 200, corsHeaders);
      }

      case "toggle": {
        const enable = body.enable === true;
        if (enable) {
          const { data: keyRows, error: fetchErr } = await providerKeysTable(supabase)
            .select("provider, is_valid")
            .eq("user_id", userId)
            .in("provider", REQUIRED_PROVIDERS);
          if (fetchErr) throw fetchErr;
          for (const p of REQUIRED_PROVIDERS) {
            const row = (keyRows ?? []).find((r: any) => r.provider === p);
            if (!row?.is_valid) {
              return json({
                error: "missing_required_key",
                message: `A valid ${p === "openai" ? "OpenAI" : "Perplexity"} key is required to enable BYOK.`,
              }, 422, corsHeaders);
            }
          }
        }
        const { error: updateErr } = await providerKeysTable(supabase)
          .update({ enabled: enable, updated_at: new Date().toISOString() })
          .eq("user_id", userId);
        if (updateErr) throw updateErr;
        log("toggle_ok", { userId, enable });
        return json({ ok: true, enabled: enable }, 200, corsHeaders);
      }

      case "delete": {
        const provider = body.provider as Provider;
        if (!VALID_PROVIDERS.includes(provider)) return json({ error: "invalid_provider" }, 400, corsHeaders);
        // Deleting a required key disables BYOK across all keys for this user
        if (REQUIRED_PROVIDERS.includes(provider)) {
          await providerKeysTable(supabase)
            .update({ enabled: false, updated_at: new Date().toISOString() })
            .eq("user_id", userId);
        }
        const { error: deleteErr } = await providerKeysTable(supabase)
          .delete()
          .eq("user_id", userId)
          .eq("provider", provider);
        if (deleteErr) throw deleteErr;
        log("delete_ok", { userId, provider });
        return json({ ok: true }, 200, corsHeaders);
      }

      default:
        return json({ error: "unknown_action" }, 400, corsHeaders);
    }
  } catch (err) {
    log("error", { error: err instanceof Error ? err.message : String(err) });
    return json({ error: err instanceof Error ? err.message : "Internal error" }, 500, corsHeaders);
  }
});
