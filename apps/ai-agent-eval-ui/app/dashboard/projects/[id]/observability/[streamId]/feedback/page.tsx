import { Suspense } from "react";
import { MetricFeedbackPage } from "@/components/observability/MetricFeedbackPage";

export default function FeedbackPage() {
  return (
    <Suspense fallback={null}>
      <MetricFeedbackPage />
    </Suspense>
  );
}
