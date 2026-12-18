import React, { useState } from "react";
import { AdvantaLogo } from "../../AdvantaLogo";

interface LoginProps {
  onLogin: (
    username: string,
    password: string,
  ) => Promise<{ success: boolean; error?: string }>;
  notice?: string | null;
  onDismissNotice?: () => void;
}

export const Login: React.FC<LoginProps> = ({
  onLogin,
  notice,
  onDismissNotice,
}) => {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoggingIn) return;
    const cleanU = username.trim();
    const cleanP = password.trim();
    if (!cleanU || !cleanP) {
      setErrorMsg("Username dan password wajib diisi.");
      return;
    }

    setErrorMsg("");
    setIsLoggingIn(true);
    try {
      const res = await onLogin(cleanU, cleanP);
      if (!res.success) {
        setErrorMsg(res.error || "Username atau password salah.");
      }
    } catch {
      setErrorMsg("Terjadi kesalahan saat memverifikasi akun.");
    } finally {
      setIsLoggingIn(false);
    }
  };

  return (
    <div className="bg-[#fbf8ff] font-sans text-[#181a2c] min-h-screen supports-[min-height:100dvh]:min-h-[100dvh] flex flex-col justify-between relative overflow-hidden">
      <div className="absolute -top-24 -left-24 w-96 h-96 bg-[#154be2]/5 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute top-1/2 -right-32 w-80 h-80 bg-cyan-400/5 rounded-full blur-3xl pointer-events-none" />

      <main className="flex-grow flex items-center justify-center p-6 z-10">
        <div className="w-full max-w-[420px]">
          <div className="flex flex-col items-center mb-8 text-center">
            <div className="mb-3 flex items-center justify-center">
              <div className="size-20 bg-gradient-to-br from-[#154be2] to-cyan-400 rounded-[24px] shadow-[0_12px_32px_rgba(21,75,226,0.3)] flex items-center justify-center p-2.5">
                <AdvantaLogo className="size-14" />
              </div>
            </div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight bg-gradient-to-r from-[#154be2] to-cyan-500 bg-clip-text text-transparent">
              RADAR
            </h1>
            <p className="text-[#434655] text-sm mt-1 font-medium tracking-wide">
              Real-time Advanta Data &amp; Analytics Reporting
            </p>
          </div>

          <div className="bg-white rounded-[24px] p-8 shadow-[0_20px_50px_rgba(21,75,226,0.10)] border border-[#e0e0fa]">
            <div className="mb-6">
              <h2 className="text-xl font-bold text-[#181a2c]">
                Masuk Akun Karyawan
              </h2>
              <p className="text-xs text-[#63667a] mt-1">
                Gunakan username dan password yang terdaftar pada tabel employee.
              </p>
            </div>

            {notice && (
              <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5 text-amber-900 text-xs font-medium">
                <span className="material-symbols-outlined text-base text-amber-600 shrink-0 mt-0.5">
                  schedule
                </span>
                <span className="flex-1 leading-relaxed">{notice}</span>
                {onDismissNotice && (
                  <button
                    type="button"
                    onClick={onDismissNotice}
                    className="text-amber-700 hover:text-amber-950 font-bold cursor-pointer shrink-0"
                    aria-label="Tutup pemberitahuan"
                  >
                    ✕
                  </button>
                )}
              </div>
            )}

            {errorMsg && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2.5 text-red-700 text-xs font-semibold">
                <span className="material-symbols-outlined text-base shrink-0 mt-0.5">
                  error
                </span>
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="radar-login-username"
                  className="block text-xs font-bold text-[#434655] mb-1.5"
                >
                  Username
                </label>
                <input
                  id="radar-login-username"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  disabled={isLoggingIn}
                  placeholder="Masukkan username employee"
                  className="w-full h-11 bg-[#fbf8ff] border border-[#dce0f5] rounded-xl px-4 text-sm font-medium text-[#181a2c] outline-none focus:bg-white focus:border-[#154be2] focus-visible:ring-2 focus-visible:ring-[#154be2]/20 transition-all disabled:opacity-60"
                />
              </div>

              <div>
                <label
                  htmlFor="radar-login-password"
                  className="block text-xs font-bold text-[#434655] mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="radar-login-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={isLoggingIn}
                    placeholder="Masukkan password"
                    className="w-full h-11 bg-[#fbf8ff] border border-[#dce0f5] rounded-xl pl-4 pr-11 text-sm font-medium text-[#181a2c] outline-none focus:bg-white focus:border-[#154be2] focus-visible:ring-2 focus-visible:ring-[#154be2]/20 transition-all disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    disabled={isLoggingIn}
                    aria-label={
                      showPassword
                        ? "Sembunyikan password"
                        : "Tampilkan password"
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 size-8 rounded-lg flex items-center justify-center text-[#63667a] hover:text-[#181a2c] hover:bg-slate-100 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {showPassword ? "visibility_off" : "visibility"}
                    </span>
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={
                  username.trim() === "" ||
                  password.trim() === "" ||
                  isLoggingIn
                }
                className="w-full h-11 mt-2 bg-gradient-to-r from-[#154be2] to-cyan-500 text-white font-bold text-sm rounded-xl shadow-[0_10px_25px_rgba(21,75,226,0.25)] hover:opacity-95 active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none"
              >
                {isLoggingIn ? (
                  <>
                    <span className="size-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Memverifikasi...</span>
                  </>
                ) : (
                  <>
                    <span className="material-symbols-outlined text-[18px]">
                      login
                    </span>
                    <span>Masuk</span>
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      </main>

      <footer className="py-6 text-center z-10">
        <p className="text-[11px] font-medium text-[#8E94B7]">
          &copy; {new Date().getFullYear()} Advanta Seeds Indonesia. All rights
          reserved.
        </p>
      </footer>
    </div>
  );
};
