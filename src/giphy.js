// Turns a word or phrase into a GIF with GIPHY's Translate endpoint.
// GIPHY's rules: call it straight from the browser, send the words as typed, load media from the exact
// address it returns, store nothing, and show "Powered By GIPHY".
const KEY = import.meta.env?.VITE_GIPHY_KEY || '';
const RATING = 'pg';
const WAIT_MS = 8000;

export const hasGiphy = Boolean(KEY);

export async function translate(words) {
  const query = new URLSearchParams({ api_key: KEY, s: words, rating: RATING });
  let response;
  try {
    response = await fetch(`https://api.giphy.com/v1/gifs/translate?${query}`, { signal: AbortSignal.timeout(WAIT_MS) });
  } catch { throw new Error('Could not reach GIPHY. Try again.'); }
  if (response.status === 429) throw new Error('The GIF limit for this hour is used up. The other reactions still work.');
  if (!response.ok) throw new Error('GIPHY is not working right now.');
  const { data } = await response.json().catch(() => ({}));
  const image = data?.images?.fixed_width;
  if (!image?.url) throw new Error('No GIF for that. Try other words.');
  return { src: image.webp || image.url, still: data.images.fixed_width_still?.url || '', w: Number(image.width), h: Number(image.height), text: words };
}
