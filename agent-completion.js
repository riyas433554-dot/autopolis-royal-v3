const STATUS_LINE = /^\s*(?:#{1,6}\s*)?(?:[-*+]\s*)?(?:\*\*)?(?:completion\s+status|status)\s*:?(?:\*\*)?\s*:?\s*(.+)$/gim;
const UNABLE_TO_COMPLETE = /\b(?:i was unable to complete|unable to complete the assigned task)\b/i;
const UNMET_ACCEPTANCE = /\bacceptance criteria\b.{0,80}\b(?:unmet|not met|not satisfied)\b/i;
const REQUIRED_ITEM_MISSING = /\brequired\b.{0,100}\bnot\s+(?:created|added|written|implemented|completed|done|executed)\b/i;

export function isExplicitlyIncomplete(output) {
  if (typeof output !== 'string' || !output.trim()) return false;
  const statuses = [...output.matchAll(STATUS_LINE)];
  if (statuses.length) {
    const finalStatus = statuses.at(-1)[1].trim();
    if (!/^complete(?:\b|$)/i.test(finalStatus)) return true;
  }
  return UNABLE_TO_COMPLETE.test(output)
    || UNMET_ACCEPTANCE.test(output)
    || REQUIRED_ITEM_MISSING.test(output);
}
