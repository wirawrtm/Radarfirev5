import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { AdvantaLogo } from "./AdvantaLogo";
import { DEFAULT_ACCESS_RULES } from "./utils/constants";
import { cleanForMatch } from "./utils/formatters";
import { getResolvedRole } from "./utils/hierarchy";
import { Login } from "./components/auth/Login";
import Dashboard from "./components/Dashboard";
import { useFirebase } from "./contexts/FirebaseContext";
import {
  clearLoginActivityThrottle,
  fetchEmployeesOnlyFirestore,
  getLocalDateKey,
  recordUserLoginActivity,
  touchUserLastActive,
} from "./services/firestoreDb";
import { hydrateDashboardFromNormalized } from "./utils/firestoreNormalization";
import { isBootstrappedAdminEmail, isFirestoreQuotaError } from "./firebase";

const SESSION_DURATION_MS = 60 * 60 * 1000; // 1 jam
const SESSION_EXPIRES_KEY = "radar_session_expires_at";

const PUBLIC_VIEWER_SESSION = {
  name: "RADAR User",
  position: "Business Analyst",
  division: "All",
  group: "All",
  reportTo: "-",
  office: "Akses Terbuka",
  area: "All Area",
  user: "public",
  email: "",
  level: "5",
  isPublic: true,
};

