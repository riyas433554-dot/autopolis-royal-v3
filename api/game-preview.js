const MAX_GAME_PREVIEW_BYTES = 200 * 1024;
const GAME_PREVIEW_CSP = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'\">";

export function prepareInteractivePreviewHtml(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Playable interactive preview HTML is required');
  const html = value.trim();
  if (Buffer.byteLength(html, 'utf8') > MAX_GAME_PREVIEW_BYTES) throw new Error('Interactive preview HTML exceeds 200 KB');
  if (!/<html\b/i.test(html)) throw new Error('Game preview must be a complete HTML document');
  if (!/<canvas\b|<svg\b|role\s*=\s*["']application["']|data-game-control/i.test(html)) {
    throw new Error('Game preview must contain a canvas, SVG or interactive game surface');
  }
  if (/<iframe\b|<object\b|<embed\b/i.test(html)) throw new Error('Game preview iframes, objects and embeds are not accepted');
  if (/<script\b[^>]*\bsrc\s*=/i.test(html)) throw new Error('Game preview external scripts are not accepted; inline the code');
  if (/<link\b[^>]*\bhref\s*=\s*["']https?:/i.test(html)) throw new Error('Game preview external stylesheets are not accepted');
  if (/\son[a-z]+\s*=/i.test(html) || /javascript\s*:/i.test(html)) throw new Error('Inline event attributes and javascript URLs are not accepted');
  if (/<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.test(html)) throw new Error('Game preview redirects are not accepted');
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, match => match + GAME_PREVIEW_CSP);
  return html.replace(/<html\b[^>]*>/i, match => match + "<head>" + GAME_PREVIEW_CSP + "</head>");
}

export function prepareGamePreviewHtml(value) {
  return prepareInteractivePreviewHtml(value);
}
