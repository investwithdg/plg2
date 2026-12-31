// receive-property: validates input, supports both zero-friction anonymous callers
// (Turnstile + visitor/IP UTC calendar-month caps) and signed-in callers,
// enforces free monthly caps (5/mo on SFR/FSBO/ROW + 1 Pro-tier sample)
// while active/trialing Pro & Elite subscribers are unlimited, dedupes recent requests,
// creates the property row, and dispatches process-property.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";
import { getCorsHeaders } from "../_shared/cors.ts";
import { resolvePlanTier } from "../_shared/planTier.ts";

const FREE_LIMIT = 5;
const FREE_PRO_TIER_LIMIT = 1;
const DEDUPE_WINDOW_SECONDS = 60;
const FREE_PROPERTY_TYPES = ["sfr", "fsbo", "row"];
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const propertyInputSchema = z
  .object({
    url: z.string().url().max(2048).optional(),
    address: z.string().trim().min(1).max(500).optional(),
    propertyType: z.string().trim().max(100).optional(),
    source: z.string().trim().max(100).optional(),
    anonymousId: z.string().trim().min(16).max(128).optional(),
    turnstileToken: z.string().trim().max(4096).optional(),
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

  function gateResponse(errorCode: string, userId: string | null) {
    if (errorCode === "pro_required") {
      return jsonResponse(
        {
          success: false,
          error: "pro_required",
          message: userId
            ? "Free accounts include 1 Pro-tier property sample per month. Start your 7-day free Pro trial for unlimited Pro-tier generations."
            : "Free tryout includes 1 Pro-tier property sample per month. Start your 7-day free Pro trial for unlimited Pro-tier generations.",
        },
        403,
      );
    }

    if (errorCode === "free_limit_exceeded") {
      return jsonResponse(
        {
          success: false,
          error: "free_limit_exceeded",
          message: `Free monthly limit reached (${FREE_LIMIT} per month). Start your 7-day free Pro trial for unlimited generations.`,
        },
        429,
      );
    }

    if (errorCode === "anonymous_id_required") {
      return jsonResponse(
        {
          success: false,
          error: "anonymous_id_required",
          message: "Anonymous usage identity is required. Refresh and try again.",
        },
        400,
      );
    }

    return usageCheckUnavailableResponse();
  }

  async function verifyAnonymousTurnstile(
    token: string | undefined,
    ipRaw: string,
  ): Promise<{ ok: true } | { ok: false; response: Response }> {
    const secret = Deno.env.get("TURNSTILE_SECRET_KEY");
    if (!secret) {
      log("missing_turnstile_secret");
      return {
        ok: false,
        response: jsonResponse(
          {
            success: false,
            error: "security_check_unavailable",
            message: "Security check unavailable. Please try again.",
          },
          503,
        ),
      };
    }

    if (!token) {
      return {
        ok: false,
        response: jsonResponse(
          {
            success: false,
            error: "turnstile_required",
            message: "Security check required. Please try again.",
          },
          400,
        ),
      };
    }

    const body = new URLSearchParams({ secret, response: token });
    if (ipRaw && ipRaw !== "unknown") body.set("remoteip", ipRaw);

    try {
      const res = await fetch(TURNSTILE_VERIFY_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });

      if (!res.ok) {
        log("turnstile_http_error", { status: res.status });
        return {
          ok: false,
          response: jsonResponse(
            {
              success: false,
              error: "security_check_unavailable",
              message: "Security check unavailable. Please try again.",
            },
            503,
          ),
        };
      }

      const result = await res.json();
      if (!result?.success) {
        log("turnstile_failed", { codes: result?.["error-codes"] });
        return {
          ok: false,
          response: jsonResponse(
            {
              success: false,
              error: "turnstile_failed",
              message: "Security check failed. Please try again.",
            },
            403,
          ),
        };
      }

      return { ok: true };
    } catch (error) {
      log("turnstile_verify_error", {
        error: error instanceof Error ? error.message : "Unknown",
      });
      return {
        ok: false,
        response: jsonResponse(
          {
            success: false,
            error: "security_check_unavailable",
            message: "Security check unavailable. Please try again.",
          },
          503,
        ),
      };
    }
  }

  return { jsonResponse, usageCheckUnavailableResponse, gateResponse, verifyAnonymousTurnstile };
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const { jsonResponse, usageCheckUnavailableResponse, gateResponse, verifyAnonymousTurnstile } =
    makeResponders(corsHeaders);

  let anonymousUsageKey: string | null = null;
  let anonymousUsageReserved = false;
  let proTierRequest = false;
  let supabase: ReturnType<typeof createClient> | null = null;

  async function refundReservedAnonymousUsage(reason: string) {
    if (!anonymousUsageReserved || !anonymousUsageKey || !supabase) return;
    anonymousUsageReserved = false;
    const { error: refundErr } = await supabase.rpc("refund_anonymous_generation", {
      p_anon_key: anonymousUsageKey,
      p_is_pro_tier: proTierRequest,
    });
    if (refundErr) {
      log("anonymous_usage_refund_error", { reason, error: refundErr.message });
    }
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonymousUsageSecret = Deno.env.get("ANON_USAGE_SECRET") || supabaseServiceKey;
    const db = createClient(supabaseUrl, supabaseServiceKey);
    supabase = db;

    // 1) Identify caller — supports trusted MCP internal callers, signed-in users,
    //    and zero-friction anonymous callers.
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
        const token = authHeader.replace("Bearer ", "").trim();
        if (token) {
          const { data: claimsData, error: claimsError } = await db.auth.getClaims(token);
          const sub = claimsData?.claims?.sub;
          // Only treat Bearer token as signed-in if claims.sub is a non-empty string
          // so anon-key bearer tokens sent when logged out never impersonate a user.
          if (!claimsError && typeof sub === "string" && sub.trim().length > 0) {
            userId = sub.trim();
          }
        }
      }
    }

    // Accept only the client IP supplied by the trusted ingress.
    const ipRaw = req.headers.get("cf-connecting-ip")?.trim() || "unknown";
    if (!userId && ipRaw === "unknown") return usageCheckUnavailableResponse();
    const userAgentRaw = req.headers.get("user-agent") || "unknown";
    const ipHash = await hmacSha256(`ip:${ipRaw}`, anonymousUsageSecret);
    const userAgentHash = await hmacSha256(`ua:${userAgentRaw}`, anonymousUsageSecret);
    const networkKey = await hmacSha256(`network:${ipRaw}|${userAgentRaw}`, anonymousUsageSecret);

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
    proTierRequest = isProTierPropertyType(requestedType);

    // Aligned UTC calendar-month boundary shared across anonymous & signed-in caps.
    const now = new Date();
    const monthBucket = now.toISOString().slice(0, 7);
    const monthStartIso = `${monthBucket}-01T00:00:00.000Z`;

    if (!userId) {
      if (!validatedInput.anonymousId) {
        return gateResponse("anonymous_id_required", null);
      }

      const turnstileResult = await verifyAnonymousTurnstile(
        validatedInput.turnstileToken,
        ipRaw,
      );
      if (!turnstileResult.ok) return turnstileResult.response;

      anonymousUsageKey = await hmacSha256(
        `anon-key:v2:${monthBucket}:${validatedInput.anonymousId}`,
        anonymousUsageSecret,
      );
    }

    // 2) Subscription check for signed-in callers. Active or trialing Pro / Elite users are unlimited.
    let plan: ReturnType<typeof resolvePlanTier> = "free";
    let hasProPlan = false;
    if (userId) {
      const { data: subs, error: subErr } = await db
        .from("subscriptions")
        .select("plan, status")
        .eq("user_id", userId)
        .in("status", ["active", "trialing"]);

      if (subErr) {
        log("subscription_lookup_error", { userId, error: subErr.message });
        return usageCheckUnavailableResponse();
      }

      plan = resolvePlanTier(subs);
      hasProPlan = plan === "pro" || plan === "elite";
    }

    // 3) Idempotency: same (caller, address|url) within window returns existing propertyId.
    //    Bypassed when regenerate === true so callers can regenerate freely.
    const isRegenerate = validatedInput.regenerate === true;
    const dedupeKey = await sha256(
      [
        userId ?? `anon:${anonymousUsageKey}`,
        (validatedInput.url || validatedInput.address || "").toLowerCase().trim(),
      ].join("|"),
    );
    if (userId && !isRegenerate) {
      const sinceDedupe = new Date(Date.now() - DEDUPE_WINDOW_SECONDS * 1000).toISOString();
      const { data: dedupeMatch } = await db
        .from("properties")
        .select("id, status")
        .eq("dedupe_key", dedupeKey)
        .eq("user_id", userId)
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

    // 4) Server-side free monthly caps (UTC calendar month, excluding error rows).
    if (!hasProPlan) {
      if (!userId) {
        if (!anonymousUsageKey || !validatedInput.anonymousId) {
          return gateResponse("anonymous_id_required", null);
        }

        // Defense-in-depth IP cap against cookie clearing.
        if (ipRaw !== "unknown") {
          if (proTierRequest) {
            const { count: ipProTierCount, error: ipProTierErr } = await db
              .from("properties")
              .select("id", { count: "exact", head: true })
              .not("property_type", "in", `(${FREE_PROPERTY_TYPES.join(",")})`)
              .eq("ip_hash", ipHash)
            .is("user_id", null)
              .neq("status", "error")
              .gte("created_at", monthStartIso);

            if (ipProTierErr) {
              log("ip_pro_tier_count_error", { error: ipProTierErr.message });
              return usageCheckUnavailableResponse();
            }

            if ((ipProTierCount ?? 0) >= FREE_PRO_TIER_LIMIT) {
              log("anonymous_ip_pro_tier_exceeded", {
                requestedType,
                ipProTierCount,
              });
              return gateResponse("pro_required", null);
            }
          }

          const { count: ipCount, error: ipCountErr } = await db
            .from("properties")
            .select("id", { count: "exact", head: true })
            .eq("ip_hash", ipHash)
            .is("user_id", null)
            .neq("status", "error")
            .gte("created_at", monthStartIso);

          if (ipCountErr) {
            log("ip_cap_count_error", { error: ipCountErr.message });
            return usageCheckUnavailableResponse();
          }

          if ((ipCount ?? 0) >= FREE_LIMIT) {
            log("anonymous_ip_cap_exceeded", { ipCount });
            return gateResponse("free_limit_exceeded", null);
          }
        }

        const anonCookieHash = await hmacSha256(
          `anon-cookie:${validatedInput.anonymousId}`,
          anonymousUsageSecret,
        );

        const { data: reservation, error: reservationErr } = await db
          .rpc("reserve_anonymous_generation", {
            p_anon_key: anonymousUsageKey,
            p_anon_cookie_hash: anonCookieHash,
            p_ip_hash: ipHash,
            p_user_agent_hash: userAgentHash,
            p_network_key: networkKey,
            p_is_pro_tier: proTierRequest,
            p_total_limit: FREE_LIMIT,
            p_pro_tier_limit: FREE_PRO_TIER_LIMIT,
          })
          .single();

        if (reservationErr) {
          log("anonymous_usage_reservation_error", {
            error: reservationErr.message,
          });
          return usageCheckUnavailableResponse();
        }

        const allowed = (reservation as { allowed?: boolean } | null)?.allowed;
        const errorCode = (reservation as { error_code?: string } | null)?.error_code;

        if (!allowed) {
          log("anonymous_usage_blocked", {
            errorCode,
            proTierRequest,
            anonKeyPrefix: anonymousUsageKey.slice(0, 8),
          });
          return gateResponse(errorCode || "usage_check_unavailable", null);
        }

        anonymousUsageReserved = true;
      } else {
        if (proTierRequest) {
          const { count: proTierCount, error: proTierCountErr } = await db
            .from("properties")
            .select("id", { count: "exact", head: true })
            .not("property_type", "in", `(${FREE_PROPERTY_TYPES.join(",")})`)
            .eq("user_id", userId)
            .neq("status", "error")
            .gte("created_at", monthStartIso);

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
            return gateResponse("pro_required", userId);
          }
        }

        const { count, error: countErr } = await db
          .from("properties")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId)
          .neq("status", "error")
          .gte("created_at", monthStartIso);

        if (countErr) {
          log("cap_count_error", { error: countErr.message });
          return usageCheckUnavailableResponse();
        }

        if ((count ?? 0) >= FREE_LIMIT) {
          log("free_user_cap_exceeded", { userId, count });
          return gateResponse("free_limit_exceeded", userId);
        }
      }
    }

    const guestToken = userId ? undefined : crypto.randomUUID();
    const { data: property, error: insertError } = await db
      .from("properties")
      .insert({
        address: validatedInput.address || validatedInput.url || "Unknown",
        property_type: requestedType,
        user_id: userId,
        source: validatedInput.source || "generator",
        source_url: validatedInput.url || null,
        status: "processing",
        enrichment_step: "started",
        dedupe_key: userId ? dedupeKey : null,
        ip_hash: ipHash,
        guest_digest: guestToken ? await sha256(guestToken) : null,
      })
      .select()
      .single();

    if (insertError) {
      log("insert_error", { error: insertError.message });
      await refundReservedAnonymousUsage("insert_error");
      if (insertError.message.includes("guest_limit_exceeded")) return gateResponse("free_limit_exceeded", null);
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
      anonymous: !userId,
      plan,
    });

    // 6) Dispatch processing — capture invoke failures so the row doesn't get stuck
    db.functions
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
          await refundReservedAnonymousUsage("invoke_failed");
          await db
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
      })
      .catch(async (err) => {
        const message = err instanceof Error ? err.message : "Unknown dispatch error";
        log("invoke_rejected", { propertyId: property.id, error: message });
        await refundReservedAnonymousUsage("invoke_rejected");
        await db
          .from("properties")
          .update({
            status: "error",
            enrichment_step: `dispatch failed: ${message.slice(0, 180)}`,
            failed_step: "dispatch",
          })
          .eq("id", property.id);
      });

    return jsonResponse(
      {
        success: true,
        propertyId: property.id,
        guestToken,
        message: "Property processing started",
      },
      200,
    );
  } catch (error) {
    log("unhandled_error", {
      error: error instanceof Error ? error.message : "Unknown",
    });

    await refundReservedAnonymousUsage("unhandled_error");

    return jsonResponse(
      {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      },
      500,
    );
  }
});
