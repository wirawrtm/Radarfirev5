/**
 * Global switch for local-first database mode (using local_firestore_db.json via /api/local-db/*)
 * so the application operates completely offline from Firebase without consuming Firestore quota.
 */
export const USE_LOCAL_DB_ONLY = true;

export function isLocalDbOnlyMode(): boolean {
  return USE_LOCAL_DB_ONLY;
}
