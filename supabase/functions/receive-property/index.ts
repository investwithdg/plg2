// receive-property: validates input, requires authentication (email/data capture),
// enforces signed-in free-tier monthly caps (5/mo on SFR/FSBO/ROW + 1 Pro-tier sample)
// while active/trialing Pro & Elite subscribers are unlimited, dedupes recent requests,
// creates the property row, and dispatches process-property.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";
import { getCorsHeaders } from "../_shared/cors.ts";
import { resolvePlanTier } from "../_shared/planTier.ts";

const FREE_LIMIT = 5;
const FREE_WINDOW_DAYS = 30;
const FREE_PRO_TIER_LIMIT = 1;
const DEDUPE_WINDOW_SECONDS = 60;
const FREE_PROPERTY_TYPES = ["sfr", "fsbo", "row"];

const propertyInputSchema = z
  .object({
    url: z.string().url().max(2048).optional(),
    address: z.string().trim().min(1).max(500).optional(),
    propertyType: z.string().trim().max(100).optional(),
    source: z.string().trim().max(100).optional(),
    regenerate: z.boolean().optional(),
  })
  .refine((d) => d.url || d.address, {
    message: "Either 'url' or 'address' must be provided",
  });

function normalizePropertyType(value?: string): string {
  const type = (value || "sfr").toLowerCase().trim();
  if (type === "luxury") return "lux";
  return type;
}

function isProTierPropertyType(type: string): boolean {
  return !FREE_PROPERTY_TYPES.includes(type);
}

