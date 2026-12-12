import { initializeApp, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from "firebase/auth";
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  doc,
  getDocFromServer,
  type Firestore,
} from "firebase/firestore";
import firebaseConfig from "./firebaseConfig";
import { isLocalDbOnlyMode } from "./localMode";

const LOCAL_ONLY = isLocalDbOnlyMode();

const app: FirebaseApp | null = LOCAL_ONLY ? null : initializeApp(firebaseConfig);
const customDatabaseId =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== "(default)"
    ? firebaseConfig.firestoreDatabaseId
    : undefined;

/**
 * Use memoryLocalCache() in the Firestore SDK to prevent Firebase Web SDK v12
 * IndexedDB / multi-tab lease corruption (INTERNAL ASSERTION FAILED ID: b815 / 90f9).
 * Persistent offline & delta caching is handled cleanly by src/utils/firestoreLocalCache.ts.
 */
function createFirestoreClient(firebaseApp: FirebaseApp): Firestore {
  try {
    return customDatabaseId
      ? initializeFirestore(
          firebaseApp,
          {
            localCache: memoryLocalCache(),
            experimentalAutoDetectLongPolling: true,
          },
          customDatabaseId,
        )
      : initializeFirestore(firebaseApp, {
          localCache: memoryLocalCache(),
          experimentalAutoDetectLongPolling: true,
        });
  } catch {
    return customDatabaseId
      ? getFirestore(firebaseApp, customDatabaseId)
      : getFirestore(firebaseApp);
  }
}

export const db: Firestore = LOCAL_ONLY || !app
  ? (null as unknown as Firestore)
  : createFirestoreClient(app);
export const auth: Auth = LOCAL_ONLY || !app
  ? (null as unknown as Auth)
  : getAuth(app);
export const googleProvider: GoogleAuthProvider = LOCAL_ONLY
  ? (null as unknown as GoogleAuthProvider)
  : (() => {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      return provider;
    })();

export const BOOTSTRAPPED_ADMIN_EMAIL = "villatama11@gmail.com";
export const BOOTSTRAPPED_ADMIN_EMAILS = [
  "villatama11@gmail.com",
  "vilab2325@gmail.com",
  "wirabatik@gmail.com",
] as const;

export function isBootstrappedAdminEmail(email?: string | null): boolean {
  const normalized = String(email || "").trim().toLowerCase();
  return (BOOTSTRAPPED_ADMIN_EMAILS as readonly string[]).includes(normalized);
}

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export const FIRESTORE_RULES_ALERT_EVENT = "radar:firestore-rules-alert";

export interface FirestoreRulesAlertDetail {
  operationType: OperationType;
  path: string | null;
  message: string;
  timestamp: number;
}

const QUOTA_COOLDOWN_MS = 5 * 60 * 1000;
let quotaCooldownUntilMs = 0;

export function markFirestoreQuotaExceeded(): void {
  quotaCooldownUntilMs = Date.now() + QUOTA_COOLDOWN_MS;
}

export function clearFirestoreQuotaCooldown(): void {
  quotaCooldownUntilMs = 0;
}

export function isFirestoreQuotaCooldownActive(): boolean {
  return quotaCooldownUntilMs > Date.now();
}

export function isFirestorePermissionError(error: unknown): boolean {
  const code = String((error as any)?.code || "").toLowerCase();
  const msg = String((error as any)?.message || error || "").toLowerCase();
  return (
    code.includes("permission-denied") ||
    msg.includes("permission-denied") ||
    msg.includes("missing or insufficient permissions") ||
    msg.includes("insufficient")
  );
}

export function isFirestoreQuotaError(error: unknown): boolean {
  const code = String((error as any)?.code || "").toLowerCase();
  const msg = String((error as any)?.message || error || "").toLowerCase();
  return (
    code.includes("resource-exhausted") ||
    msg.includes("quota exceeded") ||
    msg.includes("resource_exhausted") ||
    msg.includes("resource-exhausted") ||
    msg.includes("http 429")
  );
}

export function notifyFirestoreRulesAlert(detail: Omit<FirestoreRulesAlertDetail, "timestamp">): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent<FirestoreRulesAlertDetail>(FIRESTORE_RULES_ALERT_EVENT, {
        detail: {
          ...detail,
          timestamp: Date.now(),
        },
      }),
    );
  } catch {
    // ignore event dispatch failures
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const message = error instanceof Error ? error.message : String(error);
  const isQuota = isFirestoreQuotaError(error);
  if (isQuota) {
    markFirestoreQuotaExceeded();
  } else if (isFirestorePermissionError(error)) {
    notifyFirestoreRulesAlert({
      operationType,
      path,
      message,
    });
  }
  const errInfo: FirestoreErrorInfo = {
    error: message,
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  if (isQuota) {
    console.warn("Firestore Quota Warning:", errInfo.path || operationType, message);
  } else {
    console.error("Firestore Error: ", JSON.stringify(errInfo));
  }
  const thrown = new Error(JSON.stringify(errInfo));
  if (isQuota) {
    (thrown as any).code = "resource-exhausted";
  }
  throw thrown;
}

async function probeFirestoreRestReachable(): Promise<boolean> {
  if (isLocalDbOnlyMode()) {
    return true;
  }
  if (isFirestoreQuotaCooldownActive()) {
    return true;
  }
  try {
    const dbId = firebaseConfig.firestoreDatabaseId || "(default)";
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/access_rules?pageSize=1`;
    const headers: Record<string, string> = {};
    const current = auth?.currentUser;
    if (current) {
      try {
        const token = await current.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch {
        // continue without auth header for public connectivity probe
      }
    }
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = setTimeout(() => controller?.abort(), 6000);
    try {
      const res = await fetch(url, { headers, signal: controller?.signal });
      if (res.status === 429) {
        markFirestoreQuotaExceeded();
      }
      // 200 OK, 403 Permission Denied, or 429 Quota Exceeded confirms Firestore backend is reachable
      return res.ok || res.status === 403 || res.status === 429;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

export async function testConnection(): Promise<boolean> {
  if (isLocalDbOnlyMode()) {
    return true;
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return false;
  }
  if (isFirestoreQuotaCooldownActive()) {
    return true;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      getDocFromServer(doc(db, "test", "connection")),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("the client is offline (timeout)")), 8000);
      }),
    ]);
    return true;
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markFirestoreQuotaExceeded();
      return true;
    }
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (
      msg.includes("the client is offline") ||
      msg.includes("timeout") ||
      msg.includes("unavailable") ||
      msg.includes("network")
    ) {
      return await probeFirestoreRestReachable();
    }
    // Permission denied on /test/connection still confirms Firestore backend is reachable
    return true;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function signInWithGooglePopup(): Promise<User> {
  if (isLocalDbOnlyMode()) {
    return {
      uid: "local-admin",
      email: BOOTSTRAPPED_ADMIN_EMAIL,
      emailVerified: true,
      displayName: "Local Admin",
      isAnonymous: false,
      providerData: [],
    } as unknown as User;
  }
  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;
  if (!user.emailVerified || !isBootstrappedAdminEmail(user.email)) {
    await signOut(auth);
    throw new Error(
      `Akses ditolak untuk ${user.email || "akun ini"}. Login admin hanya untuk ${BOOTSTRAPPED_ADMIN_EMAILS.join(" atau ")}.`,
    );
  }
  return user;
}

export async function signOutFirebase(): Promise<void> {
  if (isLocalDbOnlyMode()) return;
  await signOut(auth);
}
