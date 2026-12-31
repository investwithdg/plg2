import type { User } from "@supabase/supabase-js";

/** Returns a friendly display name for greetings, falling back to email handle. */
export function formatDisplayName(user: Pick<User, "email" | "user_metadata"> | null): string {
  if (!user) return "";
  const fullName =
    typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name.trim() : "";
  if (fullName) return fullName;

  const firstName =
    typeof user.user_metadata?.name === "string" ? user.user_metadata.name.trim() : "";
  if (firstName) return firstName;

  const emailPrefix = user.email?.split("@")[0]?.trim() || "";
  return emailPrefix || "Member";
}
