import { Sparkles } from "lucide-react";

import { Sidebar } from "@/components/Sidebar";
import { DashboardNavigationFeedback } from "@/components/progress/DashboardNavigationFeedback";
import { ProgressJobsProvider } from "@/components/progress/ProgressJobsProvider";

export default function DashboardLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <ProgressJobsProvider>
      <div className="h-screen overflow-hidden bg-[#F7F7F8]">
        <Sidebar />

        <main className="h-screen overflow-y-auto bg-[#F7F7F8] lg:ml-[var(--sidebar-width,200px)]">
          <div className="border-b border-gray-200 bg-white/95 px-4 py-3 sm:px-6 lg:hidden">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-gray-900 text-white">
                <Sparkles className="h-4 w-4" />
              </span>
              <span className="text-base font-semibold text-gray-900">Evals</span>
            </div>
          </div>

          <div className="mx-auto w-full max-w-[1440px]">
            <DashboardNavigationFeedback>
              {children}
            </DashboardNavigationFeedback>
          </div>
        </main>
      </div>
    </ProgressJobsProvider>
  );
}
