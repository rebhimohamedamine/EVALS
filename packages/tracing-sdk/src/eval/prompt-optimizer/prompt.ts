export type ChatMessageTemplate = {
  role: string;
  content: string;
};

export type PromptInput =
  | {
      textTemplate: string;
      messagesTemplate?: never;
    }
  | {
      messagesTemplate: ChatMessageTemplate[];
      textTemplate?: never;
    };

export class Prompt {
  readonly textTemplate?: string;
  readonly messagesTemplate?: ChatMessageTemplate[];

  constructor(input: PromptInput) {
    this.textTemplate = input.textTemplate;
    this.messagesTemplate = input.messagesTemplate
      ? input.messagesTemplate.map((message) => ({ ...message }))
      : undefined;
  }

  static fromJSON(input: PromptInput): Prompt {
    return new Prompt(input);
  }

  interpolate(vars: Record<string, unknown>): Prompt {
    const interpolateText = (text: string) =>
      text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, key: string) => {
        const value = readPath(vars, key);
        return value === undefined || value === null ? match : String(value);
      });

    if (this.textTemplate !== undefined) {
      return new Prompt({ textTemplate: interpolateText(this.textTemplate) });
    }

    return new Prompt({
      messagesTemplate: (this.messagesTemplate ?? []).map((message) => ({
        role: message.role,
        content: interpolateText(message.content),
      })),
    });
  }

  toText(): string {
    if (this.textTemplate !== undefined) return this.textTemplate;
    return (this.messagesTemplate ?? [])
      .map((message) => `${message.role}: ${message.content}`)
      .join("\n");
  }

  cloneWithText(textTemplate: string): Prompt {
    if (this.textTemplate !== undefined) return new Prompt({ textTemplate });

    const original = this.messagesTemplate ?? [];
    const untouched = original.filter((message) => message.role !== "system");

    // toText() flattens messages to "role: content" lines and the optimizer
    // answers in the same shape, so parse that back instead of collapsing
    // everything (including the user turn) into one system message.
    const parsed = parseRoleTaggedText(textTemplate);
    if (parsed) {
      const keepsUserTurn = parsed.some((message) => message.role !== "system");
      return new Prompt({
        messagesTemplate: keepsUserTurn ? parsed : [...parsed, ...untouched],
      });
    }

    const systemIndex = original.findIndex(
      (message) => message.role === "system",
    );
    if (systemIndex === -1) {
      return new Prompt({
        messagesTemplate: [
          { role: "system", content: textTemplate },
          ...original,
        ],
      });
    }
    return new Prompt({
      messagesTemplate: original.map((message, index) =>
        index === systemIndex ? { ...message, content: textTemplate } : message,
      ),
    });
  }

  toJSON(): PromptInput {
    if (this.textTemplate !== undefined) {
      return { textTemplate: this.textTemplate };
    }
    return { messagesTemplate: this.messagesTemplate ?? [] };
  }
}

function parseRoleTaggedText(text: string): ChatMessageTemplate[] | null {
  const markers = [...text.matchAll(/^(system|user|assistant):[ \t]*/gim)];
  if (markers.length === 0 || markers[0]!.index !== 0) return null;

  const messages = markers
    .map((marker, index) => {
      const start = marker.index! + marker[0].length;
      const end = markers[index + 1]?.index ?? text.length;
      return {
        role: marker[1]!.toLowerCase(),
        content: text.slice(start, end).trim(),
      };
    })
    .filter((message) => message.content.length > 0);

  return messages.length > 0 ? messages : null;
}

function readPath(source: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((value, part) => {
    if (!value || typeof value !== "object") return undefined;
    return (value as Record<string, unknown>)[part];
  }, source);
}
