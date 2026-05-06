import axios from "axios";

const api = axios.create({
  baseURL: "/api",
});

export interface AutoResult {
  id: string;
  accountEmail: string;
  appDate: string;
  role: string;
  company: string;
  source: string;
  recruiterEmail: string;
  website: string;
  status: string;
  timestamp: string;
}

export const getAuthUrl = async (): Promise<string> => {
  const { data } = await api.get("/auth/url");
  return data.url;
};

export const findEmail = async (company: string): Promise<{ email: string | null; source: string | null; domain: string | null }> => {
  const { data } = await api.post("/find-email", { company });
  return data;
};

export const getTemplate = async (): Promise<{ subject: string; body: string }> => {
  const { data } = await api.get("/templates");
  return data;
};

export const saveTemplate = async (subject: string, body: string): Promise<void> => {
  await api.post("/templates", { subject, body });
};

export const gisExchange = async (code: string): Promise<void> => {
  await api.post("/auth/gis-exchange", { code });
};

export const getAuthStatus = async (): Promise<{ authenticated: boolean; email?: string; name?: string }> => {
  const { data } = await api.get("/auth/status");
  return data;
};

export const testSheet = async (sheetId: string): Promise<{ ok: boolean; title?: string; error?: string }> => {
  const { data } = await api.post("/test-sheet", { sheetId });
  return data;
};

export const runAutomation = async (sourceSheetId: string, trackerSheetId?: string) => {
  const { data } = await api.post("/automation/run", { sourceSheetId, trackerSheetId });
  return data;
};

export const checkReplies = async (accountEmail?: string): Promise<{ replies: Record<string, boolean> }> => {
  const q = accountEmail ? `?email=${encodeURIComponent(accountEmail)}` : "";
  const { data } = await api.get(`/check-replies${q}`);
  return data;
};

export const getSheetCandidate = async (sheetId: string): Promise<{ name: string | null; email: string | null }> => {
  const { data } = await api.get(`/sheet-candidate?sheetId=${encodeURIComponent(sheetId)}`);
  return data;
};

export const getPreviewRow = async (sheetId: string): Promise<{
  role: string | null;
  company: string | null;
  headers?: string[];
  detectedCols?: { role: number; company: number };
}> => {
  const { data } = await api.get(`/preview-row?sheetId=${encodeURIComponent(sheetId)}`);
  return data;
};

export const getResults = async (accountEmail?: string): Promise<{ results: AutoResult[] }> => {
  const q = accountEmail ? `?email=${encodeURIComponent(accountEmail)}` : "";
  const { data } = await api.get(`/results${q}`);
  return data;
};

export const clearResults = async (accountEmail?: string): Promise<{ ok: boolean; deleted: number | string }> => {
  const q = accountEmail ? `?email=${encodeURIComponent(accountEmail)}` : "";
  const { data } = await api.delete(`/results${q}`);
  return data;
};

export default api;
