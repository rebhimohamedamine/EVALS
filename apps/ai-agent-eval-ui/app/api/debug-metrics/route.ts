import { NextResponse } from "next/server";
import { loadEvalFrameworkMetrics } from "@/lib/server/eval-framework-metrics";

export const dynamic = "force-dynamic";

export async function GET() {
  const diag = {
    cwd: process.cwd(),
    EVALS_FRAMEWORK_ROOT: process.env.EVALS_FRAMEWORK_ROOT ?? null,
    QWERY_EVAL_FRAMEWORK_ROOT: process.env.QWERY_EVAL_FRAMEWORK_ROOT ?? null,
  };
  try {
    const metrics = await loadEvalFrameworkMetrics();
    return NextResponse.json({ ok: true, count: metrics.length, ids: metrics.map((m) => m.id), diag });
  } catch (error) {
    return NextResponse.json({
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      diag,
    });
  }
}
