"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import type { EvalConnector, EvalHttpMethod } from "@/types/nocode-pipeline";
import { Plus, Trash2, X } from "lucide-react";
import { PipelineCodeEditor } from "./PipelineCodeEditor";
import { VariableField, VariableInsertMenu } from "./PipelineVariableInsert";
import type { PipelineVariableOption } from "./pipeline-variables";
import {
  AGENT_CODE_FIELD_TYPES,
  DEFAULT_AGENT_CODE,
  DEFAULT_AGENT_CODE_INPUTS,
  DEFAULT_AGENT_CODE_OUTPUTS,
  normalizeAgentCodeFields,
  rewriteAgentCodeSignature,
  type AgentCodeField,
  type AgentCodeFieldType,
} from "./codeAgentConfig";

export type AgentType = "http" | "code";
export type AgentHttpSource = "library" | "inline";

export type AgentAuthType = "none" | "bearer" | "api_key" | "basic";

export type AgentAuthConfig =
  | { type: "none" }
  | { type: "bearer"; token: string }
  | { type: "api_key"; header: string; value: string }
  | { type: "basic"; username: string; password: string };

export type AgentHeaderRow = { key: string; value: string };

const HTTP_METHODS: EvalHttpMethod[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
];

const DEFAULT_HTTP_BODY = `{
  "input": "{{input}}"
}`;

const DEFAULT_OUTPUT_PATH = "";

const FIELD_TYPE_LABELS: Record<AgentCodeFieldType, string> = {
  str: "T Text",
  int: "123 Int",
  float: "1.0 Float",
  bool: "Bool",
  dict: "{ } Dict",
  list: "[ ] List",
};


export function normalizeAgentType(value: unknown): AgentType {
  return value === "code" ? "code" : "http";
}

export function normalizeAgentHttpSource(value: unknown): AgentHttpSource {
  return value === "library" ? "library" : "inline";
}

export function defaultAgentConfig(agentType: AgentType = "http") {
  if (agentType === "code") {
    return {
      agentType: "code" as AgentType,
      awaitingType: false,
      httpSource: "inline" as AgentHttpSource,
      language: "python" as const,
      code: DEFAULT_AGENT_CODE,
      inputs: DEFAULT_AGENT_CODE_INPUTS,
      outputs: DEFAULT_AGENT_CODE_OUTPUTS,
    };
  }

  return {
    agentType: "http" as AgentType,
    awaitingType: false,
    httpSource: "inline" as AgentHttpSource,
    connectorId: "",
    method: "POST" as EvalHttpMethod,
    url: "https://api.example.com/agent/chat",
    payloadTemplateText: DEFAULT_HTTP_BODY,
    responsePath: DEFAULT_OUTPUT_PATH,
    timeoutMs: 180000,
    retries: 0,
    headerRows: [{ key: "Content-Type", value: "application/json" }] as AgentHeaderRow[],
    auth: { type: "none" } as AgentAuthConfig,
  };
}

/** Fresh agent node before HTTP/Code is chosen — side panel shows the type picker. */
export function pendingAgentConfig() {
  return {
    awaitingType: true,
  };
}

export function isAwaitingAgentType(config: Record<string, unknown>) {
  return config["awaitingType"] === true;
}

export function defaultHttpAgentConfig() {
  return defaultAgentConfig("http");
}

export function defaultCodeAgentConfig() {
  return defaultAgentConfig("code");
}

type PipelineAgentConfigProps = {
  label: string;
  config: Record<string, unknown>;
  connectors: EvalConnector[];
  variables: PipelineVariableOption[];
  onLabelChange: (label: string) => void;
  onConfigChange: (config: Record<string, unknown>) => void;
  onLabelAndConfigChange: (
    label: string,
    config: Record<string, unknown>,
  ) => void;
  variableDropProps: (input: {
    value: string;
    onChange: (next: string) => void;
    mode?: "template" | "path";
  }) => Record<string, unknown>;
  insertVariable: (
    key: string,
    current: string,
    token: string,
    mode?: "template" | "path",
  ) => void;
};