async function sha256(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmacSha256(input: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(input));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function log(step: string, data?: Record<string, unknown>) {
  console.log(
    JSON.stringify({
      fn: "receive-property",
      step,
      ...data,
      t: new Date().toISOString(),
    }),
  );
}

// Response helpers are built fresh per-request so corsHeaders (computed from
// that request's Origin) never leaks across concurrent requests sharing this isolate.
function makeResponders(corsHeaders: Record<string, string>) {
  function jsonResponse(body: Record<string, unknown>, status: number) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  function usageCheckUnavailableResponse() {
    return jsonResponse(
      {
        success: false,
        error: "usage_check_unavailable",
        message: "Usage limit verification is temporarily unavailable. Please try again.",
      },
      503,
    );
  }

  function gateResponse(errorCode: "pro_required" | "free_limit_exceeded") {
    if (errorCode === "pro_required") {
      return jsonResponse(
        {
          success: false,
          error: "pro_required",
          message:
            "Free accounts include 1 Pro-tier property generation per month. Start your 7-day free Pro trial for unlimited Pro-tier generations.",
        },
        403,
      );
    }

    return jsonResponse(
      {
        success: false,
        error: "free_limit_exceeded",
        message: `Free monthly limit reached (${FREE_LIMIT} per ${FREE_WINDOW_DAYS} days). Start your 7-day free Pro trial for unlimited generations.`,
      },
      429,
    );
  }

  return { jsonResponse, usageCheckUnavailableResponse, gateResponse };
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const { jsonResponse, usageCheckUnavailableResponse, gateResponse } =
    makeResponders(corsHeaders);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonymousUsageSecret = Deno.env.get("ANON_USAGE_SECRET") || supabaseServiceKey;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // 1) Identify caller — free sign-in is required (no anonymous generation).
    let userId: string | null = null;

    // Trusted internal caller: the mcp/ edge function has ALREADY authenticated and
    // plan-gated this request before ever reaching us.
    const mcpInternalSecret = req.headers.get("x-mcp-internal-secret");
    const expectedMcpSecret = Deno.env.get("MCP_INTERNAL_SECRET");
    const mcpUserId = req.headers.get("x-mcp-user-id");
    if (
      mcpInternalSecret &&
      expectedMcpSecret &&
      mcpInternalSecret === expectedMcpSecret &&
      mcpUserId
    ) {
      userId = mcpUserId;
    } else {
      const authHeader = req.headers.get("Authorization");
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.replace("Bearer ", "");
        const { data: claimsData, error: claimsError } = await supabase.auth.getClaims(token);
        if (!claimsError && claimsData?.claims) userId = claimsData.claims.sub as string;
      }
    }

    if (!userId) {
      return jsonResponse(
        {
          success: false,
          error: "auth_required",
          message:
            "Create a free account (no card required) for 5 free monthly generations.",
        },
        401,
      );
    }

    const ipRaw =
      req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      req.headers.get("cf-connecting-ip") ||
      "unknown";
    const ipHash = await hmacSha256(`ip:${ipRaw}`, anonymousUsageSecret);

    const rawBody = await req.json();
    const parsed = propertyInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonResponse(
        {
          success: false,
          error: "Invalid input",
          details: parsed.error.errors,
        },
        400,
      );
    }
    const validatedInput = parsed.data;
    const requestedType = normalizePropertyType(validatedInput.propertyType);
    const proTierRequest = isProTierPropertyType(requestedType);

    // 2) Subscription check. Active or trialing Pro / Elite users are unlimited.
    const { data: subs, error: subErr } = await supabase
      .from("subscriptions")
      .select("plan, status")
      .eq("user_id", userId)
      .in("status", ["active", "trialing"]);

    if (subErr) {
      log("subscription_lookup_error", { userId, error: subErr.message });
      return usageCheckUnavailableResponse();
    }

    const plan = resolvePlanTier(subs);
    const hasProPlan = plan === "pro" || plan === "elite";

    // 3) Server-side free-account monthly caps (30-day rolling window, excluding error rows).
    if (!hasProPlan) {
      const sinceWindow = new Date(Date.now() - FREE_WINDOW_DAYS * 86400_000).toISOString();

      if (proTierRequest) {
        const { count: proTierCount, error: proTierCountErr } = await supabase
          .from("properties")
          .select("id", { count: "exact", head: true })
          .not("property_type", "in", `(${FREE_PROPERTY_TYPES.join(",")})`)
          .eq("user_id", userId)
          .neq("status", "error")
          .gte("created_at", sinceWindow);

        if (proTierCountErr) {
          log("pro_tier_count_error", { error: proTierCountErr.message });
          return usageCheckUnavailableResponse();
        }

        if ((proTierCount ?? 0) >= FREE_PRO_TIER_LIMIT) {
          log("free_user_pro_tier_exceeded", {
            userId,
            requestedType,
            proTierCount,
          });
          return gateResponse("pro_required");
        }
      }

      const { count, error: countErr } = await supabase
        .from("properties")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .neq("status", "error")
        .gte("created_at", sinceWindow);

      if (countErr) {
        log("cap_count_error", { error: countErr.message });
        return usageCheckUnavailableResponse();
      }

      if ((count ?? 0) >= FREE_LIMIT) {
        log("free_user_cap_exceeded", { userId, count });
        return gateResponse("free_limit_exceeded");
      }
    }

    // 4) Idempotency: same (caller, address|url) within window returns existing propertyId.
    //    Bypassed when regenerate === true so users can regenerate freely.
    const isRegenerate = validatedInput.regenerate === true;
    const dedupeKey = await sha256(
      [
        userId,
        (validatedInput.url || validatedInput.address || "").toLowerCase().trim(),
      ].join("|"),
    );
    if (!isRegenerate) {
      const sinceDedupe = new Date(Date.now() - DEDUPE_WINDOW_SECONDS * 1000).toISOString();
      const { data: dedupeMatch } = await supabase
        .from("properties")
        .select("id, status")
        .eq("dedupe_key", dedupeKey)
        .gte("created_at", sinceDedupe)
        .order("created_at", { ascending: false })
        .limit(1);
      if (dedupeMatch && dedupeMatch.length > 0) {
        log("dedupe_hit", { propertyId: dedupeMatch[0].id });
        return jsonResponse(
          {
            success: true,
            propertyId: dedupeMatch[0].id,
            message: "Existing in-flight generation reused",
            deduped: true,
          },
          200,
        );
      }
    } else {
      log("dedupe_bypass_regenerate");
    }

    // 5) Create property row
    const { data: property, error: insertError } = await supabase
      .from("properties")
      .insert({
        address: validatedInput.address || validatedInput.url || "Unknown",
        property_type: requestedType,
        user_id: userId,
        source: validatedInput.source || "generator",
        source_url: validatedInput.url || null,
        status: "processing",
        enrichment_step: "started",
        dedupe_key: dedupeKey,
        ip_hash: ipHash,
      })
      .select()
      .single();

    if (insertError) {
      log("insert_error", { error: insertError.message });
      return jsonResponse(
        {
          success: false,
          error: "Failed to create property record",
          details: insertError.message,
        },
        500,
      );
    }

    log("property_created", {
      propertyId: property.id,
      userId,
      plan,
    });

    // 6) Dispatch processing — capture invoke failures so the row doesn't get stuck
    supabase.functions
      .invoke("process-property", {
        body: { propertyId: property.id },
        headers: { "x-internal-secret": Deno.env.get("PROCESS_PROPERTY_SECRET") ?? "" },
      })
      .then(async ({ error }) => {
        if (error) {
          log("invoke_failed", {
            propertyId: property.id,
            error: error.message,
          });
          await supabase
            .from("properties")
            .update({
              status: "error",
              enrichment_step: `dispatch failed: ${error.message?.slice(0, 180)}`,
              failed_step: "dispatch",
            })
            .eq("id", property.id);
        } else {
          log("invoke_ok", { propertyId: property.id });
        }
      });

    return jsonResponse(
      {
        success: true,
        propertyId: property.id,
        message: "Property processing started",
      },
      200,
    );
  } catch (error) {
    log("unhandled_error", {
      error: error instanceof Error ? error.message : "Unknown",
    });

    return jsonResponse(
      {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      },
      500,
    );
  }
});
