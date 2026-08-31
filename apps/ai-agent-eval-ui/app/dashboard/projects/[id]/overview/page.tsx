import { DailyBriefingOverview } from "@/components/overview/DailyBriefingOverview";
import { loadDailyBriefing } from "@/lib/server/project-briefing";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";

type OverviewPageProps = {
  params: {
    id: string;
  };
};

export default async function OverviewPage({ params }: OverviewPageProps) {
  const data = await loadDailyBriefing(params.id, forwardedCookieHeader());

  return <DailyBriefingOverview initialData={data} />;
}
