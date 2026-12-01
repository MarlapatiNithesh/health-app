// "Type 2 diabetes, hypertension": later items read as a sentence unless they
// start with an acronym ("HIV") or a second capital.
export const sentenceJoin = (names) => names
  .map((name, index) => (index > 0 && /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name))
  .join(', ');

export const round1 = (value) => (value == null ? null : Math.round(Number(value) * 10) / 10);
