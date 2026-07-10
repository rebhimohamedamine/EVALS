import type { AlertRule } from "../../domain/alert-rule";

export async function dispatchAlertWebhook(params: {
  webhookUrl: string;
  rule: AlertRule;
  message: string;
  payload: Record<string, unknown>;
}): Promise<"sent" | "failed"> {
  try {
    const response = await fetch(params.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: params.message,
        attachments: [
          {
            color: params.rule.severity === "critical" ? "danger" : "warning",
            fields: [
              { title: "Rule", value: params.rule.name, short: true },
              { title: "Severity", value: params.rule.severity, short: true },
              { title: "Project", value: params.rule.projectId, short: true },
            ],
          },
        ],
        rule: {
          id: params.rule.id,
          name: params.rule.name,
          severity: params.rule.severity,
          triggerType: params.rule.triggerType,
        },
        payload: params.payload,
      }),
    });

    return response.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
