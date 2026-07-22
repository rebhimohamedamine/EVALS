type ToolContent = {
  content: Array<{ type: "text"; text: string }>;
};

export function jsonContent(data: unknown): ToolContent {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

/** MCP tool errors are returned as ordinary (non-isError) content: { error }. */
export function errorContent(message: string): ToolContent {
  return jsonContent({ error: message });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Internal server error";
}
