import { createContext, useContext } from "react";
import type { LoginInfo, Settings, TaskHistoryRow } from "./types";

export type PageId =
  | "quality"
  | "hazard"
  | "flowcard"
  | "compare"
  | "history";

export type ModalKind = "info" | "warning" | "success" | "question";

export interface AppContextValue {
  setTasks: React.Dispatch<React.SetStateAction<Partial<Record<PageId, boolean>>>>;
  settings: Settings;
  setSettings: (settings: Settings) => void;
  password: string;
  setPassword: (password: string) => void;
  user: LoginInfo | null;
  setUser: (user: LoginInfo | null) => void;
  serviceStatus: string;
  setServiceStatus: (status: string) => void;
  history: TaskHistoryRow[];
  recordHistory: (row: TaskHistoryRow) => Promise<void>;
  clearHistory: () => Promise<void>;
  toast: (message: string) => void;
  notify: (message: string, kind?: ModalKind) => void;
  confirm: (message: string, kind?: ModalKind) => Promise<boolean>;
  openSettings: () => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error("AppContext 未初始化");
  return context;
}
