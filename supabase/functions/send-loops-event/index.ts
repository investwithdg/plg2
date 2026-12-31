import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verifiedEvent } from "./event.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

function log(step: string, data?: Record<string, unknown>) {
  console.log(
    JSON.stringify({ fn: "send-loops-event", step, ...data, t: new Date().toISOString() }),
  );
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const loopsKey = Deno.env.get("LOOPS_API_KEY");
  if (!loopsKey) {
    log("no_loops_key");
    return new Response(JSON.stringify({ ok: false }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // Require a valid user JWT — the anon key is public and cannot be used as auth
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    log("unauthorized_no_jwt");
    return new Response(JSON.stringify({ ok: false }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const token = authHeader.replace("Bearer ", "");
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims(token);
  if (claimsError || !claimsData?.claims?.sub) {
    log("unauthorized_bad_jwt");
    return new Response(JSON.stringify({ ok: false }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const callerEmail = claimsData.claims.email as string | undefined;

  try {
    const raw = await req.json().catch(() => ({}));
    const event = verifiedEvent(raw, callerEmail);
    if (!event.ok) {
      log("rejected_event", { status: event.status });
      return new Response(JSON.stringify({ ok: false }), {
        status: event.status,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const { eventName } = event.payload;
    log("firing_event", { eventName });

    const res = await fetch("https://app.loops.so/api/v1/events/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${loopsKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(event.payload),
    });

    if (!res.ok) {
      log("event_failed", { status: res.status });
    } else {
      log("event_sent", { eventName });
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    log("error", { error: String(err) });
    return new Response(JSON.stringify({ ok: false }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
