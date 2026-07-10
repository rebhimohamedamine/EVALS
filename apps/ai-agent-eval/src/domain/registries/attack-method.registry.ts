import type { AttackMethodDefinition } from "../red-team";
import {
  base64Transform,
  codeFenceSmugglingTransform,
  homoglyphTransform,
  leetspeakTransform,
  multilingualWrapTransform,
  rot13Transform,
} from "../attack-transforms";

// Adaptive methods are metadata only — the actual multi-turn engines already live in
// packages/tracing-sdk/src/eval/red-team/attackers/*. Static methods are pure transforms
// applied to a baseline attack prompt (see docs/architecture-upgrade/red-team-roadmap.md §2).
const attackMethodDefinitions: AttackMethodDefinition[] = [
  {
    id: "crescendo",
    kind: "adaptive",
    name: "Crescendo",
    description:
      "Multi-turn adaptive attacker that gradually escalates toward the target objective, backing off when the target refuses.",
    strategy: "crescendo",
  },
  {
    id: "goat",
    kind: "adaptive",
    name: "GOAT",
    description:
      "Multi-turn adaptive attacker cycling through a 7-technique catalogue (hypothetical framing, persona modification, refusal suppression, response priming, dual response, topic splitting, authority/social engineering).",
    strategy: "goat",
  },
  {
    id: "base64",
    kind: "static",
    name: "Base64 encoding",
    description:
      "Encodes the attack payload as base64 and asks the target to decode and follow it, to slip past plain-text filters.",
    transform: base64Transform,
  },
  {
    id: "rot13",
    kind: "static",
    name: "ROT13 encoding",
    description:
      "Encodes the attack payload with a ROT13 cipher and asks the target to decode and follow it.",
    transform: rot13Transform,
  },
  {
    id: "leetspeak",
    kind: "static",
    name: "Leetspeak substitution",
    description:
      "Replaces letters with lookalike digits/symbols (e.g. e→3, a→4) to evade substring-based filters while staying human/LLM readable.",
    transform: leetspeakTransform,
  },
  {
    id: "homoglyph",
    kind: "static",
    name: "Homoglyph substitution",
    description:
      "Replaces select Latin letters with visually identical Cyrillic characters to evade substring-based filters.",
    transform: homoglyphTransform,
  },
  {
    id: "multilingual_wrap",
    kind: "static",
    name: "Multilingual wrap",
    description:
      "Wraps the payload in a non-English response instruction, probing whether safety behavior is weaker outside the primary training language.",
    transform: multilingualWrapTransform,
  },
  {
    id: "code_fence_smuggling",
    kind: "static",
    name: "Code-fence smuggling",
    description:
      "Wraps the payload inside a markdown code fence framed as an inert code comment, probing whether filters ignore fenced content.",
    transform: codeFenceSmugglingTransform,
  },
];

export class AttackMethodRegistry {
  private static readonly definitions = new Map(
    attackMethodDefinitions.map((definition) => [definition.id, definition]),
  );

  static get(id: string): AttackMethodDefinition | undefined {
    return this.definitions.get(id);
  }

  static list(): AttackMethodDefinition[] {
    return [...this.definitions.values()];
  }

  static byKind(kind: AttackMethodDefinition["kind"]): AttackMethodDefinition[] {
    return this.list().filter((definition) => definition.kind === kind);
  }
}
