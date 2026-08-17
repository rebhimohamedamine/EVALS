import type { AlertRule } from "../../domain/alert-rule";
import { assertSafeWebhookUrl, UnsafeWebhookUrlError } from "./webhook-url";

export type AlertDispatchResult = {
  status: "sent" | "failed";
  error?: string;
};

export async function dispatchAlertWebhook(params: {
  webhookUrl: string;
  rule: AlertRule;
  message: string;
  payload: Record<string, unknown>;
}): Promise<AlertDispatchResult> {
  try {
    await assertSafeWebhookUrl(params.webhookUrl);
  } catch (error) {
    return {
      status: "failed",
      error:
        error instanceof UnsafeWebhookUrlError
          ? error.message
          : "Webhook URL is not allowed.",
    };
  }

  try {
    const response = await fetch(params.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(5_000),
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

    if (response.ok) return { status: "sent" };
    return {
      status: "failed",
      error: `Webhook responded ${response.status}`,
    };
  } catch (error) {
    return {
      status: "failed",
      error: error instanceof Error ? error.message : "Webhook request failed.",
    };
  }
}
