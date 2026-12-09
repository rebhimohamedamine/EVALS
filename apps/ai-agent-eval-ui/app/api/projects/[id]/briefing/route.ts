import { NextResponse } from "next/server";

import { loadDailyBriefing } from "@/lib/server/project-briefing";

type RouteContext = {
  params: { id: string };
};

export async function GET(request: Request, context: RouteContext) {
  const projectId = context.params.id?.trim();
  if (!projectId) {
    return NextResponse.json({ error: "projectId is required" }, { status: 400 });
  }

  const cookie = request.headers.get("cookie");
  const data = await loadDailyBriefing(
    projectId,
    cookie ? { cookie } : undefined,
  );
  return NextResponse.json(data);
}
