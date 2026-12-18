/**
 * Global switch for database mode.
 * Set to false so the application connects permanently to live Firebase Firestore
 * with IndexedDB delta caching and sharded radar_bundles enabled.
 */
export const USE_LOCAL_DB_ONLY = false;

export function isLocalDbOnlyMode(): boolean {
  return USE_LOCAL_DB_ONLY;
}
