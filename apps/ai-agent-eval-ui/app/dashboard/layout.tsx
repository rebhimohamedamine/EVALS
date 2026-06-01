import { Sparkles } from "lucide-react";

import { Sidebar } from "@/components/Sidebar";

export default function DashboardLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="h-screen overflow-hidden bg-slate-100/70">
      <Sidebar />

      <main className="h-screen overflow-y-auto lg:ml-[var(--sidebar-width,240px)]">
        <div className="border-b border-gray-200 bg-white/95 px-4 py-3 sm:px-6 lg:hidden">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-gray-900 text-white">
              <Sparkles className="h-4 w-4" />
            </span>
            <span className="text-base font-semibold text-gray-900">Evals</span>
          </div>
        </div>

        <div className="mx-auto w-full max-w-[1260px] px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
          {children}
        </div>
      </main>
    </div>
  );
}
