from __future__ import annotations

import uuid
from typing import Any, Callable, Dict, List, Optional

from ..prompt import Prompt
from ..random import Random
from ..utils import mean_of_all, sequence_similarity
from .demo_bootstrapper import DemoBootstrapper
from .instruction_proposer import InstructionProposer
from .tpe import sample_categorical_tpe


def _render_prompt_with_demonstrations(instruction: str, demo_set: Dict[str, Any], base: Prompt) -> Prompt:
    demos = "\n\n".join(f"Input: {d['input']}\nOutput: {d['output']}" for d in demo_set["demos"])
    parts = [
        instruction.strip(),
        ("\n".join(["", "Examples:", demos, "", "Now solve the next input using the same output format."]) if demos else ""),
        "",
        "Template variables from the original prompt must be preserved if present:",
        base.to_text() if "{{" in base.to_text() else "",
    ]
    text = "\n".join(part for part in parts if part)

    if base.messages_template:
        non_system = [m for m in base.messages_template if m["role"] != "system"]
        return Prompt(messages_template=[{"role": "system", "content": text}, *non_system])
    return Prompt(text_template=text)


def _sample_without_replacement(goldens: List[Dict[str, Any]], size: int, random: Random) -> List[Dict[str, Any]]:
    if len(goldens) <= size:
        return list(goldens)
    return random.shuffle(goldens)[:size]


