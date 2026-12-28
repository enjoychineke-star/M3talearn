/** Rough token count for English and maths text: about three characters per token, rounded up. */
export const estimateTokens = (chars: number): number => Math.ceil(chars / 3);
