import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { onFileDrop } from "mygo-runtime";
import { useApp, type PageId } from "./appContext";

export function useTaskIndicator(page: PageId, busy: boolean) {
  const { setTasks } = useApp();
  useEffect(() => {
    setTasks((tasks) => ({ ...tasks, [page]: busy }));
  }, [page, busy, setTasks]);
}

export function FilePanel({ extension, name, meta, busy, onSelect, children }: {
  extension: "xlsx" | "json";
  name: string;
  meta: string;
  busy: boolean;
  onSelect: (path: string) => Promise<void>;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const { notify } = useApp();
  const [reading, setReading] = useState(false);
  const locked = useRef(false);
  const select = async (path?: string) => {
    if (locked.current || busy) return;
    locked.current = true;
    setReading(true);
    try {
      const file = path ?? await api.openFileDialog({
        title: "选择 " + extension.toUpperCase() + " 文件",
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      });
      if (!file) return;
      if (!file.toLowerCase().endsWith("." + extension)) {
        notify("请选择 ." + extension + " 文件。", "warning");
        return;
      }
      await onSelect(file);
    } catch (error) {
      await api.logDetails("文件读取失败：" + String(error));
      notify("无法读取文件，请检查文件格式和访问权限。", "warning");
    } finally {
      locked.current = false;
      setReading(false);
    }
  };
  const handleDrop = useEffectEvent((paths: string[]) => {
    const node = panel.current;
    if (!node?.getClientRects().length || node.closest("[inert]") || document.querySelector(".modal-backdrop")) return;
    if (busy || reading) return;
    if (paths.length !== 1) notify("请一次拖入一个文件。", "warning");
    else void select(paths[0]);
  });
  useEffect(() => onFileDrop(({ paths }) => handleDrop(paths)), []);
  return (
    <section ref={panel} className="card file-card">
      <div className={"file-icon " + (extension === "xlsx" ? "green" : "blue")}>{extension.toUpperCase()}</div>
      <div className="file-info">
        <div className="file-name" title={name}>{reading ? "正在读取文件…" : name}</div>
        <div className="file-meta" title={meta}>{meta} · 可拖入文件</div>
      </div>
      <button type="button" className="btn btn-secondary" disabled={busy || reading} onClick={() => void select()}>
        {name.startsWith("尚未") ? "选择文件" : "更换文件"}
      </button>
      <fieldset disabled={reading} className="file-actions">{children}</fieldset>
    </section>
  );
}

export function Metrics({ items }: { items: {
  label: string;
  value: number;
  tone: "blue" | "success" | "warning" | "danger" | "accent-ink";
}[] }) {
  return (
    <div className="metrics">
      {items.map(({ label, value, tone }) => (
        <div key={label} style={{ color: "var(--" + tone + ")" }}>
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}

export function StatusTag({ text }: { text: string }) {
  const tone = /失败|错误/.test(text) ? "danger" : /^(通过|成功|已完成|一致)$/.test(text) ? "success" : "warning";
  return <span className="status-tag" style={{ color: "var(--" + tone + ")" }} title={text}>{text}</span>;
}

export interface TableColumn<T> {
  title: string;
  width?: string;
  render: (row: T, index: number) => ReactNode;
  align?: "left" | "center" | "right";
}

export function DataTable<T>({
  columns,
  rows,
  emptyText = "暂无记录",
  rowKey,
  minWidth,
}: {
  columns: TableColumn<T>[];
  rows: T[];
  emptyText?: string;
  rowKey: (row: T, index: number) => string;
  minWidth?: number;
}) {
  return (
    <div className="table-wrap">
      <table className="data-table" style={minWidth ? { minWidth } : undefined}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.title}
                style={{ width: column.width, textAlign: column.align ?? "left" }}
              >
                {column.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className="empty-cell" colSpan={columns.length}>
                <div className="empty-hint">
                  <svg viewBox="0 0 24 24" className="empty-icon" aria-hidden="true">
                    <path d="M3 13 7 5h10l4 8v6H3zM3 13h6l1 2h4l1-2h6" />
                  </svg>
                  {emptyText}
                </div>
              </td>
            </tr>
          ) : (
            rows.map((row, index) => (
              <tr key={rowKey(row, index)}>
                {columns.map((column) => (
                  <td
                    key={column.title}
                    onMouseEnter={({ currentTarget }) => {
                      currentTarget.title = currentTarget.textContent ?? "";
                    }}
                    style={{ textAlign: column.align ?? "left" }}
                  >
                    {column.render(row, index)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function CopyCode({ code }: { code: string }) {
  const { toast, notify } = useApp();
  const [busy, setBusy] = useState(false);

  const copy = async () => {
    if (!code.trim() || busy) return;
    setBusy(true);
    try {
      await api.writeClipboardText(code);
      toast("复制成功");
    } catch (error) {
      notify(`复制体检编号失败，请重试。\n${String(error)}`, "warning");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" className="code-cell" title={"复制体检编号 " + code} onClick={copy} disabled={busy || !code.trim()}>
      <span>{code}</span>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
        <rect x="5" y="5" width="9" height="9" rx="2" />
        <path d="M3 11H2V2h9v1" />
      </svg>
    </button>
  );
}

export function ProgressBar({ value }: { value: number }) {
  const safe = Math.max(0, Math.min(100, value));
  return (
    <div className="progress-track" role="progressbar" aria-valuenow={Math.round(safe)}>
      <div className="progress-fill" style={{ width: `${safe}%` }} />
    </div>
  );
}

export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <input
      className="input search-input"
      type="search"
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
