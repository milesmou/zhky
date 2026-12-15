import { Channel } from "mygo-runtime";
import { Backend, events, type DialogFilter, type UpdaterStatus } from "./mygo";
import type {
  CompareFetchResult,
  FileMeta,
  FlowCardRecordRow,
  LoginInfo,
  PersonDataResponse,
  PersonListResponse,
  Settings,
  SignatureRepairProgress,
  SignatureRepairResult,
  TaskHistoryRow,
} from "./types";

export type { DialogFilter, UpdaterStatus };

export function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

function base64ToBytes(base64: string): number[] {
  const binary = atob(base64);
  const bytes = new Array<number>(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: number[]): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.slice(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export type ThemeMode = "system" | "light" | "dark";

export const api = {
  getTheme: async (): Promise<ThemeMode> => {
    const mode = await Backend.getTheme();
    return mode === "light" || mode === "dark" ? mode : "system";
  },
  setTheme: (mode: ThemeMode) => Backend.setTheme(mode),
  getSettings: (): Promise<Settings> => Backend.getSettings(),
  saveSettings: (settings: Settings) => Backend.saveSettings(settings),
  getPassword: () => Backend.getPassword(),
  savePassword: (password: string) => Backend.savePassword(password),
  getHistory: (): Promise<TaskHistoryRow[]> => Backend.getHistory(),
  saveHistory: (rows: TaskHistoryRow[]) => Backend.saveHistory(rows),
  logError: (message: string) => Backend.logError(message),
  logDetails: (message: string) => Backend.logErrorDetails(message),
  readBinaryFile: async (path: string): Promise<number[]> => {
    const base64 = await Backend.readBinaryFile(path);
    return base64ToBytes(base64);
  },
  writeBinaryFile: (path: string, bytes: number[]) =>
    Backend.writeBinaryFile(path, bytesToBase64(bytes)),
  readTextFile: (path: string) => Backend.readTextFile(path),
  writeTextFile: (path: string, content: string) => Backend.writeTextFile(path, content),
  getFileMeta: (path: string): Promise<FileMeta> => Backend.getFileMeta(path),
  showNotification: (title: string, body: string) => Backend.showNotification(title, body),
  openHealthRecord: () => Backend.openHealthRecord(),
  writeClipboardText: (text: string) => Backend.writeClipboardText(text),
  openFileDialog: (options: { title: string; filters?: DialogFilter[] }) =>
    Backend.openFileDialog(options.title, options.filters ?? []),
  saveFileDialog: (options: {
    title: string;
    defaultPath?: string;
    filters?: DialogFilter[];
  }) => Backend.saveFileDialog(options.title, options.defaultPath ?? "", options.filters ?? []),
  configure: (endpoint: string) => Backend.configure(endpoint),
  login: (username: string, password: string): Promise<LoginInfo> =>
    Backend.login(username, password),
  ensureAuth: (username: string, password: string): Promise<LoginInfo | null> =>
    Backend.ensureAuth(username, password),
  fetchPersonList: (
    date: string,
    dateType: string,
    inquiryState: string,
    doctorId: string,
  ): Promise<PersonListResponse> =>
    Backend.fetchPersonList(
      date,
      dateType,
      inquiryState,
      doctorId,
    ) as unknown as Promise<PersonListResponse>,
  fetchPerson: (regCode: string): Promise<PersonDataResponse> =>
    Backend.fetchPerson(regCode) as unknown as Promise<PersonDataResponse>,
  fetchPersonForCompare: async (regCode: string): Promise<CompareFetchResult> => {
    const res = await Backend.fetchPersonForCompare(regCode);
    return {
      success: res.success,
      data: (res.data as PersonDataResponse | undefined) ?? null,
      error: res.error ?? null,
    };
  },
  checkSignature: (regCode: string, signatureFileId: string) =>
    Backend.checkSignature(regCode, signatureFileId),
  repairMissingSignatures: async (
    path: string,
    regCodes: string[],
    onProgress: (progress: SignatureRepairProgress) => void,
  ): Promise<SignatureRepairResult[]> => {
    const channel = new Channel<SignatureRepairProgress>(onProgress);
    const results = await Backend.repairMissingSignatures(path, regCodes, channel);
    return results.map((item) => ({
      regCode: item.regCode,
      status: item.status as SignatureRepairResult["status"],
      message: item.message ?? null,
    }));
  },
  cancelSignatureRepair: () => Backend.cancelSignatureRepair(),
  fetchFlowCardRecords: (pageSize = 10) => Backend.fetchFlowCardRecords(pageSize),
  importFlowCard: (path: string) => Backend.importFlowCard(path),
  cancelFlowCardImport: () => Backend.cancelFlowCardImport(),
  onFlowCardUpload: (listener: (percent: number) => void) => events.flowcardUpload.on(listener),

  // MyGo official updater controls
  getUpdaterStatus: () => Backend.getUpdaterStatus(),
  installUpdate: () => Backend.installUpdate(),
  cancelUpdate: () => Backend.cancelUpdate(),
  restartForUpdate: () => Backend.restartForUpdate(),
  checkForUpdates: () => Backend.checkForUpdates(),
  setAutomaticUpdateChecks: (enabled: boolean) => Backend.setAutomaticUpdateChecks(enabled),
  setAutomaticUpdateDownloads: (enabled: boolean) => Backend.setAutomaticUpdateDownloads(enabled),
  onUpdaterState: (listener: (status: UpdaterStatus) => void) => events.updaterState.on(listener),
};

export function mapFlowCardRecords(response: Record<string, any>): {
  rows: FlowCardRecordRow[];
  total: number;
} {
  const rows = Array.isArray(response.data) ? response.data : [];
  return {
    rows: rows.map((row: Record<string, any>) => ({
      id: String(row.id ?? ""),
      fileName: String(row.importFileName ?? ""),
      importedBy: String(row.createdByName ?? ""),
      importedAt: formatServerTime(Number(row.whenCreated ?? 0)),
      importLog: String(row.importlog ?? ""),
    })),
    total: Number(response.total ?? rows.length),
  };
}

export function formatServerTime(unixMilliseconds: number): string {
  if (!Number.isFinite(unixMilliseconds) || unixMilliseconds <= 0) return "—";
  const date = new Date(unixMilliseconds);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}
