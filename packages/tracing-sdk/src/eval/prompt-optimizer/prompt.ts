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
    return new Prompt({
      messagesTemplate: [{ role: "system", content: textTemplate }],
    });
  }

  toJSON(): PromptInput {
    if (this.textTemplate !== undefined) {
      return { textTemplate: this.textTemplate };
    }
    return { messagesTemplate: this.messagesTemplate ?? [] };
  }
}

function readPath(source: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((value, part) => {
    if (!value || typeof value !== "object") return undefined;
    return (value as Record<string, unknown>)[part];
  }, source);
}