class MIPROv2:
    name = "MIPROv2"

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        config = config or {}
        self.config = {
            "numCandidates": config.get("numCandidates", 10),
            "numTrials": config.get("numTrials", 30),
            "minibatchSize": config.get("minibatchSize", 25),
            "minibatchFullEvalSteps": config.get("minibatchFullEvalSteps", 10),
            "maxBootstrappedDemos": config.get("maxBootstrappedDemos", 4),
            "maxLabeledDemos": config.get("maxLabeledDemos", 4),
            "numDemonstrationSets": config.get("numDemonstrationSets", 5),
            "seed": config.get("seed", 7),
            "searchStrategy": config.get("searchStrategy", "tpe"),
            "epsilon": config.get("epsilon", 0.2),
        }
        self.random = Random(self.config["seed"])
        self.scorer: Any = None
        self._rewriter: Any = None
        self.status_callback: Optional[Callable[[Dict[str, Any]], None]] = None

    def execute(self, prompt: Prompt, goldens: List[Dict[str, Any]]) -> Dict[str, Any]:
        if not self.scorer:
            raise ValueError("MIPROv2 requires a scorer.")
        if not self._rewriter:
            raise ValueError("MIPROv2 requires a rewriter.")
        if not goldens:
            raise ValueError("MIPROv2 requires at least one golden.")

        optimization_id = str(uuid.uuid4())
        self._emit({"type": "start", "algorithm": self.name, "optimizationId": optimization_id})

        prompts_json: Dict[str, Any] = {"candidate-0": prompt.to_json()}
        parents: Dict[str, Optional[str]] = {"candidate-0": None}
        rich_scores: Dict[str, List[Dict[str, Any]]] = {}
        pareto_scores: Dict[str, List[float]] = {}
        accepted_iterations: List[Dict[str, Any]] = []

        baseline = self.scorer.score_prompt("candidate-0", prompt, goldens)
        rich_scores["candidate-0"] = baseline["scores"]
        pareto_scores["candidate-0"] = [row["aggregate"] for row in baseline["scores"]]
        self._emit({"type": "score", "candidateId": "candidate-0", "aggregate": baseline["aggregate"]})

        self._emit({"type": "phase", "algorithm": self.name, "phase": "instruction_proposal"})
        proposer = InstructionProposer(self._rewriter)
        instructions = proposer.propose(prompt=prompt, goldens=goldens, count=self.config["numCandidates"], random=self.random)
        # Always keep seed instruction as index 0
        all_texts = [prompt.to_text(), *instructions]
        instruction_pool = []
        for index, text in enumerate(all_texts):
            if not text.strip():
                continue
            first_similar_index = next(
                (i for i, other in enumerate(all_texts) if sequence_similarity(other, text) > 0.9), index,
            )
            if first_similar_index == index:
                instruction_pool.append(text)

        self._emit({"type": "phase", "algorithm": self.name, "phase": "demo_bootstrap"})
        bootstrapper = DemoBootstrapper(self.random)
        demo_sets = bootstrapper.bootstrap(
            prompt=prompt, goldens=goldens, scorer=self.scorer,
            max_bootstrapped=self.config["maxBootstrappedDemos"], max_labeled=self.config["maxLabeledDemos"],
            num_sets=self.config["numDemonstrationSets"],
        )

        self._emit({"type": "phase", "algorithm": self.name, "phase": "search", "message": f"strategy={self.config['searchStrategy']}"})

        trial_means: Dict[str, List[float]] = {}
        best_id = "candidate-0"
        best_score = baseline["aggregate"]
        best_prompt = prompt
        candidate_counter = 0

        for trial in range(1, self.config["numTrials"] + 1):
            self._emit({
                "type": "progress", "algorithm": self.name, "stepIndex": trial,
                "totalSteps": self.config["numTrials"], "detail": f"MIPROv2 trial {trial}/{self.config['numTrials']}",
            })

            instr_idx = self._pick_index(len(instruction_pool), trial_means, "i")
            demo_idx = self._pick_index(len(demo_sets), trial_means, "d")
            key = f"{instr_idx}:{demo_idx}"

            candidate_prompt = _render_prompt_with_demonstrations(instruction_pool[instr_idx], demo_sets[demo_idx], prompt)
            candidate_counter += 1
            candidate_id = f"candidate-{candidate_counter}"
            parents[candidate_id] = best_id
            prompts_json[candidate_id] = candidate_prompt.to_json()

            minibatch = _sample_without_replacement(goldens, self.config["minibatchSize"], self.random)
            mb = self.scorer.score_prompt(candidate_id, candidate_prompt, minibatch)
            mb_means = trial_means.setdefault(key, [])
            mb_means.append(mb["aggregate"])

            should_full_eval = trial % self.config["minibatchFullEvalSteps"] == 0 or trial == self.config["numTrials"]

            if should_full_eval:
                full = self.scorer.score_prompt(candidate_id, candidate_prompt, goldens)
                rich_scores[candidate_id] = full["scores"]
                pareto_scores[candidate_id] = [row["aggregate"] for row in full["scores"]]
                avg = full["aggregate"]
                self._emit({"type": "score", "candidateId": candidate_id, "aggregate": avg})

                if avg > best_score + 1e-9:
                    accepted_iterations.append({
                        "iteration": trial, "beforeId": best_id, "afterId": candidate_id,
                        "beforeScore": best_score, "afterScore": avg, "delta": avg - best_score,
                    })
                    self._emit({"type": "accepted", "beforeId": best_id, "afterId": candidate_id, "delta": avg - best_score})
                    best_id = candidate_id
                    best_score = avg
                    best_prompt = candidate_prompt
                else:
                    self._emit({"type": "rejected", "candidateId": candidate_id, "bestId": best_id, "delta": avg - best_score})
            else:
                rich_scores[candidate_id] = mb["scores"]
                self._emit({"type": "score", "candidateId": candidate_id, "aggregate": mb["aggregate"]})

        # Final pick = max mean over full-eval archive (paretoScores)
        archive_best_id = best_id
        archive_best_score = best_score
        for id_, vector in pareto_scores.items():
            avg = mean_of_all(vector)
            if avg > archive_best_score + 1e-9:
                archive_best_id = id_
                archive_best_score = avg
        if archive_best_id != best_id and prompts_json.get(archive_best_id):
            best_id = archive_best_id
            best_score = archive_best_score
            best_prompt = Prompt.from_json(prompts_json[archive_best_id])

        report = {
            "optimizationId": optimization_id,
            "algorithm": self.name,
            "bestId": best_id,
            "acceptedIterations": accepted_iterations,
            "parents": parents,
            "scores": rich_scores,
            "paretoScores": pareto_scores,
            "prompts": prompts_json,
        }

        self._emit({"type": "done", "bestId": best_id, "bestScore": best_score})
        return {"bestPrompt": best_prompt, "report": report}

    def _pick_index(self, n: int, trial_means: Dict[str, List[float]], kind: str) -> int:
        """Discrete categorical pick for instruction or demo index.
        Default TPE; epsilon-greedy remains available for ablations."""
        if n <= 1:
            return 0

        observations = []
        for key, values in trial_means.items():
            i_part, d_part = key.split(":")
            part = i_part if kind == "i" else d_part
            try:
                index = int(part)
            except ValueError:
                continue
            observations.append({"index": index, "score": mean_of_all(values)})

        if self.config["searchStrategy"] == "tpe":
            return sample_categorical_tpe(n=n, observations=observations, random=self.random)

        if self.random.next() < self.config["epsilon"]:
            return self.random.int(n)

        averages = []
        for index in range(n):
            samples = [row["score"] for row in observations if row["index"] == index]
            averages.append(mean_of_all(samples) if samples else 0)
        best = 0
        for i in range(1, len(averages)):
            if averages[i] > averages[best]:
                best = i
        if not observations:
            return self.random.int(n)
        return best

    def _emit(self, event: Dict[str, Any]) -> None:
        if self.status_callback:
            self.status_callback(event)
