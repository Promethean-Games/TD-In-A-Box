export function toLocalDateTimeInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
}

export function changeLocalTournamentDate(original: string, localDate: string): string {
  const updated = new Date(original);
  if (Number.isNaN(updated.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(localDate)) {
    throw new Error('Invalid tournament date.');
  }
  const [year, month, day] = localDate.split('-').map(Number);
  updated.setFullYear(year, month - 1, day);
  if (updated.getFullYear() !== year || updated.getMonth() !== month - 1 || updated.getDate() !== day) {
    throw new Error('Invalid tournament date.');
  }
  return updated.toISOString();
}
