export type FeedKeywordMode = 'all' | 'any';

function normalize(value: string): string {
  return value.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function matchesFeedKeywords(text: string, keywords: string[], mode: FeedKeywordMode): boolean {
  const terms = keywords.map(normalize).filter(Boolean);
  if (!terms.length) return true;
  const content = normalize(text);
  const matches = (term: string) => {
    const literal = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^\\p{L}\\p{M}\\p{N}])${literal}(?=$|[^\\p{L}\\p{M}\\p{N}])`, 'u').test(content);
  };
  return mode === 'all' ? terms.every(matches) : terms.some(matches);
}
