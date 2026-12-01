import React from 'react';
import { Cloud, Languages, Loader2, Users } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface WelcomeAuthViewProps {
  onSignIn: () => Promise<void>;
  signingIn: boolean;
  authError: string | null;
}

export const WelcomeAuthView: React.FC<WelcomeAuthViewProps> = ({
  onSignIn,
  signingIn,
  authError,
}) => {
  return (
    <div className="min-h-dvh flex flex-col bg-[#F6F7F4] dark:bg-[#111312] text-[#1F2220] dark:text-[#E6EAE7] pt-safe pb-safe">
      {/* Minimal 3-Zone Header */}
      <header className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-5 flex items-center justify-between gap-4 sm:gap-8">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <img src="/icon.svg" alt="" className="h-8 w-8 rounded-lg" referrerPolicy="no-referrer" />
          <span className="text-base sm:text-lg font-bold tracking-tight">Recordar</span>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={onSignIn}
            disabled={signingIn}
            className="h-11 sm:h-10 px-5 rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-sm font-medium hover:opacity-90 active:scale-95 disabled:opacity-50 transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign in
          </button>
        </div>
      </header>

      {/* Main Split Content */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-6 sm:py-10">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 sm:gap-10 lg:gap-14 items-center">
          {/* Left Editorial Column */}
          <div className="lg:col-span-6 space-y-5 sm:space-y-6">
            <h1 className="text-[32px] sm:text-5xl font-bold tracking-tight leading-[1.12] [text-wrap:balance]">
              Voice recording built for English, עברית, and mixed speech.
            </h1>

            <p className="text-[15px] sm:text-lg text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed max-w-xl">
              Record on Android, Mac, or Wear OS, get live speaker-labeled transcripts that preserve Hebrew and English code-switching, and keep everything synced with your Google Account.
            </p>

            <div className="pt-1 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3">
              <button
                type="button"
                onClick={onSignIn}
                disabled={signingIn}
                className="inline-flex items-center justify-center gap-3 h-13 px-7 rounded-full bg-white dark:bg-[#232724] border border-[#DADCE0] dark:border-[#3A403C] text-[#1F1F1F] dark:text-[#E6EAE7] text-sm font-semibold shadow-xs hover:bg-[#F8F9FA] dark:hover:bg-[#2C312E] active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer whitespace-nowrap"
              >
                {signingIn ? (
                  <Loader2 className="h-4.5 w-4.5 animate-spin text-[#1A73E8]" />
                ) : (
                  <svg className="h-4.5 w-4.5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                )}
                <span>Sign in with Google</span>
              </button>
              <PWAInstallButton />
            </div>

            {authError && (
              <p className="text-sm text-[#B31412] dark:text-[#F28B82]">{authError}</p>
            )}

            {/* Concise Feature Rows */}
            <div className="pt-4 grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5 border-t border-[#E4E8E0] dark:border-[#242825]">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Languages className="h-4 w-4 text-[#0B57D0] dark:text-[#8AB4F8]" />
                  <span>True BiDi & Mixed</span>
                </div>
                <p className="mt-1 text-xs text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed">
                  Keeps Hebrew RTL and English LTR intact in the same conversation.
                </p>
              </div>
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Users className="h-4 w-4 text-[#00796B] dark:text-[#80CBC4]" />
                  <span>Speaker Labels</span>
                </div>
                <p className="mt-1 text-xs text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed">
                  Detects distinct voices and lets you rename speakers everywhere at once.
                </p>
              </div>
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Cloud className="h-4 w-4 text-[#1E8E3E] dark:text-[#81C995]" />
                  <span>Android & Mac Sync</span>
                </div>
                <p className="mt-1 text-xs text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed">
                  Installable PWA synced privately through your Google Account.
                </p>
              </div>
            </div>
          </div>

          {/* Right Live Bilingual Preview Surface */}
          <div className="lg:col-span-6">
            <div className="rounded-3xl bg-white dark:bg-[#191C1A] border border-[#E4E8E0] dark:border-[#282D2A] p-6 sm:p-7 space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold">Product Sync — Tel Aviv & SF</h2>
                  <p className="text-xs text-[#5B615D] dark:text-[#A3AAA5] mt-0.5">
                    Today · 01:48 · 2 speakers · עב / EN Mixed
                  </p>
                </div>
                <span className="font-mono-tabular text-xs text-[#5B615D] dark:text-[#A3AAA5]">00:34</span>
              </div>

              {/* Stylized Pixel Waveform */}
              <div className="flex items-center gap-1 h-14 px-1" aria-hidden="true">
                {[
                  22, 48, 35, 76, 92, 60, 30, 84, 68, 42, 26, 70, 95, 58, 44, 82, 50, 32,
                  74, 88, 62, 38, 24, 64, 78, 46, 86, 52, 34, 68, 40, 28,
                ].map((h, i) => (
                  <span
                    key={i}
                    style={{ height: `${h}%` }}
                    className={`flex-1 rounded-full ${
                      i < 13
                        ? 'bg-[#0B57D0] dark:bg-[#8AB4F8]'
                        : 'bg-[#DCE2D9] dark:bg-[#2F3531]'
                    }`}
                  />
                ))}
              </div>

              {/* Sample Bilingual Diarized Dialogue */}
              <div className="space-y-4 pt-2 border-t border-[#EFF2EC] dark:border-[#242825]">
                <div>
                  <div className="flex items-center gap-2 text-xs mb-1">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#D3E3FD] dark:bg-[#0842A0]/50 text-[#0B57D0] dark:text-[#A8C7FA] text-[10px] font-semibold">
                      N
                    </span>
                    <span className="font-semibold text-[#0B57D0] dark:text-[#A8C7FA]">Noam</span>
                    <span className="text-[#9AA09C]">·</span>
                    <span className="font-mono-tabular text-[#747975]">00:12</span>
                  </div>
                  <p dir="rtl" className="bidi-plaintext text-sm leading-relaxed text-[#1F2220] dark:text-[#E6EAE7]">
                    אנחנו מוכנים לעשות deploy ל-production מחר בבוקר, רק צריך לוודא שה-speaker labels עובדים חלק גם באנדרואיד וגם במק.
                  </p>
                </div>

                <div>
                  <div className="flex items-center gap-2 text-xs mb-1">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#CCEAE6] dark:bg-[#004D40]/50 text-[#00695C] dark:text-[#80CBC4] text-[10px] font-semibold">
                      M
                    </span>
                    <span className="font-semibold text-[#00695C] dark:text-[#80CBC4]">Maya</span>
                    <span className="text-[#9AA09C]">·</span>
                    <span className="font-mono-tabular text-[#747975]">00:26</span>
                  </div>
                  <p dir="ltr" className="bidi-plaintext text-sm leading-relaxed text-[#1F2220] dark:text-[#E6EAE7]">
                    Tested it on both devices — switching between English and עברית mid-sentence stays clean and readable.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