function normalizeAuth(value: unknown): AgentAuthConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { type: "none" };
  }
  const record = value as Record<string, unknown>;
  const type = record["type"];
  if (type === "bearer") {
    return {
      type: "bearer",
      token: typeof record["token"] === "string" ? record["token"] : "",
    };
  }
  if (type === "api_key") {
    return {
      type: "api_key",
      header:
        typeof record["header"] === "string" ? record["header"] : "X-API-Key",
      value: typeof record["value"] === "string" ? record["value"] : "",
    };
  }
  if (type === "basic") {
    return {
      type: "basic",
      username: typeof record["username"] === "string" ? record["username"] : "",
      password: typeof record["password"] === "string" ? record["password"] : "",
    };
  }
  return { type: "none" };
}

function normalizeHeaderRows(config: Record<string, unknown>): AgentHeaderRow[] {
  if (Array.isArray(config["headerRows"])) {
    return config["headerRows"]
      .filter((row): row is Record<string, unknown> =>
        Boolean(row && typeof row === "object" && !Array.isArray(row)),
      )
      .map((row) => ({
        key: typeof row["key"] === "string" ? row["key"] : "",
        value: typeof row["value"] === "string" ? row["value"] : "",
      }));
  }
  if (
    config["headers"] &&
    typeof config["headers"] === "object" &&
    !Array.isArray(config["headers"])
  ) {
    return Object.entries(config["headers"] as Record<string, string>).map(
      ([key, value]) => ({ key, value: String(value) }),
    );
  }
  if (typeof config["headersText"] === "string") {
    try {
      const parsed = JSON.parse(config["headersText"]) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return Object.entries(parsed as Record<string, string>).map(
          ([key, value]) => ({ key, value: String(value) }),
        );
      }
    } catch {
      // ignore
    }
  }
  return [{ key: "Content-Type", value: "application/json" }];
}

