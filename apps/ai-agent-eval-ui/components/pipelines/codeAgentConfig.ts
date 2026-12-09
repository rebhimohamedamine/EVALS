export type AgentCodeFieldType =
  | "str"
  | "float"
  | "bool"
  | "dict"
  | "list"
  | "int";

export type AgentCodeField = {
  identifier: string;
  type: AgentCodeFieldType;
};

export const AGENT_CODE_FIELD_TYPES: AgentCodeFieldType[] = [
  "str",
  "int",
  "float",
  "bool",
  "dict",
  "list",
];

/** LangWatch-compatible default for code agents. */
export const DEFAULT_AGENT_CODE = `class Code:
    def __call__(self, input: str):
        # Your code goes here

        return {"output": input.upper()}
`;

export const DEFAULT_AGENT_CODE_INPUTS: AgentCodeField[] = [
  { identifier: "input", type: "str" },
];

export const DEFAULT_AGENT_CODE_OUTPUTS: AgentCodeField[] = [
  { identifier: "output", type: "str" },
];

const typesMap: Record<AgentCodeFieldType, string> = {
  str: "str",
  int: "int",
  float: "float",
  bool: "bool",
  dict: "dict[str, Any]",
  list: "list",
};

export function normalizeAgentCodeFields(
  value: unknown,
  fallback: AgentCodeField[],
): AgentCodeField[] {
  if (!Array.isArray(value) || value.length === 0) return fallback;
  const fields: AgentCodeField[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const identifier =
      typeof record["identifier"] === "string"
        ? record["identifier"].trim()
        : "";
    if (!identifier) continue;
    const type = AGENT_CODE_FIELD_TYPES.includes(
      record["type"] as AgentCodeFieldType,
    )
      ? (record["type"] as AgentCodeFieldType)
      : "str";
    fields.push({ identifier, type });
  }
  return fields.length > 0 ? fields : fallback;
}

/**
 * Rewrites `__call__` / `forward` signature to match declared inputs
 * (LangWatch `rewriteCodeSignature` parity).
 */
export function rewriteAgentCodeSignature(
  code: string,
  inputs: AgentCodeField[],
): string {
  if (inputs.length === 0) return code;

  let next = code.replace(
    /def (__call__|forward)\([\s\S]*?\)(\s*->\s*[^:\n]+)?:/,
    (_match, methodName: string, returnType: string | undefined) =>
      `def ${methodName}(self, ${inputs
        .map(
          (field) =>
            `${field.identifier}: ${typesMap[field.type] ?? "Any"} = None`,
        )
        .join(", ")})${returnType ?? ""}:`,
  );
  if (next.includes(": Any") && !next.includes("from typing import Any")) {
    next = `from typing import Any\n${next}`;
  }
  return next;
}

function isDefaultAgentCode(code: string) {
  return code.trim() === DEFAULT_AGENT_CODE.trim();
}
