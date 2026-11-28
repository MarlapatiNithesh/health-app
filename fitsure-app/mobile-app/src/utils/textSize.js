// Text size the member chose. Every size in the app is in rem, so changing the root size scales everything.

const KEY = 'fitsure_text_size';
export const TEXT_SIZES = [
  { value: 'normal', label: 'Normal', px: 16 },
  { value: 'large', label: 'Large', px: 19 },
  { value: 'xlarge', label: 'Extra large', px: 22 },
];

export function getTextSize() {
  try { return localStorage.getItem(KEY) || 'large'; } catch { return 'large'; }
}

export function applyTextSize(value = getTextSize()) {
  const size = TEXT_SIZES.find((s) => s.value === value) ?? TEXT_SIZES[1];
  document.documentElement.style.fontSize = `${size.px}px`;
  try { localStorage.setItem(KEY, size.value); } catch { /* the choice just will not be remembered */ }
}
