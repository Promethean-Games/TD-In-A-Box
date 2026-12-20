function normalizeRosterName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function hasRosterName(names: readonly string[], name: string): boolean {
  const normalized = normalizeRosterName(name);
  return normalized.length > 0 && names.some((existing) => normalizeRosterName(existing) === normalized);
}

export function getNumberedRosterName(names: readonly string[], name: string): string {
  const base = name.trim();
  let suffix = 2;
  while (hasRosterName(names, `${base}${suffix}`)) suffix += 1;
  return `${base}${suffix}`;
}
