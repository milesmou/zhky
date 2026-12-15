import { useId, useRef, useState } from "react";
import { formatDate, isValidDate, today } from "./utils";

interface DateFieldProps {
  label: string;
  value: string;
  onChange: (date: string) => void;
}

export default function DateField({ label, value, onChange }: DateFieldProps) {
  const id = useId();
  const calendar = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const max = today();
  const [month, setMonth] = useState(max.slice(0, 7));
  const [year, number] = month.split("-").map(Number);
  const first = new Date(year, number - 1, 1).getDay();
  const count = new Date(year, number, 0).getDate();
  const valid = isValidDate(value) && value <= max;

  const choose = (date: string) => {
    onChange(date);
    calendar.current?.hidePopover();
    input.current?.focus();
  };

  return (
    <div className="date-field">
      <input
        ref={input}
        className="input"
        aria-label={label}
        aria-invalid={!valid}
        placeholder="YYYY-MM-DD"
        maxLength={10}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            trigger.current?.click();
          }
        }}
      />
      <button
        type="button"
        ref={trigger}
        className="calendar-trigger"
        aria-label={"选择" + label}
        popoverTarget={id}
        onClick={() => setMonth((valid ? value : max).slice(0, 7))}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M7 2v6m10-6v6M3 11h18" />
        </svg>
      </button>
      <div id={id} ref={calendar} popover="auto" className="date-calendar" aria-label={label}>
        <div className="calendar-heading">
          <button type="button" aria-label="上个月" disabled={month === "1000-01"}
            onClick={() => setMonth(formatDate(new Date(year, number - 2, 1)).slice(0, 7))}>‹</button>
          <strong>{year}年{number}月</strong>
          <button type="button" aria-label="下个月" disabled={month >= max.slice(0, 7)}
            onClick={() => setMonth(formatDate(new Date(year, number, 1)).slice(0, 7))}>›</button>
        </div>
        <div className="calendar-days">
          {Array.from("日一二三四五六", (day) => <span key={day}>{day}</span>)}
          {Array.from({ length: count }, (_, index) => {
            const date = formatDate(new Date(year, number - 1, index + 1));
            return (
              <button key={date} type="button" aria-label={date} aria-pressed={date === value}
                style={index === 0 ? { gridColumnStart: first + 1 } : undefined}
                disabled={date > max} onClick={() => choose(date)}>
                {index + 1}
              </button>
            );
          })}
        </div>
        <div className="calendar-heading">
          <button type="button" onClick={() => choose("")}>清空</button>
          <button type="button" onClick={() => choose(today())}>今天</button>
        </div>
      </div>
    </div>
  );
}
