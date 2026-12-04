const INCOMPLETE_STATUS_LINE = /^\\s*(?:\\*\\*)?(?:completion\\s+status|status)(?:\\*\\*)?\\s*:\\s*(?:partial|incomplete|blocked)\\b/im;
const UNABLE_TO_COMPLETE = /\\b(?:i was unable to complete|unable to complete the assigned task)\\b/i;
const UNMET_ACCEPTANCE = /\\bacceptance criteria\\b.{0,80}\\b(?:unmet|not met|not satisfied)\\b/i;
const REQUIRED_ITEM_MISSING = /\\brequired\\b.{0,100}\\bnot\\s+(?:created|added|written|implemented|completed|done|executed)\\b/i;

export function isExplicitlyIncomplete(output) {
  if (typeof output !== 'string' || !output.trim()) return false;
  return INCOMPLETE_STATUS_LINE.test(output)
    || UNABLE_TO_COMPLETE.test(output)
    || UNMET_ACCEPTANCE.test(output)
    || REQUIRED_ITEM_MISSING.test(output);
}
