import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { useApp, type PageId } from "./appContext";

export function PageActions({ page, children }: { page: PageId; children: ReactNode }) {
  const { activePage, pageActionsHost } = useApp();
  if (activePage !== page || !pageActionsHost) return null;
  return createPortal(children, pageActionsHost);
}

export function StatCard({
  label,
  value,
  accent,
  glyph,
}: {
  label: string;
  value: string | number;
  accent?: string;
  glyph?: string;
}) {
  return (
    <div className="card stat-card">
      {glyph ? (
        <div
          className="stat-icon"
          style={accent ? { color: accent, background: `${accent}14` } : undefined}
        >
          {glyph}
        </div>
      ) : null}
      <div className="stat-body">
        <div className="stat-label">{label}</div>
        <div className="stat-value" style={{ color: accent }}>
          {value}
        </div>
      </div>
    </div>
  );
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
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row, index) => (
              <tr key={rowKey(row, index)}>
                {columns.map((column) => (
                  <td key={column.title} style={{ textAlign: column.align ?? "left" }}>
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
    <span className="code-cell">
      <span>{code}</span>
      <button
        type="button"
        className="icon-button"
        title="复制体检编号"
        onClick={copy}
        disabled={!code.trim()}
      >
        ⧉
      </button>
    </span>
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
