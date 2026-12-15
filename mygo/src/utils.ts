export function today(): string {
  return formatDate(new Date());
}

export function formatDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isValidDate(value: string): boolean {
  return value >= "1000-01-01" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    formatDate(new Date(value + "T00:00:00")) === value;
}

export function addDays(dateText: string, offset: number): string {
  const [year, month, day] = dateText.split("-").map(Number);
  return formatDate(new Date(year, month - 1, day + offset));
}

export function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function formatDuration(elapsedMs: number): string {
  const totalSeconds = elapsedMs / 1000;
  if (totalSeconds >= 60) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = Math.floor(totalSeconds % 60);
    return `${minutes}分${pad(seconds)}秒`;
  }
  return `${Math.max(1, Math.ceil(totalSeconds))}秒`;
}

export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(2).replace(/\.?0+$/, "")} MB`;
  }
  return `${Math.max(1, bytes / 1024).toFixed(2).replace(/\.?0+$/, "")} KB`;
}

export function formatClock(date = new Date()): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatNow(date = new Date()): string {
  return `${formatDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(
    date.getSeconds(),
  )}`;
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function escapeTxt(value: string): string {
  return value.replace(/\t/g, " ").replace(/\r/g, " ").replace(/\n/g, " ");
}

export function matchesSearch(searchText: string, ...fields: string[]): boolean {
  const search = searchText.trim().toLowerCase();
  if (!search) return true;
  return fields.some((field) => field.toLowerCase().includes(search));
}

export function distinctIgnoreCase(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}
