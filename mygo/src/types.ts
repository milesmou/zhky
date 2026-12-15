export interface Settings {
  endpoint: string;
  username: string;
  doctorId: string;
  doctorName: string;
}

export interface LoginInfo {
  userId: string;
  userName: string;
}

export interface ValidationIssue {
  regCode: string;
  name: string;
  examType: string;
  category: string;
  description: string;
  checkDate: string;
  signatureFileMissing?: true;
}

export interface SignatureRepairProgress {
  completed: number;
  total: number;
}

export interface SignatureRepairResult {
  regCode: string;
  status: "repaired" | "alreadyAvailable" | "failed";
  message: string | null;
}

export interface TaskHistoryRow {
  type: string;
  scope: string;
  startedAt: string;
  status: string;
  total: number;
  problems: number;
  duration: string;
}

export interface PersonSummary {
  regCode?: string;
  regName?: string;
  sex?: number;
  sexName?: string;
  age?: number;
  employerEnterpriseName?: string;
  customerName?: string;
  [key: string]: unknown;
}

export interface PersonListResponse {
  success: boolean;
  code?: number;
  msg?: string;
  data?: PersonSummary[] | null;
  total?: number;
}

export interface PersonDataResponse {
  success?: boolean;
  code?: number;
  msg?: string;
  data?: Record<string, any> | null;
}

export interface CachedQualityPerson {
  checkDate: string;
  summary: PersonSummary;
  detail: PersonDataResponse | null;
}

export interface HazardExcelRow {
  体检编号: string;
  姓名: string;
  套餐: string;
  监护种类: string;
  职业危害: string;
  备注: string;
  requiredHazards: string[];
}

export interface HazardCheckRow {
  status: string;
  regCode: string;
  name: string;
  packageName: string;
  monitoringType: string;
  expectedHazards: string;
  existingHazards: string;
  result: string;
}

export interface FlowCardRecordRow {
  id: string;
  fileName: string;
  importedBy: string;
  importedAt: string;
  importLog: string;
}

export interface CompareRow {
  status: string;
  regCode: string;
  name: string;
  idNo: string;
  difference: string;
}

export interface FileMeta {
  name: string;
  size: number;
}

export interface CompareFetchResult {
  success: boolean;
  data: PersonDataResponse | null;
  error: string | null;
}

export interface SmokingPersonRow {
  date: string;
  name: string;
  sex: string;
  age: number | null;
  dailyCigarettes: string;
  years: number;
  organization: string;
}