function AgentFieldsEditor({
  title,
  fields,
  onChange,
}: {
  title: string;
  fields: AgentCodeField[];
  onChange: (next: AgentCodeField[]) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
          {title}
        </span>
        <button
          type="button"
          onClick={() =>
            onChange([
              ...fields,
              {
                identifier: `${title === "Inputs" ? "input" : "output"}_${fields.length + 1}`,
                type: "str",
              },
            ])
          }
          className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
        >
          <Plus className="h-3 w-3" />
          Add
        </button>
      </div>
      <div className="space-y-2">
        {fields.map((field, index) => (
          <div key={`${field.identifier}-${index}`} className="flex gap-2">
            <select
              value={field.type}
              onChange={(event) => {
                const next = [...fields];
                next[index] = {
                  ...field,
                  type: event.target.value as AgentCodeFieldType,
                };
                onChange(next);
              }}
              className="h-9 w-[118px] shrink-0 rounded-md border border-gray-300 bg-white px-2 text-xs text-gray-900"
            >
              {AGENT_CODE_FIELD_TYPES.map((type) => (
                <option key={type} value={type}>
                  {FIELD_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
            <Input
              value={field.identifier}
              onChange={(event) => {
                const next = [...fields];
                next[index] = {
                  ...field,
                  identifier: event.target.value,
                };
                onChange(next);
              }}
              placeholder="identifier"
              className="h-9 font-mono text-xs"
            />
            <button
              type="button"
              disabled={fields.length <= 1}
              onClick={() => onChange(fields.filter((_, i) => i !== index))}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-40"
              aria-label={`Remove ${title.slice(0, -1).toLowerCase()}`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PipelineAgentConfig({
  label,
  config,
  connectors,
  variables,
  onLabelChange,
  onConfigChange,
  onLabelAndConfigChange,
  variableDropProps,
  insertVariable,
}: PipelineAgentConfigProps) {
  const agentType = normalizeAgentType(config["agentType"]);
  const httpSource = normalizeAgentHttpSource(config["httpSource"]);
  const [httpTab, setHttpTab] = useState("body");
  const [testInput, setTestInput] = useState('{"input": "hello"}');
  const [testStatus, setTestStatus] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const method = (config["method"] as EvalHttpMethod) ?? "POST";
  const url = String(config["url"] ?? "");
  const bodyTemplate = String(
    config["payloadTemplateText"] ?? DEFAULT_HTTP_BODY,
  );
  const responsePath = String(
    config["responsePath"] ?? DEFAULT_OUTPUT_PATH,
  );
  const auth = normalizeAuth(config["auth"]);
  const headerRows = normalizeHeaderRows(config);
  const code = String(config["code"] ?? DEFAULT_AGENT_CODE);
  const inputs = normalizeAgentCodeFields(
    config["inputs"],
    DEFAULT_AGENT_CODE_INPUTS,
  );
  const outputs = normalizeAgentCodeFields(
    config["outputs"],
    DEFAULT_AGENT_CODE_OUTPUTS,
  );

  function patch(next: Record<string, unknown>) {
    onConfigChange({ ...config, ...next });
  }

  async function runHttpTest() {
    if (!url.trim()) {
      setTestStatus("Set a URL first.");
      setTestResult(null);
      return;
    }
    setTesting(true);
    setTestStatus(null);
    setTestResult(null);
    try {
      const headers: Record<string, string> = {};
      for (const row of headerRows) {
        if (row.key.trim()) headers[row.key.trim()] = row.value;
      }
      if (auth.type === "bearer" && auth.token) {
        headers["Authorization"] = `Bearer ${auth.token}`;
      } else if (auth.type === "api_key" && auth.value) {
        headers[auth.header || "X-API-Key"] = auth.value;
      } else if (auth.type === "basic") {
        headers["Authorization"] =
          `Basic ${btoa(`${auth.username}:${auth.password}`)}`;
      }

      let body: string | undefined;
      if (method !== "GET") {
        body = bodyTemplate
          .replaceAll("{{input}}", "hello")
          .replaceAll("{{threadId}}", "test-thread")
          .replaceAll("{{messages}}", '[{"role":"user","content":"hello"}]');
        try {
          const custom = JSON.parse(testInput) as Record<string, unknown>;
          if (typeof custom["input"] === "string") {
            body = body.replaceAll("hello", custom["input"]);
          }
        } catch {
          // keep substituted template
        }
      }

      const response = await fetch(url, {
        method,
        headers,
        body,
      });
      const text = await response.text();
      setTestStatus(`${response.status} ${response.statusText}`);
      setTestResult(text.slice(0, 8000));
    } catch (error) {
      setTestStatus("Request failed");
      setTestResult(error instanceof Error ? error.message : String(error));
    } finally {
      setTesting(false);
    }
  }

  if (agentType === "code") {
    return (
      <div className="space-y-5">
        <label className="space-y-1.5">
          <span className="text-sm font-medium text-gray-700">Agent Name</span>
          <Input
            value={label}
            onChange={(event) => onLabelChange(event.target.value)}
            placeholder="Enter agent name"
          />
        </label>

        <div className="space-y-1.5">
          <span className="text-sm font-medium text-gray-700">Python Code</span>
          <p className="text-[12px] leading-5 text-gray-500">
            Define a Python class with a `__call__` method that takes inputs and
            returns outputs.
          </p>
          <PipelineCodeEditor
            code={code}
            language="python"
            pythonOnly
            fileName="agent.py"
            variables={variables}
            onCodeChange={(next) =>
              patch({
                agentType: "code",
                language: "python",
                code: next,
              })
            }
            onLanguageChange={() => undefined}
          />
        </div>

        <AgentFieldsEditor
          title="Inputs"
          fields={inputs}
          onChange={(nextInputs) => {
            const cleaned = nextInputs
              .map((field) => ({
                ...field,
                identifier: field.identifier.trim(),
              }))
              .filter((field) => field.identifier.length > 0);
            const fields =
              cleaned.length > 0 ? cleaned : DEFAULT_AGENT_CODE_INPUTS;
            patch({
              agentType: "code",
              language: "python",
              inputs: fields,
              code: rewriteAgentCodeSignature(code, fields),
            });
          }}
        />

        <AgentFieldsEditor
          title="Outputs"
          fields={outputs}
          onChange={(next) =>
            patch({
              agentType: "code",
              outputs:
                next.filter((field) => field.identifier.trim().length > 0)
                  .length > 0
                  ? next
                  : DEFAULT_AGENT_CODE_OUTPUTS,
            })
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <label className="space-y-1.5">
        <span className="text-sm font-medium text-gray-700">Agent Name</span>
        <Input
          value={label}
          onChange={(event) => onLabelChange(event.target.value)}
          placeholder="Enter agent name"
        />
      </label>

      <div className="space-y-1.5">
        <span className="text-sm font-medium text-gray-700">
          Or load from library
        </span>
        <select
          value={httpSource === "library" ? String(config["connectorId"] ?? "") : ""}
          onChange={(event) => {
            const next = connectors.find(
              (item) => item.id === event.target.value,
            );
            if (!next) {
              patch({
                httpSource: "inline",
                connectorId: "",
              });
              return;
            }
            onLabelAndConfigChange(next.name, {
              ...config,
              agentType: "http",
              httpSource: "library",
              connectorId: next.id,
              url: next.config.url,
              method: next.config.method,
              responsePath: next.config.responsePath ?? DEFAULT_OUTPUT_PATH,
              timeoutMs: Math.max(next.config.timeoutMs ?? 0, 180000),
              retries: next.config.retries ?? 0,
              payloadTemplateText: JSON.stringify(
                next.config.payloadTemplate ?? {},
                null,
                2,
              ),
              headerRows: Object.entries(next.config.headers ?? {}).map(
                ([key, value]) => ({ key, value }),
              ),
            });
          }}
          className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm"
        >
          <option value="">Configure manually (below)</option>
          {connectors.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>

      <VariableField
        label="URL"
        variables={variables}
        mode="template"
        onInsert={(token) => insertVariable("url", url, token)}
      >
        <div className="flex gap-2">
          <select
            value={method}
            onChange={(event) =>
              patch({
                method: event.target.value,
                httpSource: "inline",
                connectorId: "",
              })
            }
            className="h-10 w-[100px] shrink-0 rounded-md border border-gray-300 bg-white px-2 text-sm font-medium text-blue-700"
          >
            {HTTP_METHODS.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <Input
            value={url}
            onChange={(event) =>
              patch({
                url: event.target.value,
                httpSource: "inline",
                connectorId: "",
              })
            }
            {...variableDropProps({
              value: url,
              onChange: (next) =>
                patch({
                  url: next,
                  httpSource: "inline",
                  connectorId: "",
                }),
            })}
            placeholder="https://api.example.com/agent/chat"
            className="h-10 font-mono text-[13px]"
          />
        </div>
      </VariableField>

      <Tabs value={httpTab} onValueChange={setHttpTab}>
        <TabsList className="w-full gap-5">
          <TabsTrigger value="body">Body</TabsTrigger>
          <TabsTrigger value="auth">Auth</TabsTrigger>
          <TabsTrigger value="headers">Headers</TabsTrigger>
          <TabsTrigger value="test">Test</TabsTrigger>
        </TabsList>

        <TabsContent value="body" className="mt-3 space-y-5">
          <VariableField
            label="Request body"
            variables={variables}
            mode="template"
            onInsert={(token) =>
              insertVariable("payloadTemplateText", bodyTemplate, token)
            }
            hint="JSON body. Use Add variable to insert {{paths}} from upstream nodes."
          >
            <textarea
              value={bodyTemplate}
              onChange={(event) =>
                patch({
                  payloadTemplateText: event.target.value,
                  httpSource: "inline",
                })
              }
              {...variableDropProps({
                value: bodyTemplate,
                onChange: (next) =>
                  patch({
                    payloadTemplateText: next,
                    httpSource: "inline",
                  }),
              })}
              spellCheck={false}
              className="min-h-[180px] w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 font-mono text-[13px]"
            />
          </VariableField>

          <VariableField
            label="Response path"
            variables={variables}
            mode="path"
            onInsert={(token) =>
              insertVariable("responsePath", responsePath, token, "path")
            }
            hint="Optional JSON path on the HTTP response, e.g. data.result"
          >
            <Input
              value={responsePath}
              onChange={(event) =>
                patch({
                  responsePath: event.target.value || null,
                })
              }
              {...variableDropProps({
                value: responsePath,
                mode: "path",
                onChange: (next) =>
                  patch({
                    responsePath: next || null,
                  }),
              })}
              placeholder="data.result"
              className="font-mono text-[13px]"
            />
          </VariableField>
        </TabsContent>

        <TabsContent value="auth" className="mt-3 space-y-4">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">Auth Type</span>
            <select
              value={auth.type}
              onChange={(event) => {
                const type = event.target.value as AgentAuthType;
                if (type === "bearer") patch({ auth: { type, token: "" } });
                else if (type === "api_key") {
                  patch({
                    auth: { type, header: "X-API-Key", value: "" },
                  });
                } else if (type === "basic") {
                  patch({ auth: { type, username: "", password: "" } });
                } else patch({ auth: { type: "none" } });
              }}
              className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm"
            >
              <option value="none">No Authentication</option>
              <option value="bearer">Bearer Token</option>
              <option value="api_key">API Key</option>
              <option value="basic">Basic Auth</option>
            </select>
          </label>

          {auth.type === "bearer" ? (
            <label className="space-y-1.5">
              <span className="text-sm font-medium text-gray-700">Token</span>
              <Input
                type="password"
                value={auth.token}
                onChange={(event) =>
                  patch({ auth: { type: "bearer", token: event.target.value } })
                }
                placeholder="Enter bearer token"
              />
            </label>
          ) : null}

          {auth.type === "api_key" ? (
            <>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">
                  Header Name
                </span>
                <Input
                  value={auth.header}
                  onChange={(event) =>
                    patch({
                      auth: {
                        type: "api_key",
                        header: event.target.value,
                        value: auth.value,
                      },
                    })
                  }
                  placeholder="X-API-Key"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">
                  API Key Value
                </span>
                <Input
                  type="password"
                  value={auth.value}
                  onChange={(event) =>
                    patch({
                      auth: {
                        type: "api_key",
                        header: auth.header,
                        value: event.target.value,
                      },
                    })
                  }
                  placeholder="Enter API key"
                />
              </label>
            </>
          ) : null}

          {auth.type === "basic" ? (
            <>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">
                  Username
                </span>
                <Input
                  value={auth.username}
                  onChange={(event) =>
                    patch({
                      auth: {
                        type: "basic",
                        username: event.target.value,
                        password: auth.password,
                      },
                    })
                  }
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">
                  Password
                </span>
                <Input
                  type="password"
                  value={auth.password}
                  onChange={(event) =>
                    patch({
                      auth: {
                        type: "basic",
                        username: auth.username,
                        password: event.target.value,
                      },
                    })
                  }
                />
              </label>
            </>
          ) : null}
        </TabsContent>

        <TabsContent value="headers" className="mt-3 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Custom Headers
            </span>
            <button
              type="button"
              onClick={() =>
                patch({
                  headerRows: [...headerRows, { key: "", value: "" }],
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
            >
              <Plus className="h-3 w-3" />
              Add Header
            </button>
          </div>
          {headerRows.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-gray-400">
              No custom headers defined
            </p>
          ) : (
            <div className="space-y-2">
              {headerRows.map((row, index) => (
                <div key={index} className="flex gap-2">
                  <Input
                    value={row.key}
                    onChange={(event) => {
                      const next = [...headerRows];
                      next[index] = { ...row, key: event.target.value };
                      patch({ headerRows: next });
                    }}
                    placeholder="Header name"
                    className="h-9"
                  />
                  <Input
                    value={row.value}
                    onChange={(event) => {
                      const next = [...headerRows];
                      next[index] = { ...row, value: event.target.value };
                      patch({ headerRows: next });
                    }}
                    {...variableDropProps({
                      value: row.value,
                      onChange: (nextValue) => {
                        const next = [...headerRows];
                        next[index] = { ...row, value: nextValue };
                        patch({ headerRows: next });
                      },
                    })}
                    placeholder="Header value"
                    className="h-9"
                  />
                  <VariableInsertMenu
                    variables={variables}
                    onInsert={(token) => {
                      const next = [...headerRows];
                      next[index] = { ...row, value: `${row.value}${token}` };
                      patch({ headerRows: next });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      patch({
                        headerRows: headerRows.filter((_, i) => i !== index),
                      })
                    }
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-gray-200 text-gray-500 hover:bg-gray-50"
                    aria-label="Remove header"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="test" className="mt-3 space-y-3">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-gray-700">
              Test input (JSON)
            </span>
            <textarea
              value={testInput}
              onChange={(event) => setTestInput(event.target.value)}
              spellCheck={false}
              className="min-h-[100px] w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 font-mono text-xs"
            />
          </label>
          <Button
            type="button"
            onClick={() => void runHttpTest()}
            disabled={testing}
            className="w-full"
          >
            {testing ? "Testing…" : "Send test request"}
          </Button>
          {testStatus ? (
            <p className="text-[12px] font-medium text-gray-700">{testStatus}</p>
          ) : null}
          {testResult ? (
            <pre className="max-h-[240px] overflow-auto rounded-md border border-gray-200 bg-gray-50 p-3 text-[11px] text-gray-800">
              {testResult}
            </pre>
          ) : null}
          <p className="text-[11px] text-gray-500">
            Browser CORS may block some endpoints — use the pipeline execution
            panel for server-side tests.
          </p>
        </TabsContent>
      </Tabs>
    </div>
  );
}
