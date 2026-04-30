"use client";

import { useState } from "react";
import { Bell, Mail, Slack } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function AlertsView() {
  const [emailInput, setEmailInput] = useState("");
  const [emails, setEmails] = useState<string[]>([]);
  const [webhook, setWebhook] = useState("");

  const emailActive = emails.length > 0;
  const slackActive = webhook.trim().length > 0;

  const addEmail = () => {
    const normalized = emailInput.trim().toLowerCase();

    if (!normalized || !normalized.includes("@") || emails.includes(normalized)) {
      return;
    }

    setEmails((current) => [...current, normalized]);
    setEmailInput("");
  };

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[30px] font-semibold text-gray-900">Alerts</h1>
          <p className="mt-1 text-sm text-gray-600">
            Create alerts that trigger when metrics reach specific conditions.
          </p>
        </div>

        <Button type="button" variant="outline" className="h-10 rounded-xl px-4">
          Create alert
        </Button>
      </div>

      <div className="mt-8">
        <h2 className="text-[30px] font-semibold text-gray-900">Notifications</h2>
        <p className="mt-1 text-sm text-gray-600">Receive notifications via email or Slack.</p>

        <article className="mt-4 rounded-xl border border-gray-200 bg-gray-50">
          <header className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-gray-500" />
              <h3 className="text-lg font-semibold text-gray-800">Email Notification</h3>
            </div>

            <span
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                emailActive ? "bg-green-100 text-green-700" : "bg-gray-200 text-gray-600"
              }`}
            >
              {emailActive ? "Active" : "Inactive"}
            </span>
          </header>

          <div className="space-y-3 px-4 py-4">
            <p className="text-sm text-gray-700">Following recipients will be notified for all alerts:</p>

            <div className="flex gap-2">
              <Input
                value={emailInput}
                onChange={(event) => setEmailInput(event.target.value)}
                placeholder="Enter emails"
                className="h-11"
              />
              <Button type="button" onClick={addEmail} className="h-11 rounded-xl px-5">
                Add
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEmails([]);
                  setEmailInput("");
                }}
                className="h-11 rounded-xl px-5"
              >
                Clear
              </Button>
            </div>

            {emails.length ? (
              <div className="flex flex-wrap gap-2">
                {emails.map((email) => (
                  <span
                    key={email}
                    className="inline-flex items-center rounded-full border border-gray-200 bg-white px-3 py-1 text-sm font-medium text-gray-700"
                  >
                    {email}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </article>

        <p className="my-4 text-sm font-semibold text-gray-500">and/or</p>

        <article className="rounded-xl border border-gray-200 bg-gray-50">
          <header className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
            <div className="flex items-center gap-2">
              <Slack className="h-4 w-4 text-gray-500" />
              <h3 className="text-lg font-semibold text-gray-800">Slack Notification (using Webhook)</h3>
            </div>

            <span
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                slackActive ? "bg-green-100 text-green-700" : "bg-gray-200 text-gray-600"
              }`}
            >
              {slackActive ? "Active" : "Inactive"}
            </span>
          </header>

          <div className="space-y-3 px-4 py-4">
            <div className="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-sm text-blue-700">
              <p className="font-medium">1. Go to Slack to set up a Slack Webhook URL.</p>
              <p className="mt-1 underline">Go to setup instructions</p>
            </div>

            <label className="block space-y-1">
              <span className="text-sm font-medium text-gray-700">2. Add your Webhook URL</span>
              <Input
                value={webhook}
                onChange={(event) => setWebhook(event.target.value)}
                placeholder="https://hooks.slack.com/services/..."
                className="h-11"
              />
            </label>

            <Button type="button" variant="outline" className="h-10 rounded-xl px-4">
              <Bell className="mr-2 h-4 w-4" />
              Test notification
            </Button>
          </div>
        </article>
      </div>
    </section>
  );
}
