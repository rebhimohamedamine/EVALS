import { describe, expect, it } from "vitest";

import {
  createEmptyConversationCsvColumnMapping,
  mapCsvTableToConversationExamples,
  readCsvTable,
  suggestConversationCsvColumnMapping,
} from "@/lib/dataset-conversation-csv";

describe("dataset-conversation-csv", () => {
  it("groups turn rows by conversation id", () => {
    const table = readCsvTable(
      "#,Turn,User Message,Golden Response\n1,1,Hi,Hello\n1,2,Bye,Goodbye\n2,1,Help?,Sure",
    );
    const mapping = {
      ...createEmptyConversationCsvColumnMapping(),
      conversationId: 0,
      turnIndex: 1,
      input: 2,
      groundTruth: 3,
    };

    const result = mapCsvTableToConversationExamples(table, mapping);

    expect(result.conversationCount).toBe(2);
    expect(result.turnCount).toBe(3);
    expect(result.examples[0]?.turns).toEqual([
      { input: "Hi", groundTruth: "Hello" },
      { input: "Bye", groundTruth: "Goodbye" },
    ]);
    expect(result.examples[1]?.turns).toEqual([{ input: "Help?", groundTruth: "Sure" }]);
  });

  it("treats each row as its own conversation when conversation id is not mapped", () => {
    const table = readCsvTable("question,answer\nQ1,A1\nQ2,A2");
    const mapping = {
      ...createEmptyConversationCsvColumnMapping(),
      input: 0,
      groundTruth: 1,
    };

    const result = mapCsvTableToConversationExamples(table, mapping);

    expect(result.conversationCount).toBe(2);
    expect(result.turnCount).toBe(2);
  });

  it("suggests common conversation csv headers", () => {
    const mapping = suggestConversationCsvColumnMapping([
      "#",
      "Turn",
      "User Message",
      "Golden Response",
      "Agent Response",
    ]);

    expect(mapping.conversationId).toBe(0);
    expect(mapping.turnIndex).toBe(1);
    expect(mapping.input).toBe(2);
    expect(mapping.groundTruth).toBe(3);
    expect(mapping.output).toBe(4);
  });
});
