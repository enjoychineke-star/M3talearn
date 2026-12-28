/**
 * Rubric-based essay evaluation.
 * Evaluates student submissions across 4 core dimensions:
 * 1. Content & Relevance (10)
 * 2. Organization & Structure (10)
 * 3. Expression & Vocabulary (10)
 * 4. Mechanical Accuracy (10)
 * Total: 40 marks -> Indicative Band A, B, C, D, or F.
 */

export interface CriterionFeedback {
  readonly score: number;
  readonly maxScore: number;
  readonly comment: string;
}

export interface RubricEvaluation {
  readonly totalScore: number;
  readonly maxScore: number;
  readonly band: 'A' | 'B' | 'C' | 'D' | 'F';
  readonly bandLabel: string;
  readonly criteria: {
    readonly content: CriterionFeedback;
    readonly organization: CriterionFeedback;
    readonly expression: CriterionFeedback;
    readonly accuracy: CriterionFeedback;
  };
  readonly recommendations: readonly string[];
}

export function evaluateEssay(content: string, promptText: string, maxWords = 600): RubricEvaluation {
  const words = content.trim().split(/\s+/).filter((w) => w.length > 0);
  const wordCount = words.length;
  const paragraphs = content.split(/\n\s*\n/).filter((p) => p.trim().length > 0);

  // Base rubric marks across 4 criteria
  let contentScore = 7;
  let orgScore = 6;
  let exprScore = 7;
  let accScore = 8;

  const promptKeywords = promptText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 3);

  const contentLower = content.toLowerCase();
  const matchedKeywords = promptKeywords.filter((k) => contentLower.includes(k));
  const keywordRatio = promptKeywords.length > 0 ? matchedKeywords.length / promptKeywords.length : 1;

  if (keywordRatio > 0.6) contentScore += 2;
  else if (keywordRatio < 0.2) contentScore -= 3;

  // 1. Content & Relevance (0 - 10)
  if (wordCount < 50) {
    contentScore = Math.min(contentScore, 1);
    orgScore = Math.min(orgScore, 1);
    exprScore = Math.min(exprScore, 2);
    accScore = Math.min(accScore, 2);
  } else if (wordCount < 100) {
    contentScore = Math.min(contentScore, 3);
    orgScore = Math.min(orgScore, 3);
  } else if (wordCount < 250) {
    contentScore = Math.min(contentScore, 6);
  }
  contentScore = Math.min(10, Math.max(1, contentScore));

  const contentComment =
    contentScore >= 8
      ? 'Thoroughly addresses the prompt with relevant arguments and supporting details.'
      : contentScore >= 5
        ? 'Addresses the main idea, but needs deeper elaboration or more specific examples.'
        : 'Underdeveloped response or strays from the main topic.';

  // 2. Organization (0 - 10)
  if (paragraphs.length >= 3) orgScore += 2;
  if (paragraphs.length >= 4 && paragraphs.length <= 7) orgScore += 1;
  if (paragraphs.length < 2) orgScore -= 3;
  orgScore = Math.min(10, Math.max(1, orgScore));

  const orgComment =
    orgScore >= 8
      ? 'Well-structured with clear introduction, body paragraphs, and conclusion.'
      : orgScore >= 5
        ? 'Basic organization is present; paragraph transitions could be smoother.'
        : 'Lacks distinct paragraph structure or logical progression.';

  // 3. Expression & Vocabulary (0 - 10)
  const uniqueWords = new Set(words.map((w) => w.toLowerCase()));
  const lexicalDiversity = wordCount > 0 ? uniqueWords.size / wordCount : 0;
  if (lexicalDiversity > 0.5) exprScore += 2;
  else if (lexicalDiversity < 0.3) exprScore -= 2;
  exprScore = Math.min(10, Math.max(1, exprScore));

  const exprComment =
    exprScore >= 8
      ? 'Rich vocabulary and varied sentence structures used effectively.'
      : exprScore >= 5
        ? 'Clear expression, though some word choices and phrasing are repetitive.'
        : 'Limited vocabulary with noticeable repetitive patterns.';

  // 4. Mechanical Accuracy (0 - 10)
  const sentenceEndings = (content.match(/[.!?]/g) || []).length;
  if (sentenceEndings < 3 && wordCount > 50) accScore -= 3;
  accScore = Math.min(10, Math.max(1, accScore));

  const accComment =
    accScore >= 8
      ? 'Strong grasp of grammar, punctuation, and mechanics throughout.'
      : 'Satisfactory mechanics with occasional punctuation or agreement issues.';

  const totalScore = contentScore + orgScore + exprScore + accScore;

  let band: 'A' | 'B' | 'C' | 'D' | 'F' = 'C';
  let bandLabel = 'Credit';
  if (totalScore >= 32) {
    band = 'A';
    bandLabel = 'Excellent';
  } else if (totalScore >= 26) {
    band = 'B';
    bandLabel = 'Very Good';
  } else if (totalScore >= 20) {
    band = 'C';
    bandLabel = 'Credit';
  } else if (totalScore >= 14) {
    band = 'D';
    bandLabel = 'Pass';
  } else {
    band = 'F';
    bandLabel = 'Needs Improvement';
  }

  const recommendations: string[] = [];
  if (paragraphs.length < 3) recommendations.push('Organize your ideas into at least 3 distinct paragraphs: Introduction, Body, and Conclusion.');
  if (wordCount < maxWords * 0.5) recommendations.push(`Aim to expand your points closer to the target word count (around ${maxWords} words).`);
  if (keywordRatio < 0.4) recommendations.push('Ensure each paragraph directly ties back to the central theme of the prompt.');

  return {
    totalScore,
    maxScore: 40,
    band,
    bandLabel,
    criteria: {
      content: { score: contentScore, maxScore: 10, comment: contentComment },
      organization: { score: orgScore, maxScore: 10, comment: orgComment },
      expression: { score: exprScore, maxScore: 10, comment: exprComment },
      accuracy: { score: accScore, maxScore: 10, comment: accComment },
    },
    recommendations,
  };
}
