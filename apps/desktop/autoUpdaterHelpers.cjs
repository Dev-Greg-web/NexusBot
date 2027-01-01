'use strict';

const fs = require('node:fs');
const path = require('node:path');

function formatUpdateError(err) {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  if (/\b404\b|latest\.yml|cannot find/i.test(raw)) {
    return 'Brak opublikowanego pliku latest.yml w GitHub Releases.';
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET|network/i.test(raw)) {
    return 'Brak połączenia z internetem podczas sprawdzania aktualizacji.';
  }
  return raw.slice(0, 180);
}

function stripSimpleHtml(text) {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<h1[^>]*>/gi, '# ')
    .replace(/<h2[^>]*>/gi, '## ')
    .replace(/<h3[^>]*>/gi, '### ')
    .replace(/<strong[^>]*>(.*?)<\/strong>/gi, '**$1**')
    .replace(/<b[^>]*>(.*?)<\/b>/gi, '**$1**')
    .replace(/<code[^>]*>(.*?)<\/code>/gi, '`$1`')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeReleaseNotes(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const cleaned = /<[a-z][\s\S]*>/i.test(raw) ? stripSimpleHtml(raw) : raw.trim();
    return cleaned || null;
  }
  if (Array.isArray(raw)) {
    const parts = raw
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return '';
        const note = typeof entry.note === 'string' ? entry.note : '';
        const cleaned = /<[a-z][\s\S]*>/i.test(note) ? stripSimpleHtml(note) : note.trim();
        if (!cleaned) return '';
        return entry.version ? `## v${String(entry.version).replace(/^v/i, '')}\n${cleaned}` : cleaned;
      })
      .filter(Boolean);
    return parts.length > 0 ? parts.join('\n\n') : null;
  }
  return null;
}

function readPackageVersionFallback() {
  try {
    const pkgPath = path.resolve(__dirname, '..', '..', 'package.json');
    if (fs.existsSync(pkgPath)) {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim();
      }
    }
  } catch {
    // Ignore fallback read errors
  }
  return '0.0.0';
}

module.exports = {
  formatUpdateError,
  stripSimpleHtml,
  normalizeReleaseNotes,
  readPackageVersionFallback,
};
