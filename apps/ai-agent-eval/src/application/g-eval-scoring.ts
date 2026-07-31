// Ports deepeval's calculate_weighted_summed_score (metrics/g_eval/utils.py):
// instead of trusting the single score digit a judge model reports, find that
// exact token in the completion's logprobs, weigh its close alternatives by
// their probability, and average. Falls back to the raw score whenever the
// provider didn't return logprobs at all (common outside OpenAI's own API).

export type ChatCompletionLogprobToken = {
  token: string;
  logprob: number;
  top_logprobs: Array<{ token: string; logprob: number }>;
};

export type ChatCompletionWithLogprobs = {
  choices: Array<{
    logprobs?: { content?: ChatCompletionLogprobToken[] | null } | null;
  }>;
};

const MIN_LOGPROB = Math.log(0.01);

export function calculateWeightedSummedScore(params: {
  rawScore: number;
  response: ChatCompletionWithLogprobs;
}): { score: number; usedLogprobWeighting: boolean } {
  const tokens = params.response.choices[0]?.logprobs?.content;
  if (!tokens) {
    return { score: params.rawScore, usedLogprobWeighting: false };
  }

  const scoreToken = tokens.find((token) => token.token.trim() === String(params.rawScore));
  if (!scoreToken) {
    return { score: params.rawScore, usedLogprobWeighting: false };
  }

  const linearProbabilityByScore = new Map<number, number>();
  let sumLinearProbability = 0;

  for (const candidate of scoreToken.top_logprobs) {
    if (candidate.logprob < MIN_LOGPROB) continue;
    const candidateToken = candidate.token.trim();
    if (!/^\d+$/.test(candidateToken)) continue;

    const linearProb = Math.exp(candidate.logprob);
    const candidateScore = Number(candidateToken);
    linearProbabilityByScore.set(
      candidateScore,
      (linearProbabilityByScore.get(candidateScore) ?? 0) + linearProb,
    );
    sumLinearProbability += linearProb;
  }

  if (sumLinearProbability === 0) {
    return { score: params.rawScore, usedLogprobWeighting: false };
  }

  let sumOfWeightedScores = 0;
  for (const [score, prob] of linearProbabilityByScore) {
    sumOfWeightedScores += score * prob;
  }

  return {
    score: sumOfWeightedScores / sumLinearProbability,
    usedLogprobWeighting: true,
  };
}
