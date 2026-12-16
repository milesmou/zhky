import type { FlowCardRecordRow } from "./types";

type Outcome = "成功" | "失败" | "待确认";

export function importOutcome(
  rows: FlowCardRecordRow[],
  previous: Set<string>,
  fileName: string,
  operator: string,
): Outcome | undefined {
  const name = fileName.trim();
  if (!name) return "待确认";
  const candidates = rows.filter((row) =>
    row.id && !previous.has(row.id) && row.fileName.trim() === name,
  );
  if (!candidates.length) return;

  // 服务器显示的导入人可能与登录名不同，仅在多条新增记录同名时用于区分。
  const matches = candidates.length === 1 ? candidates : candidates.filter((row) =>
    operator.trim() && row.importedBy.trim() === operator.trim(),
  );
  if (matches.length !== 1) return "待确认";
  const log = matches[0].importLog.trim();
  if (!log) return;
  if (/^导入成功[！!。]?$/.test(log)) return "成功";
  if (/^(?:导入失败|部分失败|导入异常|导入出错|失败[:：])/.test(log)) return "失败";
}

export async function watchImport(
  read: () => Promise<FlowCardRecordRow[]>,
  previous: Set<string>,
  fileName: string,
  operator: string,
  signal: AbortSignal,
  interval = 3000,
  timeout = 10 * 60 * 1000,
): Promise<Outcome> {
  const deadline = Date.now() + timeout;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: () => void = () => {};
  const stopped = new Promise<void>((resolve) => { wake = resolve; });
  signal.addEventListener("abort", wake, { once: true });
  const limit = setTimeout(wake, timeout);
  try {
    while (!signal.aborted && Date.now() < deadline) {
      const rows = await Promise.race([read(), stopped]);
      if (!rows || signal.aborted || Date.now() >= deadline) break;
      const result = importOutcome(rows, previous, fileName, operator);
      if (result) return result;
      const delay = new Promise<void>((resolve) => { timer = setTimeout(resolve, interval); });
      if (await Promise.race([delay.then(() => true), stopped]) !== true) break;
    }
    return "待确认";
  } finally {
    clearTimeout(timer);
    clearTimeout(limit);
    signal.removeEventListener("abort", wake);
  }
}
