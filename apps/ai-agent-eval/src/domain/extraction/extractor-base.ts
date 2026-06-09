import type {
  EvaluationArtifacts,
  Extractor,
} from "../eval-architecture";

export abstract class BaseExtractor implements Extractor {
  abstract readonly id: string;

  abstract extract(output: string): Partial<EvaluationArtifacts>;
}
