from __future__ import annotations

import uuid
from typing import Any, Callable, Dict, List, Optional

from ..policies import GEPA_MIN_DELTA, is_dominated, pick_best_with_ties, select_prompt_configuration_pareto
from ..prompt_configuration import DEFAULT_MODULE_ID, create_prompt_configuration
from ..random import Random
from ..utils import draw_minibatch, mean_of_all, prompts_equivalent, split_goldens

GEPA_TIE_TOLERANCE = 1e-9


class GEPA:
    name = "GEPA"

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        config = config or {}
        self.config = {
            "iterations": config.get("iterations", 5),
            "paretoSize": config.get("paretoSize", 3),
            "minibatchSize": config.get("minibatchSize", 8),
            "patience": config.get("patience", 3),
            "seed": config.get("seed", 1),
            "tieBreaker": config.get("tieBreaker", "prefer_child"),
        }
        if self.config["iterations"] < 1:
            raise ValueError("iterations must be >= 1")
        if self.config["minibatchSize"] < 1:
            raise ValueError("minibatchSize must be >= 1")
        if self.config["paretoSize"] < 1:
            raise ValueError("paretoSize must be >= 1")
        self.random = Random(self.config["seed"])
        self.scorer: Any = None
        self._rewriter: Any = None
        self.status_callback: Optional[Callable[[Dict[str, Any]], None]] = None

    def execute(self, prompt: Any, goldens: List[Dict[str, Any]]) -> Dict[str, Any]:
        if len(goldens) < 2:
            raise ValueError(f"GEPA requires at least 2 goldens, received {len(goldens)}.")
        if not self.scorer:
            raise ValueError("GEPA requires a scorer.")
        if not self._rewriter:
            raise ValueError("GEPA requires a rewriter.")

        optimization_id = str(uuid.uuid4())
        self._emit({"type": "start", "algorithm": self.name, "optimizationId": optimization_id})

        d_feedback, d_pareto = split_goldens(goldens, self.config["paretoSize"], self.random)

        root = create_prompt_configuration(prompts={DEFAULT_MODULE_ID: prompt}, id="candidate-0")

        configs: Dict[str, Dict[str, Any]] = {root["id"]: root}
        parents_by_id: Dict[str, Optional[str]] = {root["id"]: None}
        pareto_score_table: Dict[str, List[float]] = {}
        rich_scores: Dict[str, List[Dict[str, Any]]] = {}
        prompts_json: Dict[str, Any] = {root["id"]: prompt.to_json()}
        accepted_iterations: List[Dict[str, Any]] = []

        root_pareto = self._score_and_store(root, d_pareto, pareto_score_table, rich_scores)
        self._emit({"type": "score", "candidateId": root["id"], "aggregate": mean_of_all(root_pareto)})

        consecutive_rejections = 0
        candidate_counter = 0

        for iteration in range(1, self.config["iterations"] + 1):
            self._emit({
                "type": "progress", "algorithm": self.name, "stepIndex": iteration,
                "totalSteps": self.config["iterations"], "detail": f"GEPA iteration {iteration}/{self.config['iterations']}",
            })

            if not d_feedback:
                break

            parent_id = select_prompt_configuration_pareto(pareto_score_table, self.random)
            parent = configs[parent_id]
            minibatch = draw_minibatch(d_feedback, self.config["minibatchSize"], self.random)

            diagnosis = self.scorer.get_minibatch_feedback(parent, DEFAULT_MODULE_ID, minibatch)
            parent_mb = self.scorer.score_minibatch(parent, minibatch)

            child_prompt = self._rewriter.rewrite_from_diagnosis(parent["prompts"][DEFAULT_MODULE_ID], diagnosis)
            if prompts_equivalent(parent["prompts"][DEFAULT_MODULE_ID], child_prompt):
                self._emit({"type": "skipped", "candidateId": parent["id"], "reason": "Child prompt unchanged after rewrite"})
                continue

            candidate_counter += 1
            child_id = f"candidate-{candidate_counter}"
            child = create_prompt_configuration(
                id=child_id, parent=parent["id"], prompts={**parent["prompts"], DEFAULT_MODULE_ID: child_prompt},
            )
            prompts_json[child_id] = child_prompt.to_json()
            parents_by_id[child_id] = parent["id"]

            child_mb = self.scorer.score_minibatch(child, minibatch)
            if child_mb <= parent_mb:
                self._emit({"type": "skipped", "candidateId": child_id, "reason": "Minibatch score did not improve"})
                continue

            child_pareto = self._score_and_store(child, d_pareto, pareto_score_table, rich_scores, dry=True)
            parent_pareto = pareto_score_table[parent["id"]]
            accepted = self._should_accept_child(child_pareto, parent_pareto, pareto_score_table)

            if not accepted:
                consecutive_rejections += 1
                self._emit({
                    "type": "rejected", "candidateId": child_id, "bestId": parent["id"],
                    "delta": mean_of_all(child_pareto) - mean_of_all(parent_pareto),
                })
                if consecutive_rejections >= self.config["patience"]:
                    self._emit({"type": "phase", "algorithm": self.name, "phase": "early_stop", "message": f"patience={self.config['patience']}"})
                    break
                continue

            consecutive_rejections = 0
            configs[child_id] = child
            pareto_score_table[child_id] = child_pareto
            # prune dominated archive members
            for config_id in list(pareto_score_table.keys()):
                if config_id == child_id:
                    continue
                if is_dominated(pareto_score_table[config_id], child_pareto, GEPA_MIN_DELTA):
                    del pareto_score_table[config_id]

            before = mean_of_all(parent_pareto)
            after = mean_of_all(child_pareto)
            accepted_iterations.append({
                "iteration": iteration, "beforeId": parent["id"], "afterId": child_id,
                "beforeScore": before, "afterScore": after, "delta": after - before,
            })
            self._emit({"type": "score", "candidateId": child_id, "aggregate": after})
            self._emit({"type": "accepted", "beforeId": parent["id"], "afterId": child_id, "delta": after - before})

        if not pareto_score_table:
            raise ValueError("GEPA finished without Pareto scores.")

        totals = {id_: mean_of_all(vector) for id_, vector in pareto_score_table.items()}
        tie_result = pick_best_with_ties(
            totals=totals, parents_by_id=parents_by_id, random=self.random,
            tie_tolerance=GEPA_TIE_TOLERANCE, policy=self.config["tieBreaker"],
        )
        chosen_id = tie_result["chosenId"]
        tied_ids = tie_result["tiedIds"]
        max_score = tie_result["maxScore"]
        if len(tied_ids) > 1:
            self._emit({
                "type": "tie", "candidateId": chosen_id, "score": max_score,
                "detail": f"tie among {len(tied_ids)} configs; policy={self.config['tieBreaker']}",
            })

        best_config = configs.get(chosen_id, root)
        # Ensure rich scores exist for archive members scored only as vectors
        for id_, vector in pareto_score_table.items():
            if id_ not in rich_scores:
                rich_scores[id_] = [
                    {
                        "goldenId": d_pareto[index]["id"] if index < len(d_pareto) else f"pareto-{index}",
                        "goldenIndex": index,
                        "input": d_pareto[index]["input"] if index < len(d_pareto) else "",
                        "expectedOutput": d_pareto[index].get("groundTruth") if index < len(d_pareto) else None,
                        "actualOutput": "",
                        "scoresByMetric": {"aggregate": aggregate},
                        "aggregate": aggregate,
                        "metrics": [],
                    }
                    for index, aggregate in enumerate(vector)
                ]

        report = {
            "optimizationId": optimization_id,
            "algorithm": self.name,
            "bestId": chosen_id,
            "acceptedIterations": accepted_iterations,
            "parents": parents_by_id,
            "scores": rich_scores,
            "paretoScores": dict(pareto_score_table),
            "prompts": prompts_json,
        }

        self._emit({"type": "done", "bestId": chosen_id, "bestScore": max_score})
        return {"bestPrompt": best_config["prompts"][DEFAULT_MODULE_ID], "report": report}

    def _should_accept_child(self, child_scores: List[float], parent_scores: List[float], archive: Dict[str, List[float]]) -> bool:
        if is_dominated(child_scores, parent_scores, GEPA_MIN_DELTA):
            return False
        for existing in archive.values():
            if is_dominated(child_scores, existing, GEPA_MIN_DELTA):
                return False
        return True

    def _score_and_store(
        self, configuration: Dict[str, Any], d_pareto: List[Dict[str, Any]],
        pareto_score_table: Dict[str, List[float]], rich_scores: Dict[str, List[Dict[str, Any]]], dry: bool = False,
    ) -> List[float]:
        prompt = configuration["prompts"][DEFAULT_MODULE_ID]
        scored = self.scorer.score_prompt(configuration["id"], prompt, d_pareto)
        rich_scores[configuration["id"]] = scored["scores"]
        if not dry:
            pareto_score_table[configuration["id"]] = [row["aggregate"] for row in scored["scores"]]
        return [row["aggregate"] for row in scored["scores"]]

    def _emit(self, event: Dict[str, Any]) -> None:
        if self.status_callback:
            self.status_callback(event)
