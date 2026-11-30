// Mints a short-lived ephemeral token for Gemini Live API (BidiGenerateContentConstrained).
// Keeps GEMINI_API_KEY strictly on the server; never exposes permanent keys to the Android APK.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const LIVE_MODEL = "models/gemini-2.5-flash-native-audio-preview-12-2025";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SUPABASE_KEY = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    // Prefer user's stored Gemini provider key if configured, else server GEMINI_API_KEY
    let geminiKey = Deno.env.get("GEMINI_API_KEY") ?? "";
    const { data: pref } = await admin
      .from("preferences")
      .select("value")
      .eq("user_id", userData.user.id)
      .eq("key", "ai_providers_config")
      .maybeSingle();
    const userGeminiKey = (pref?.value as any)?.providers?.gemini?.apiKey;
    if (typeof userGeminiKey === "string" && userGeminiKey.trim().length > 0) {
      geminiKey = userGeminiKey.trim();
    }

    if (!geminiKey) {
      return new Response(JSON.stringify({ error: "GEMINI_API_KEY not configured on backend" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(Date.now() + 2 * 60 * 1000).toISOString();

    const tokenResp = await fetch(
      `https://generativelanguage.googleapis.com/v1alpha/auth_tokens?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uses: 1,
          expireTime,
          newSessionExpireTime,
        }),
      }
    );

    const tokenJson = await tokenResp.json();
    if (!tokenResp.ok || !tokenJson?.name) {
      return new Response(
        JSON.stringify({ error: tokenJson?.error?.message ?? "Failed to mint ephemeral token" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        token: tokenJson.name,
        model: LIVE_MODEL,
        expiresAt: expireTime,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e: any) {
    return new Response(JSON.stringify({ error: e?.message ?? "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