export default function App() {
  const {
    firebaseUser,
    isAuthReady,
    firestoreDataset,
    firestoreAccessRules,
    disconnectGoogle,
  } = useFirebase();
  const [midnightLogoutNotice, setMidnightLogoutNotice] = useState<string | null>(null);
  const [userData, setUserData] = useState<any>(() => {
    try {
      const savedDate = localStorage.getItem("radar_session_date");
      const savedExpiresAt = Number(localStorage.getItem(SESSION_EXPIRES_KEY) || "0");
      const isExpiredByTime = Boolean(savedExpiresAt && Date.now() >= savedExpiresAt);
      if ((savedDate && savedDate !== getLocalDateKey()) || isExpiredByTime) {
        localStorage.removeItem("radar_user_session");
        localStorage.removeItem("radar_session_date");
        localStorage.removeItem(SESSION_EXPIRES_KEY);
        clearLoginActivityThrottle();
        return PUBLIC_VIEWER_SESSION;
      }
      const session = localStorage.getItem("radar_user_session");
      if (session) {
        const parsed = JSON.parse(session);
        const u = String(parsed?.user || "").trim();
        if (parsed && !parsed.isPublic && u && !isBootstrappedAdminEmail(u)) {
          if (!savedExpiresAt) {
            localStorage.setItem(SESSION_EXPIRES_KEY, String(Date.now() + SESSION_DURATION_MS));
          }
          return { ...parsed, isPublic: false };
        }
        localStorage.removeItem("radar_user_session");
        localStorage.removeItem("radar_session_date");
        localStorage.removeItem(SESSION_EXPIRES_KEY);
      }
    } catch (e) {
      console.error("Failed to load user session", e);
    }
    return PUBLIC_VIEWER_SESSION;
  });

  const [activeTab, setActiveTab] = useState<string>("overview");

  const [isMenuVisible, setIsMenuVisible] = useState(true);
  const [isCheckingSession, setIsCheckingSession] = useState(true);

  const [overviewMetricFilter, setOverviewMetricFilter] = useState("movement");
  const [filterBelowMonth, setFilterBelowMonth] = useState("All");
  const [filterBelowChannel, setFilterBelowChannel] = useState("All");
  const [filterBelowMaterial, setFilterBelowMaterial] = useState("All");
  const [filterBelowTeam, setFilterBelowTeam] = useState("All");
  const [filterBelowArea, setFilterBelowArea] = useState("All");
  const [filterBelowCrop, setFilterBelowCrop] = useState("All");

  const [isSidebarExpanded, setIsSidebarExpanded] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const handleToggleFullscreen = useCallback(async () => {
    const next = !isFullscreen;
    setIsFullscreen(next);
    try {
      if (next) {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback gracefully when native Fullscreen API is blocked (e.g. iframe policy)
    }
  }, [isFullscreen]);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen((prev) => (prev ? false : prev));
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);
  const isSoleAdmin = Boolean(
    userData &&
      !userData.isPublic &&
      cleanForMatch(userData.position || "") === "admin",
  );

  const normalizedPosition = useMemo(() => {
    if (!userData) return "";
    return getResolvedRole(userData.position);
  }, [userData]);

  const [accessRules, setAccessRules] = useState<Record<string, any>>(() => {
    try {
      const rules = localStorage.getItem("appAccessRules");
      if (rules) return JSON.parse(rules);
    } catch (e) {
      console.error("Failed to load access rules from localStorage", e);
    }
    return { ...DEFAULT_ACCESS_RULES };
  });

  useEffect(() => {
    if (firestoreAccessRules && Object.keys(firestoreAccessRules).length > 0) {
      setAccessRules(firestoreAccessRules);
      try {
        localStorage.setItem("appAccessRules", JSON.stringify(firestoreAccessRules));
      } catch (e) {
        console.error("Failed to cache firestoreAccessRules", e);
      }
    }
  }, [firestoreAccessRules]);

  const handleLoginState = useCallback((session: any) => {
    try {
      if (session && !session.isPublic) {
        const empSession = { ...session, isPublic: false };
        localStorage.setItem("radar_user_session", JSON.stringify(empSession));
        localStorage.setItem("radar_session_date", getLocalDateKey());
        localStorage.setItem(SESSION_EXPIRES_KEY, String(Date.now() + SESSION_DURATION_MS));
        localStorage.removeItem("radar_logged_out");
        setMidnightLogoutNotice(null);
        setActiveTab("overview");
        setFilterBelowCrop("All");
        setUserData(empSession);
        void recordUserLoginActivity({
          user: firebaseUser,
          docIdHint: empSession.doc_id || empSession.user,
          userKey: String(empSession.user || empSession.name || "user"),
          displayName: String(empSession.name || empSession.user || "User"),
          position: String(empSession.position || "Business Solution"),
          divisionGroup: String(empSession.group || empSession.division || "All"),
          loginMethod: "credential",
        });
        return;
      } else {
        localStorage.removeItem("radar_user_session");
        localStorage.removeItem("radar_session_date");
        localStorage.removeItem(SESSION_EXPIRES_KEY);
        localStorage.setItem("radar_logged_out", "true");
        setActiveTab("overview");
        setFilterBelowCrop("All");
      }
    } catch (e) {
      console.error("Failed to save user session", e);
    }
    setUserData(PUBLIC_VIEWER_SESSION);
  }, [firebaseUser]);

  const handleLogout = useCallback((options?: { reason?: "midnight" | "timeout" | "manual" }) => {
    handleLoginState(null);
    clearLoginActivityThrottle();
    disconnectGoogle().catch(() => {});
    try {
      localStorage.removeItem("appAccessRules");
    } catch (e) {
      console.error("Failed to clear appAccessRules on logout", e);
    }
    setAccessRules(
      firestoreAccessRules && Object.keys(firestoreAccessRules).length > 0
        ? { ...firestoreAccessRules }
        : { ...DEFAULT_ACCESS_RULES },
    );
    if (options?.reason === "timeout") {
      setMidnightLogoutNotice(
        "Sesi Anda telah berakhir otomatis setelah 1 jam. Silakan pilih kembali User ID Anda.",
      );
    } else if (options?.reason === "midnight") {
      setMidnightLogoutNotice(
        "Sesi Anda telah otomatis logout pada pukul 00:00 (pergantian hari). Silakan pilih kembali User ID Anda.",
      );
    }
  }, [handleLoginState, disconnectGoogle, firestoreAccessRules]);

  const tabPermissions = useMemo(() => {
    if (!userData || userData.isPublic || isSoleAdmin) {
      return {
        home: true,
        partner: true,
        stock: true,
        pog: true,
        weekly: true,
        overview: true,
        director: true,
        temp: true,
        access: true,
      };
    }
    const pos = userData.position || "";
    const cleanPos = cleanForMatch(pos);
    const cleanNormalized = cleanForMatch(normalizedPosition);
    const isAdminPos = cleanPos === "admin" || cleanNormalized === "admin";
    const isDirectorLeadership =
      isAdminPos ||
      cleanNormalized === "businessanalyst" ||
      cleanNormalized === "countryhead" ||
      cleanNormalized === "commerciallead" ||
      cleanNormalized === "vegetablessalesmanager" ||
      cleanNormalized === "areasalesmanager" ||
      cleanNormalized.includes("direktur") ||
      cleanNormalized.includes("director");

    let matchingKey = Object.keys(accessRules || {}).find(
      (key) => cleanForMatch(key) === cleanPos,
    );
    if (!matchingKey) {
      matchingKey = Object.keys(accessRules || {}).find(
        (key) => cleanForMatch(key) === cleanNormalized,
      );
    }

    if (matchingKey && accessRules[matchingKey]) {
      const rules = accessRules[matchingKey];
      return {
        home: rules.home ?? true,
        partner: rules.partner ?? true,
        stock: rules.stock ?? true,
        pog: rules.pog ?? true,
        weekly:
          (rules as any).weekly ??
          ((rules.pog ?? true) || (rules.overview ?? true) || isAdminPos),
        overview: isAdminPos ? true : (rules.overview ?? true),
        director: isAdminPos
          ? true
          : ((rules as any).director ?? isDirectorLeadership),
        temp: isAdminPos ? true : (rules.temp ?? true),
        access: isAdminPos ? true : (rules.access ?? true),
      };
    }
    return {
      home: true,
      partner: true,
      stock: true,
      pog: true,
      weekly: true,
      overview: true,
      director: true,
      temp: true,
      access: true,
    };
  }, [userData, isSoleAdmin, normalizedPosition, accessRules]);

  const hasHomeTab = userData ? !!tabPermissions.home : false;
  const hasPartnerTab = userData ? !!tabPermissions.partner : false;
  const hasStockTab = userData ? !!tabPermissions.stock : false;
  const hasPogTab = userData ? !!tabPermissions.pog : false;
  const hasWeeklyTab = userData ? !!tabPermissions.weekly : false;
  const hasOverviewTab = userData ? !!tabPermissions.overview : false;
  const hasDirectorTab = userData ? !!tabPermissions.director : false;
  const hasTempTab = userData ? !!tabPermissions.temp : false;
  const hasLotAdjustmentTab = userData ? hasTempTab || isSoleAdmin : false;
  const hasAccessTab = userData
    ? !!tabPermissions.access || isSoleAdmin
    : false;

  useEffect(() => {
    if (
      userData &&
      (activeTab === "analyze" ||
        (!hasHomeTab && activeTab === "home") ||
        (!hasPartnerTab && activeTab === "partner") ||
        (!hasStockTab && activeTab === "summary") ||
        (!hasPogTab && activeTab === "pog") ||
        (!hasWeeklyTab && activeTab === "weekly") ||
        (!hasTempTab && activeTab === "temp") ||
        (!hasLotAdjustmentTab && activeTab === "lot_adjustment") ||
        (!hasOverviewTab && activeTab === "overview") ||
        (!hasDirectorTab && activeTab === "director") ||
        (!hasAccessTab && activeTab === "access"))
    ) {
      if (hasHomeTab) setActiveTab("home");
      else if (hasDirectorTab) setActiveTab("director");
      else if (hasOverviewTab) setActiveTab("overview");
      else if (hasPartnerTab) setActiveTab("partner");
      else if (hasStockTab) setActiveTab("summary");
      else if (hasPogTab) setActiveTab("pog");
      else if (hasWeeklyTab) setActiveTab("weekly");
      else if (hasTempTab) setActiveTab("temp");
      else if (hasLotAdjustmentTab) setActiveTab("lot_adjustment");
      else if (hasAccessTab) setActiveTab("access");
    }
  }, [
    userData,
    activeTab,
    hasHomeTab,
    hasPartnerTab,
    hasStockTab,
    hasPogTab,
    hasWeeklyTab,
    hasTempTab,
    hasLotAdjustmentTab,
    hasOverviewTab,
    hasDirectorTab,
    hasAccessTab,
  ]);

  const handleUserLogin = async (userVal: string, passVal: string) => {
    try {
      const rawUser = String(userVal || "").trim().toLowerCase();
      const rawPass = String(passVal || "").trim();
      if (!rawUser || !rawPass) {
        return { success: false, error: "Username dan password wajib diisi." };
      }

      const resolveMatchFromDataset = (ds: any) => {
        const hydrated = hydrateDashboardFromNormalized(ds);
        const emp = hydrated.employees.find(
          (e: any) => String(e.user || "").trim().toLowerCase() === rawUser,
        );
        if (!emp) return { emp: null, dbPassword: "" };
        const resolvedPwd = emp.hasFirestorePassword ? String(emp.password || "").trim() : "";
        return { emp, dbPassword: resolvedPwd };
      };

      let activeDataset = firestoreDataset;
      let activeRules = firestoreAccessRules;
      let matched =
        activeDataset && activeDataset.employees.length > 0
          ? resolveMatchFromDataset(activeDataset)
          : { emp: null, dbPassword: "" };

      if (!matched.emp || rawPass !== matched.dbPassword) {
        const freshEmployees = await fetchEmployeesOnlyFirestore(firebaseUser);
        const mergedDataset = {
          ...(activeDataset || {
            employees: [],
            partners: [],
            hybrids: [],
            lots: [],
            dr_shipments: [],
            opname_logs: [],
            week_configs: [],
            weekly_commitments: [],
            weekly_partner_reports: [],
          }),
          employees: freshEmployees,
        };
        activeDataset = mergedDataset;
        matched = resolveMatchFromDataset(activeDataset);
      }

      const matchedEmp = matched.emp;
      if (!matchedEmp) {
        return { success: false, error: "Username tidak terdaftar di tabel employee." };
      }

      if (String(matchedEmp.status || "Aktif").toLowerCase().includes("non")) {
        return { success: false, error: "Akun employee ini berstatus Nonaktif." };
      }

      if (rawPass !== matched.dbPassword) {
        return { success: false, error: "Password salah." };
      }

      const profile: any = { ...matchedEmp, isPublic: false };
      const cleanUser = cleanForMatch(rawUser);
      const isBA =
        cleanUser === "adityawiratama" ||
        cleanUser === "aditya" ||
        cleanUser === "adityahead" ||
        cleanForMatch(profile.name || "") === "adityawiratama" ||
        cleanForMatch(profile.user || "") === "adityahead";

      profile.position = isBA
        ? "Business Analyst"
        : getResolvedRole(profile.position);

      if (activeRules && Object.keys(activeRules).length > 0) {
        setAccessRules(activeRules);
        try {
          localStorage.setItem("appAccessRules", JSON.stringify(activeRules));
        } catch (e) {
          console.error("Failed to save appAccessRules on login", e);
        }
      }

      handleLoginState(profile);
      return { success: true };
    } catch (e) {
      console.warn("Firestore login error:", e);
      if (isFirestoreQuotaError(e)) {
        return {
          success: false,
          error:
            "Kuota harian Firestore sedang habis. Coba lagi setelah reset kuota pukul 00:00 Pacific (~14:00 WIB) atau upgrade paket di Firebase Console.",
        };
      }
      return { success: false, error: "Gagal memverifikasi akun employee dari Firestore." };
    }
  };

  const userDataRef = useRef(userData);
  userDataRef.current = userData;

  useEffect(() => {
    if (!isAuthReady) return;

    let savedDate = "";
    let savedExpiresAt = 0;
    try {
      savedDate = localStorage.getItem("radar_session_date") || "";
      savedExpiresAt = Number(localStorage.getItem(SESSION_EXPIRES_KEY) || "0");
    } catch {
      savedDate = "";
      savedExpiresAt = 0;
    }
    const todayKey = getLocalDateKey();
    const isExpiredPrevDay = Boolean(savedDate && savedDate !== todayKey);
    const isExpiredByTime = Boolean(savedExpiresAt && Date.now() >= savedExpiresAt);

    if (isExpiredPrevDay || isExpiredByTime) {
      try {
        localStorage.removeItem("radar_user_session");
        localStorage.removeItem("radar_session_date");
        localStorage.removeItem(SESSION_EXPIRES_KEY);
      } catch {
        // ignore storage quota
      }
      clearLoginActivityThrottle();
      disconnectGoogle().catch(() => {});
      setUserData(PUBLIC_VIEWER_SESSION);
      setMidnightLogoutNotice(
        isExpiredByTime && !isExpiredPrevDay
          ? "Sesi Anda telah berakhir otomatis setelah 1 jam. Silakan pilih kembali User ID Anda."
          : "Sesi hari sebelumnya telah otomatis logout pada pukul 00:00. Silakan pilih kembali User ID Anda.",
      );
      setIsCheckingSession(false);
      return;
    }

    const currentUser = userDataRef.current;
    if (currentUser && !currentUser.isPublic) {
      try {
        localStorage.setItem("radar_session_date", todayKey);
        if (!savedExpiresAt) {
          localStorage.setItem(SESSION_EXPIRES_KEY, String(Date.now() + SESSION_DURATION_MS));
        }
      } catch {
        // ignore storage quota
      }
    }

    setIsCheckingSession(false);
  }, [isAuthReady, disconnectGoogle]);

  // Auto-logout otomatis setelah 1 jam & saat pergantian hari (pukul 00:00)
  const activeSessionDateRef = useRef<string>(getLocalDateKey());
  useEffect(() => {
    let midnightTimer: ReturnType<typeof setTimeout> | null = null;
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;

    const performSessionCheck = () => {
      const todayKey = getLocalDateKey();
      let savedDate = "";
      let savedExpiresAt = 0;
      try {
        savedDate = localStorage.getItem("radar_session_date") || "";
        savedExpiresAt = Number(localStorage.getItem(SESSION_EXPIRES_KEY) || "0");
      } catch {
        savedDate = "";
        savedExpiresAt = 0;
      }

      const currentUser = userDataRef.current;
      const isLoggedInUser = Boolean(currentUser && !currentUser.isPublic);
      const isExpiredByTime = Boolean(isLoggedInUser && savedExpiresAt && Date.now() >= savedExpiresAt);

      if (isExpiredByTime) {
        handleLogout({ reason: "timeout" });
        return;
      }

      const dayChanged = todayKey !== activeSessionDateRef.current;
      const storedExpired = Boolean(savedDate && savedDate !== todayKey);

      if (dayChanged || storedExpired) {
        activeSessionDateRef.current = todayKey;
        if (isLoggedInUser) {
          handleLogout({ reason: "midnight" });
        } else {
          try {
            localStorage.removeItem("radar_session_date");
            localStorage.removeItem(SESSION_EXPIRES_KEY);
          } catch {
            // ignore
          }
          clearLoginActivityThrottle();
        }
        scheduleNextMidnight();
      }
    };

    const scheduleNextMidnight = () => {
      if (midnightTimer) clearTimeout(midnightTimer);
      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        1,
        0,
      );
      const ms = Math.max(1000, nextMidnight.getTime() - now.getTime());
      midnightTimer = setTimeout(() => {
        performSessionCheck();
      }, ms);
    };

    const scheduleSessionExpiry = () => {
      if (expiryTimer) clearTimeout(expiryTimer);
      if (!userData || userData.isPublic) return;
      let savedExpiresAt = 0;
      try {
        savedExpiresAt = Number(localStorage.getItem(SESSION_EXPIRES_KEY) || "0");
      } catch {
        savedExpiresAt = 0;
      }
      if (!savedExpiresAt) {
        savedExpiresAt = Date.now() + SESSION_DURATION_MS;
        try {
          localStorage.setItem(SESSION_EXPIRES_KEY, String(savedExpiresAt));
        } catch {
          // ignore
        }
      }
      const remainingMs = savedExpiresAt - Date.now();
      if (remainingMs <= 0) {
        handleLogout({ reason: "timeout" });
        return;
      }
      expiryTimer = setTimeout(() => {
        performSessionCheck();
      }, remainingMs + 250);
    };

    scheduleNextMidnight();
    scheduleSessionExpiry();
    const intervalId = setInterval(performSessionCheck, 30 * 1000);
    const onResume = () => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") {
        performSessionCheck();
      }
    };
    window.addEventListener("focus", onResume);
    document.addEventListener("visibilitychange", onResume);

    return () => {
      if (midnightTimer) clearTimeout(midnightTimer);
      if (expiryTimer) clearTimeout(expiryTimer);
      clearInterval(intervalId);
      window.removeEventListener("focus", onResume);
      document.removeEventListener("visibilitychange", onResume);
    };
  }, [handleLogout, userData]);

  // Pencatat "terakhir aktif" (last_active_at) super hemat kuota (maks 1x write / 15 menit per user)
  const lastActivityPingRef = useRef<number>(0);
  useEffect(() => {
    if (!userData || userData.isPublic) return;
    const userKey = String(userData.user || userData.email || "").trim();
    if (!userKey || userKey.toLowerCase() === "public") return;

    const docIdHint =
      userData.doc_id ||
      (isBootstrappedAdminEmail(userData.email || userData.user)
        ? `admin_${String(userData.email || userData.user).toLowerCase()}`
        : userKey);

    const pingActivity = () => {
      const now = Date.now();
      if (now - lastActivityPingRef.current < 60 * 1000) return;
      lastActivityPingRef.current = now;
      void touchUserLastActive({ docIdHint, userKey });
    };

    pingActivity();
    const onVisible = () => {
      if (document.visibilityState === "visible") pingActivity();
    };
    window.addEventListener("pointerdown", pingActivity, { passive: true });
    window.addEventListener("keydown", pingActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.removeEventListener("pointerdown", pingActivity);
      window.removeEventListener("keydown", pingActivity);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userData]);

  if (isCheckingSession && !userData) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen supports-[min-height:100dvh]:min-h-[100dvh] gap-6 bg-gradient-to-br from-[#F2E7FE] via-[#fbf8ff] to-[#edecff] text-[#181a2c]">
        <div className="relative">
          <div className="size-20 border-4 border-[#edecff] rounded-full" />
          <div className="size-20 border-4 border-primary border-t-transparent rounded-full animate-spin absolute inset-0" />
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="material-symbols-outlined text-[32px] text-primary animate-pulse">
              sync
            </span>
          </div>
        </div>
        <div className="text-center animate-pulse">
          <h3 className="text-[#181a2c] font-bold text-sm mb-1">
            Membuka Workspace...
          </h3>
          <p className="text-[#8E94B7] text-[9px] font-semibold uppercase tracking-widest">
            Memeriksa Sesi Pengguna
          </p>
        </div>
      </div>
    );
  }

  return userData ? (
    <div className="min-h-screen supports-[min-height:100dvh]:min-h-[100dvh] md:h-screen md:overflow-hidden bg-[#fbf8ff] font-sans selection:bg-[#edecff] text-[#181a2c] flex flex-col md:flex-row w-full mx-auto relative">
      {/* Sidebar Desktop */}
      {!isFullscreen && (
      <aside
        aria-label="Navigasi Utama"
        className={`hidden md:flex flex-col shrink-0 ${
          isSidebarExpanded ? "w-20 lg:w-64" : "w-20"
        } bg-gradient-to-b from-[#eef3ff] via-[#f6f8ff] to-white border-r border-[#154be2]/12 h-screen sticky top-0 z-50 transition-[width] duration-200 left-0 select-none`}
      >
        <button
          type="button"
          onClick={() => setIsSidebarExpanded((prev) => !prev)}
          title={isSidebarExpanded ? "Perkecil Menu Samping" : "Perluas Menu Samping"}
          aria-label={isSidebarExpanded ? "Perkecil Menu Samping" : "Perluas Menu Samping"}
          className={`flex items-center shrink-0 h-20 border-b border-[#154be2]/10 cursor-pointer hover:bg-white/60 transition-colors w-full ${
            isSidebarExpanded
              ? "justify-center lg:justify-start lg:px-4 lg:gap-3"
              : "justify-center px-0"
          }`}
        >
          <div className="size-11 shrink-0 bg-gradient-to-br from-[#154be2] to-cyan-400 rounded-[14px] flex flex-col items-center justify-center shadow-[0_4px_14px_rgba(21,75,226,0.28)]">
            <AdvantaLogo
              className="size-6"
              showText
              textClassName="text-[7px] font-extrabold text-white uppercase tracking-[0.14em] leading-none mt-0.5"
            />
          </div>
          {isSidebarExpanded && (
            <span className="font-display font-extrabold text-base hidden lg:block tracking-tight text-[#154be2] whitespace-nowrap">
              RADAR ADVANTA
            </span>
          )}
        </button>

        <nav
          className={`flex-1 flex flex-col gap-1.5 py-3.5 overflow-y-auto overflow-x-hidden no-scrollbar-x ${
            isSidebarExpanded ? "items-center lg:items-stretch px-2 lg:px-3" : "items-center px-2"
          }`}
        >
          {(() => {
            const navItems: Array<{
              id: string;
              icon: string;
              label: string;
              visible: boolean;
              dividerAfter?: boolean;
            }> = [
              { id: "home", icon: "edit_note", label: "Input Activity", visible: hasHomeTab, dividerAfter: true },
              { id: "director", icon: "workspace_premium", label: "Ringkasan Direktur", visible: hasDirectorTab },
              { id: "overview", icon: "analytics", label: "Executive Overview", visible: hasOverviewTab },
              { id: "partner", icon: "handshake", label: "Data Partner", visible: hasPartnerTab },
              { id: "summary", icon: "donut_large", label: "Stock Summary", visible: hasStockTab },
              { id: "pog", icon: "trending_up", label: "POG Tracking", visible: hasPogTab },
              { id: "weekly", icon: "calendar_view_week", label: "Weekly Monitor", visible: hasWeeklyTab },
              { id: "temp", icon: "database", label: "Database", visible: hasTempTab },
              { id: "lot_adjustment", icon: "tune", label: "Adjustment Lot", visible: hasLotAdjustmentTab },
              { id: "access", icon: "admin_panel_settings", label: "Access Menu", visible: hasAccessTab },
            ];
            const visibleItems = navItems.filter((item) => item.visible);
            return visibleItems.map((item, idx) => {
              const isActive = activeTab === item.id;
              return (
                <React.Fragment key={item.id}>
                  <button
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    title={item.label}
                    aria-label={item.label}
                    aria-current={isActive ? "page" : undefined}
                    className={`shrink-0 flex items-center rounded-[14px] transition-all duration-150 cursor-pointer ${
                      isSidebarExpanded
                        ? "size-11 lg:w-full lg:h-11 lg:px-3.5 justify-center lg:justify-start lg:gap-3"
                        : "size-11 justify-center"
                    } ${
                      isActive
                        ? "bg-gradient-to-r from-[#154be2] to-cyan-500 text-white shadow-[0_6px_16px_rgba(21,75,226,0.28)] font-bold"
                        : item.id === "home"
                          ? "text-[#154be2] bg-[#154be2]/8 hover:bg-[#154be2]/14 font-bold"
                          : "text-[#6c7393] hover:bg-white hover:text-[#154be2] hover:shadow-xs font-semibold"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[21px] leading-none shrink-0">
                      {item.icon}
                    </span>
                    {isSidebarExpanded && (
                      <span className="text-xs hidden lg:block truncate">
                        {item.label}
                      </span>
                    )}
                  </button>
                  {item.dividerAfter && idx < visibleItems.length - 1 && (
                    <div
                      className={`h-[1px] bg-[#154be2]/12 my-1 shrink-0 ${
                        isSidebarExpanded ? "w-9 lg:w-full self-center" : "w-9"
                      }`}
                    />
                  )}
                </React.Fragment>
              );
            });
          })()}
        </nav>
      </aside>
      )}

      <div className="flex-1 w-full min-w-0 max-w-2xl md:max-w-none mx-auto shadow-2xl md:shadow-none bg-[#fbf8ff] relative overflow-hidden md:h-full pb-24 md:pb-0">
        <Dashboard
          userData={userData}
          activeTab={activeTab}
          onLogout={handleLogout}
          onUserSwitch={handleUserLogin}
          setUserData={setUserData}
          setActiveTab={setActiveTab}
          accessRules={accessRules}
          setAccessRules={setAccessRules}
          overviewMetricFilter={overviewMetricFilter}
          setOverviewMetricFilter={setOverviewMetricFilter}
          filterBelowMonth={filterBelowMonth}
          setFilterBelowMonth={setFilterBelowMonth}
          filterBelowChannel={filterBelowChannel}
          setFilterBelowChannel={setFilterBelowChannel}
          filterBelowMaterial={filterBelowMaterial}
          setFilterBelowMaterial={setFilterBelowMaterial}
          filterBelowTeam={filterBelowTeam}
          setFilterBelowTeam={setFilterBelowTeam}
          filterBelowArea={filterBelowArea}
          setFilterBelowArea={setFilterBelowArea}
          filterBelowCrop={filterBelowCrop}
          setFilterBelowCrop={setFilterBelowCrop}
          isFullscreen={isFullscreen}
          onToggleFullscreen={handleToggleFullscreen}
        />
      </div>

      {/* Mobile Navigation */}
      {!isFullscreen && (
      <div
        className={`md:hidden fixed bottom-3 left-4 right-4 max-w-sm mx-auto flex items-end justify-between gap-3 z-50 transition-all duration-300 ${
          isMenuVisible
            ? "scale-100 opacity-100 pointer-events-auto"
            : "scale-95 opacity-0 pointer-events-none"
        }`}
      >
        <div className="flex-1 flex flex-col bg-gradient-to-b from-[#eef3ff] via-white/95 to-white py-1 shadow-[0_12px_36px_rgba(21,75,226,0.12)] rounded-[24px] border border-[#dce4ff] relative">
          <button
            onClick={() => setIsMenuVisible(false)}
            className="absolute -top-3 right-6 bg-white text-[#8E94B7] hover:text-[#181a2c] size-6 rounded-full border border-blue-100/55 shadow-sm transition-transform hover:scale-105 active:scale-95 flex items-center justify-center z-50 cursor-pointer"
            title="Sembunyikan Menu"
          >
            <span className="material-symbols-outlined text-xs font-bold">
              keyboard_arrow_down
            </span>
          </button>

          <div className="flex flex-row items-center justify-start gap-0.5 h-13 px-1.5 overflow-x-auto no-scrollbar-x">
            {hasDirectorTab && (
              <button
                onClick={() => setActiveTab("director")}
                className={`flex flex-col items-center justify-center shrink-0 h-11 px-2 rounded-xl transition-all duration-200 select-none ${
                  activeTab === "director"
                    ? "bg-[#154be2]/12 text-[#154be2] font-extrabold"
                    : "text-[#8E94B7] hover:text-[#181a2c]"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[18px] leading-tight ${activeTab === "director" ? "font-semibold" : ""}`}
                >
                  workspace_premium
                </span>
                <span className="text-[7px] font-bold uppercase tracking-wider leading-none mt-0.5">
                  Direktur
                </span>
              </button>
            )}

            {hasOverviewTab && (
              <button
                onClick={() => setActiveTab("overview")}
                className={`flex flex-col items-center justify-center shrink-0 h-11 px-2 rounded-xl transition-all duration-200 select-none ${
                  activeTab === "overview"
                    ? "bg-[#154be2]/12 text-[#154be2] font-extrabold"
                    : "text-[#8E94B7] hover:text-[#181a2c]"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[18px] leading-tight ${activeTab === "overview" ? "font-semibold" : ""}`}
                >
                  analytics
                </span>
                <span className="text-[7px] font-bold uppercase tracking-wider leading-none mt-0.5">
                  Overview
                </span>
              </button>
            )}


            {hasPartnerTab && (
              <button
                onClick={() => setActiveTab("partner")}
                className={`flex flex-col items-center justify-center shrink-0 h-11 px-2 rounded-xl transition-all duration-200 select-none ${
                  activeTab === "partner"
                    ? "bg-[#154be2]/12 text-[#154be2] font-extrabold"
                    : "text-[#8E94B7] hover:text-[#181a2c]"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[18px] leading-tight ${activeTab === "partner" ? "font-semibold" : ""}`}
                >
                  handshake
                </span>
                <span className="text-[7px] font-bold uppercase tracking-wider leading-none mt-0.5">
                  Partner
                </span>
              </button>
            )}

            {hasStockTab && (
              <button
                onClick={() => setActiveTab("summary")}
                className={`flex flex-col items-center justify-center shrink-0 h-11 px-2 rounded-xl transition-all duration-200 select-none ${
                  activeTab === "summary"
                    ? "bg-[#154be2]/12 text-[#154be2] font-extrabold"
                    : "text-[#8E94B7] hover:text-[#181a2c]"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[18px] leading-tight ${activeTab === "summary" ? "font-semibold" : ""}`}
                >
                  donut_large
                </span>
                <span className="text-[7px] font-bold uppercase tracking-wider leading-none mt-0.5">
                  Stock
                </span>
              </button>
            )}

            {hasPogTab && (
              <button
                onClick={() => setActiveTab("pog")}
                className={`flex flex-col items-center justify-center shrink-0 h-11 px-2 rounded-xl transition-all duration-200 select-none ${
                  activeTab === "pog"
                    ? "bg-[#154be2]/12 text-[#154be2] font-extrabold"
                    : "text-[#8E94B7] hover:text-[#181a2c]"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[18px] leading-tight ${activeTab === "pog" ? "font-semibold" : ""}`}
                >
                  trending_up
                </span>
                <span className="text-[7px] font-bold uppercase tracking-wider leading-none mt-0.5">
                  POG
                </span>
              </button>
            )}

            {hasWeeklyTab && (
              <button
                onClick={() => setActiveTab("weekly")}
                className={`flex flex-col items-center justify-center shrink-0 h-11 px-2 rounded-xl transition-all duration-200 select-none ${
                  activeTab === "weekly"
                    ? "bg-[#154be2]/12 text-[#154be2] font-extrabold"
                    : "text-[#8E94B7] hover:text-[#181a2c]"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[18px] leading-tight ${activeTab === "weekly" ? "font-semibold" : ""}`}
                >
                  calendar_view_week
                </span>
                <span className="text-[7px] font-bold uppercase tracking-wider leading-none mt-0.5">
                  Weekly
                </span>
              </button>
            )}

            {hasTempTab && (
              <button
                onClick={() => setActiveTab("temp")}
                className={`flex flex-col items-center justify-center shrink-0 h-11 px-2 rounded-xl transition-all duration-200 select-none ${
                  activeTab === "temp"
                    ? "bg-[#154be2]/12 text-[#154be2] font-extrabold"
                    : "text-[#8E94B7] hover:text-[#181a2c]"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[19px] leading-tight ${activeTab === "temp" ? "font-semibold" : ""}`}
                >
                  database
                </span>
                <span className="text-[7px] font-bold uppercase tracking-wider leading-none mt-0.5">
                  Database
                </span>
              </button>
            )}

            {hasLotAdjustmentTab && (
              <button
                onClick={() => setActiveTab("lot_adjustment")}
                className={`flex flex-col items-center justify-center shrink-0 h-11 px-2 rounded-xl transition-all duration-200 select-none ${
                  activeTab === "lot_adjustment"
                    ? "bg-[#154be2]/12 text-[#154be2] font-extrabold"
                    : "text-[#8E94B7] hover:text-[#181a2c]"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[19px] leading-tight ${activeTab === "lot_adjustment" ? "font-semibold" : ""}`}
                >
                  tune
                </span>
                <span className="text-[7px] font-bold uppercase tracking-wider leading-none mt-0.5 whitespace-nowrap">
                  Adjust Lot
                </span>
              </button>
            )}

            {hasAccessTab && (
              <button
                onClick={() => setActiveTab("access")}
                className={`flex flex-col items-center justify-center shrink-0 h-11 px-2 rounded-xl transition-all duration-200 select-none ${
                  activeTab === "access"
                    ? "bg-[#154be2]/12 text-[#154be2] font-extrabold"
                    : "text-[#8E94B7] hover:text-[#181a2c]"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[19px] leading-tight ${activeTab === "access" ? "font-semibold" : ""}`}
                >
                  admin_panel_settings
                </span>
                <span className="text-[7px] font-bold uppercase tracking-wider leading-none mt-0.5">
                  Access
                </span>
              </button>
            )}
          </div>
        </div>

        {hasHomeTab ? (
          <button
            onClick={() => setActiveTab("home")}
            className="flex items-center justify-center shrink-0 size-[56px] rounded-full transition-all duration-200 select-none shadow-[0_8px_20px_rgba(21,75,226,0.35)] active:scale-95 cursor-pointer text-white bg-gradient-to-tr from-[#154be2] to-cyan-500"
          >
            <span className="material-symbols-outlined text-[26px]">
              edit_note
            </span>
          </button>
        ) : hasOverviewTab ? (
          <button
            onClick={() => setActiveTab("overview")}
            className="flex items-center justify-center shrink-0 size-[56px] rounded-full transition-all duration-200 select-none shadow-[0_8px_20px_rgba(21,75,226,0.35)] active:scale-95 cursor-pointer text-white bg-gradient-to-tr from-[#154be2] to-cyan-500"
          >
            <span className="material-symbols-outlined text-[26px]">
              analytics
            </span>
          </button>
        ) : null}
      </div>
      )}

      {!isFullscreen && !isMenuVisible && (
        <button
          onClick={() => setIsMenuVisible(true)}
          className="md:hidden fixed bottom-4 right-4 bg-gradient-to-r from-primary to-cyan-400 text-white size-9 rounded-full shadow-[0_6px_20px_rgba(21,75,226,0.25)] flex items-center justify-center hover:opacity-95 active:scale-[0.98] transition-all z-50 animate-in fade-in slide-in-from-bottom-4 duration-300 cursor-pointer"
          title="Tampilkan Menu"
        >
          <span className="material-symbols-outlined text-base">
            keyboard_arrow_up
          </span>
        </button>
      )}

      {midnightLogoutNotice && (
        <div className="fixed top-4 right-4 z-[130] max-w-sm bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl px-4 py-3 shadow-xl flex items-start gap-2.5 text-xs font-medium">
          <span className="material-symbols-outlined text-amber-600 text-[18px] shrink-0 mt-0.5">
            schedule
          </span>
          <span className="flex-1 leading-relaxed">{midnightLogoutNotice}</span>
          <button
            type="button"
            onClick={() => setMidnightLogoutNotice(null)}
            className="text-amber-700 hover:text-amber-950 font-bold cursor-pointer shrink-0"
            aria-label="Tutup notifikasi"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  ) : (
    <Login
      onLogin={handleUserLogin}
      notice={midnightLogoutNotice}
      onDismissNotice={() => setMidnightLogoutNotice(null)}
    />
  );
}
