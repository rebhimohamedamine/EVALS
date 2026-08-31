import { randomUUID } from "node:crypto";
import type { Prompt } from "./prompt";

export type PromptConfigurationId = string;
export type ModuleId = string;
export type ScoreVector = number[];
export type ScoreTable = Record<PromptConfigurationId, ScoreVector>;

export const DEFAULT_MODULE_ID: ModuleId = "__module__";

export type PromptConfiguration = {
  id: PromptConfigurationId;
  parent: PromptConfigurationId | null;
  prompts: Record<ModuleId, Prompt>;
};

export function createPromptConfiguration(params: {
  prompts: Record<ModuleId, Prompt>;
  parent?: PromptConfigurationId | null;
  id?: PromptConfigurationId;
}): PromptConfiguration {
  return {
    id: params.id ?? randomUUID(),
    parent: params.parent ?? null,
    prompts: { ...params.prompts },
  };
}
