import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { RetroButton, RetroInput, RetroWindow } from "@/components/retro";
import { Link } from "@tanstack/react-router";
import { toast as sonnerToast } from "sonner";
import type { PlanTier } from "@/hooks/usePlanTier";

type Provider = "openai" | "perplexity" | "google_maps";

const PROVIDERS: { id: Provider; label: string; required: boolean; placeholder: string }[] = [
  { id: "openai", label: "OpenAI", required: true, placeholder: "sk-..." },
  { id: "perplexity", label: "Perplexity", required: true, placeholder: "pplx-..." },
  { id: "google_maps", label: "Google Maps", required: false, placeholder: "AIza..." },
];

interface ProviderKeyStatus {
  provider: Provider;
  key_hint: string;
  is_valid: boolean;
  last_verified_at: string | null;
  enabled: boolean;
}

interface ProviderKeysPanelProps {
  plan: PlanTier;
  userId: string;
}

export default function ProviderKeysPanel({ plan }: ProviderKeysPanelProps) {
  const isEligible = plan === "pro" || plan === "elite";

  const [keys, setKeys] = useState<ProviderKeyStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [byokEnabled, setByokEnabled] = useState(false);
  const [inputs, setInputs] = useState<Record<Provider, string>>({ openai: "", perplexity: "", google_maps: "" });
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState<Record<string, boolean>>({});
  const [toggling, setToggling] = useState(false);

  const keyMap = Object.fromEntries(keys.map((k) => [k.provider, k])) as Partial<Record<Provider, ProviderKeyStatus>>;
  const canEnable = keyMap.openai?.is_valid === true && keyMap.perplexity?.is_valid === true;

  const loadKeys = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("manage-provider-keys", {
        body: { action: "list" },
      });
      if (error) throw error;
      const rows: ProviderKeyStatus[] = data?.keys ?? [];
      setKeys(rows);
      setByokEnabled(rows.some((r) => r.enabled));
    } catch (err) {
      console.error("Failed to load provider keys:", err);
      sonnerToast.error("Failed to load provider keys");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isEligible) loadKeys();
  }, [isEligible]);

  const handleSave = async (provider: Provider) => {
    const rawKey = inputs[provider].trim();
    if (!rawKey) return;
    setSaving((s) => ({ ...s, [provider]: true }));
    try {
      const { data, error } = await supabase.functions.invoke("manage-provider-keys", {
        body: { action: "upsert", provider, key: rawKey },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.message ?? data.error);
      setInputs((i) => ({ ...i, [provider]: "" }));
      sonnerToast.success(`${PROVIDERS.find((p) => p.id === provider)?.label} key saved and validated.`);
      await loadKeys();
    } catch (err: any) {
      sonnerToast.error(err?.message ?? "Failed to save key");
    } finally {
      setSaving((s) => ({ ...s, [provider]: false }));
    }
  };

  const handleDelete = async (provider: Provider) => {
    setDeleting((s) => ({ ...s, [provider]: true }));
    try {
      const { data, error } = await supabase.functions.invoke("manage-provider-keys", {
        body: { action: "delete", provider },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.message ?? data.error);
      sonnerToast.success(`${PROVIDERS.find((p) => p.id === provider)?.label} key removed.`);
      await loadKeys();
    } catch (err: any) {
      sonnerToast.error(err?.message ?? "Failed to delete key");
    } finally {
      setDeleting((s) => ({ ...s, [provider]: false }));
    }
  };

  const handleToggle = async (enable: boolean) => {
    setToggling(true);
    try {
      const { data, error } = await supabase.functions.invoke("manage-provider-keys", {
        body: { action: "toggle", enable },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.message ?? data.error);
      setByokEnabled(enable);
      sonnerToast.success(enable ? "BYOK enabled — your keys will be used for new listings." : "BYOK disabled.");
      await loadKeys();
    } catch (err: any) {
      sonnerToast.error(err?.message ?? "Failed to toggle BYOK");
    } finally {
      setToggling(false);
    }
  };

  if (!isEligible) {
    return (
      <RetroWindow title="Bring Your Own AI Keys (BYOK)" showControls={false} className="w-full">
        <div className="win95-inset bg-[var(--win95-gray)] text-black p-4 space-y-3">
          <p className="text-win95-12 font-bold">Supply your own OpenAI &amp; Perplexity API keys</p>
          <p className="text-win95-11 text-slate-700">
            BYOK lets you use your own AI provider keys so costs flow to your accounts instead of PLG's
            shared pool. Available on Pro and Elite plans.
          </p>
          <Link to="/pricing">
            <RetroButton variant="primary">Upgrade to Pro</RetroButton>
          </Link>
        </div>
      </RetroWindow>
    );
  }

  return (
    <RetroWindow title="Bring Your Own AI Keys (BYOK)" showControls={false} className="w-full">
      <div className="win95-inset bg-[var(--win95-gray)] text-black p-4 space-y-4">
        <p className="text-win95-11 text-slate-700">
          Supply your own OpenAI and Perplexity keys and PLG will use them for every generation.
          If a key fails, PLG automatically retries with platform keys so your listing always completes.
        </p>

        {loading ? (
          <p className="text-win95-11 text-muted-foreground">Loading...</p>
        ) : (
          <div className="space-y-3">
            {PROVIDERS.map((p) => {
              const saved = keyMap[p.id];
              const isSaving = !!saving[p.id];
              const isDeleting = !!deleting[p.id];
              return (
                <div key={p.id} className="win95-raised p-3 bg-card space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-win95-12 font-bold">
                      {p.label}
                      {p.required && <span className="text-red-700 ml-1">*</span>}
                    </span>
                    {saved ? (
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 win95-raised ${
                            saved.is_valid ? "text-green-800 bg-green-100" : "text-red-800 bg-red-100"
                          }`}
                        >
                          {saved.is_valid ? "VALID" : "INVALID"}
                        </span>
                        <span className="text-win95-11 font-mono text-slate-600">{saved.key_hint}</span>
                        <RetroButton
                          onClick={() => handleDelete(p.id)}
                          disabled={isDeleting}
                          className="text-[10px] px-2 py-0.5"
                        >
                          {isDeleting ? "..." : "Remove"}
                        </RetroButton>
                      </div>
                    ) : (
                      <span className="text-[10px] font-bold text-slate-500 win95-raised px-2 py-0.5">NOT SET</span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <RetroInput
                      type="password"
                      value={inputs[p.id]}
                      onChange={(e) => setInputs((i) => ({ ...i, [p.id]: e.target.value }))}
                      placeholder={saved ? `Update ${p.label} key...` : p.placeholder}
                      className="flex-1 text-win95-11"
                      onKeyDown={(e) => e.key === "Enter" && handleSave(p.id)}
                    />
                    <RetroButton
                      onClick={() => handleSave(p.id)}
                      disabled={isSaving || !inputs[p.id].trim()}
                    >
                      {isSaving ? "Saving..." : "Save & Validate"}
                    </RetroButton>
                  </div>
                </div>
              );
            })}

            <div className="border-t border-[var(--win95-gray-dark)] pt-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-win95-12 font-bold">
                  BYOK Status:{" "}
                  <span className={byokEnabled ? "text-green-800" : "text-slate-600"}>
                    {byokEnabled ? "Enabled" : "Disabled"}
                  </span>
                </p>
                {!canEnable && !byokEnabled && (
                  <p className="text-[10px] text-slate-600 mt-0.5">
                    Add valid OpenAI and Perplexity keys to enable.
                  </p>
                )}
              </div>
              <div className="flex gap-2">
                {byokEnabled ? (
                  <RetroButton onClick={() => handleToggle(false)} disabled={toggling}>
                    {toggling ? "..." : "Disable BYOK"}
                  </RetroButton>
                ) : (
                  <RetroButton
                    variant="primary"
                    onClick={() => handleToggle(true)}
                    disabled={toggling || !canEnable}
                  >
                    {toggling ? "..." : "Enable BYOK"}
                  </RetroButton>
                )}
              </div>
            </div>

            <p className="text-[10px] text-slate-500">
              * Required to enable BYOK. Google Maps is optional. Keys are encrypted at rest and never
              returned to the browser. If your key returns an auth error mid-generation, PLG
              automatically retries with platform keys.
            </p>
          </div>
        )}
      </div>
    </RetroWindow>
  );
}
