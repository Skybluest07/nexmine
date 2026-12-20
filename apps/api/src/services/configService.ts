import { DEFAULT_CONFIG } from "@novamine/shared";
import { supabaseAdmin } from "../lib/supabase.js";

let cache: { data: Record<string, any>; expiresAt: number } | null = null;
const TTL_MS = 10_000;

export async function getPlatformConfig(): Promise<Record<string, any>> {
  const now = Date.now();
  if (cache && cache.expiresAt > now) {
    return cache.data;
  }
  const merged: Record<string, any> = { ...DEFAULT_CONFIG };
  try {
    const { data } = await supabaseAdmin.from("app_config").select("key, value");
    for (const row of data ?? []) {
      merged[row.key] = row.value;
    }
  } catch {
    // Fall back to defaults on transient read failure
  }
  cache = { data: merged, expiresAt: now + TTL_MS };
  return merged;
}

export function invalidateConfigCache() {
  cache = null;
}

export async function setPlatformConfigValues(
  updates: Record<string, any>,
  adminId?: string
) {
  const now = new Date().toISOString();
  const rows = Object.entries(updates).map(([key, value]) => ({
    key,
    value,
    updated_at: now,
    updated_by: adminId ?? null,
  }));
  if (rows.length > 0) {
    const { error } = await supabaseAdmin.from("app_config").upsert(rows);
    if (error) throw error;
  }
  invalidateConfigCache();
  return getPlatformConfig();
}
