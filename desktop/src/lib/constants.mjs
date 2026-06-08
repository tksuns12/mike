// Shared constants for the Mike desktop shell (local single-user mode).

// Fixed synthetic user the whole app runs as. Seeded into auth.users at
// provision time; the backend returns this in LOCAL_MODE instead of verifying
// a GoTrue token. Most tables store user_id as free-form text, so this string
// flows through everywhere.
export const LOCAL_USER_ID = "00000000-0000-4000-8000-000000000001";
export const LOCAL_USER_EMAIL = "local@mike.localhost";

export const DB_NAME = "mike";
export const PG_SUPERUSER = "postgres";
export const LOOPBACK = "127.0.0.1";

// Storage bucket name (MinIO). Matches the backend's R2_BUCKET_NAME default.
export const STORAGE_BUCKET = "mike";

// Fixed loopback ports baked into the frontend build (NEXT_PUBLIC_*). The
// browser only ever talks to these two origins; all other service ports are
// chosen dynamically. Chosen high/uncommon to avoid conflicts; the
// single-instance lock prevents a stale Mike from holding them.
export const FIXED_API_PORT = 47821; // Express backend  → NEXT_PUBLIC_API_BASE_URL
export const FIXED_REST_PROXY_PORT = 47822; // rest-proxy → NEXT_PUBLIC_SUPABASE_URL
