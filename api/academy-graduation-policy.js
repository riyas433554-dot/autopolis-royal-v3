export function validateTrainNextRequest(body = {}) {
  if (Object.prototype.hasOwnProperty.call(body, 'company_id')) {
    return {
      ok: false,
      status: 400,
      error: 'Training cannot hire an agent; use the separate hire action after interview eligibility.',
    };
  }
  return { ok: true };
}
