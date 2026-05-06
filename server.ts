import express from "express";
import cookieParser from "cookie-parser";
import path from "path";
import fs from "fs";
import { google } from "googleapis";
import dotenv from "dotenv";
import axios from "axios";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(cookieParser());

// ─── OAuth Config ───────────────────────────────────────────────────────────

const SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];

const userTokens = new Map<string, any>();
// On Vercel the project root is read-only; use /tmp for writeable files
const isVercel = !!process.env.VERCEL;
const TMP = isVercel ? "/tmp" : process.cwd();
const TOKENS_FILE = path.join(TMP, ".tokens.json");

// ── Persist tokens to disk so they survive server restarts ───────────────────
function saveTokensToDisk() {
  try {
    const obj: Record<string, any> = {};
    userTokens.forEach((v, k) => { obj[k] = v; });
    fs.writeFileSync(TOKENS_FILE, JSON.stringify(obj, null, 2), "utf-8");
  } catch (e) { console.warn("Could not save tokens:", e); }
}

function loadTokensFromDisk() {
  try {
    if (fs.existsSync(TOKENS_FILE)) {
      const obj = JSON.parse(fs.readFileSync(TOKENS_FILE, "utf-8"));
      Object.entries(obj).forEach(([k, v]) => userTokens.set(k, v));
      console.log("✓ Restored saved tokens from disk");
    }
  } catch (e) { console.warn("Could not restore tokens:", e); }
}

// Load immediately on startup (works locally; on Vercel restores from /tmp if warm)
loadTokensFromDisk();

// ── On Vercel each cold start is a fresh process — restore tokens from cookie ─
// The browser sends the httpOnly cookie on every same-origin request, so we
// can repopulate the in-memory Map without needing a persistent filesystem.
app.use((req: any, _res: any, next: any) => {
  if (!userTokens.has("default_user")) {
    try {
      const raw = req.cookies?.["_gauth"];
      if (raw) {
        const tokens = JSON.parse(Buffer.from(raw, "base64").toString("utf-8"));
        userTokens.set("default_user", tokens);
        console.log("✓ Restored tokens from cookie");
      }
    } catch { /* ignore malformed cookie */ }
  }
  next();
});

// ─── Results Store ────────────────────────────────────────────────────────────

interface AutoResult {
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

const RESULTS_FILE = path.join(TMP, "results.json");

function loadAllResults(): AutoResult[] {
  try {
    if (fs.existsSync(RESULTS_FILE)) {
      return JSON.parse(fs.readFileSync(RESULTS_FILE, "utf-8"));
    }
  } catch (e) { console.warn("Could not load results:", e); }
  return [];
}

function saveAllResults(results: AutoResult[]) {
  try {
    fs.writeFileSync(RESULTS_FILE, JSON.stringify(results, null, 2), "utf-8");
  } catch (e) { console.warn("Could not save results:", e); }
}

// Decode the id_token JWT payload to get the connected user's name & email
function getConnectedUser(tokens: any): { name: string; email: string } {
  try {
    if (tokens?.id_token) {
      const payload = JSON.parse(
        Buffer.from(tokens.id_token.split(".")[1], "base64").toString("utf-8")
      );
      return { name: payload.name || "", email: payload.email || "" };
    }
  } catch {}
  return { name: "", email: "" };
}

function buildAuth() {
  const tokens = userTokens.get("default_user");
  if (!tokens) return null;
  const auth = new google.auth.OAuth2(
    process.env.VITE_GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
  );
  auth.setCredentials(tokens);
  return auth;
}

// Derive APP_URL: explicit env var wins; fall back to Vercel's auto-injected URL or localhost
const APP_URL = process.env.APP_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");

// ─── Auth Routes ─────────────────────────────────────────────────────────────

// Standard OAuth login initiation — opens in a popup from the frontend
app.get("/api/auth/login", (req: any, res: any) => {
  try {
    const { hint } = req.query;
    const params = new URLSearchParams({
      client_id: process.env.VITE_GOOGLE_CLIENT_ID || "",
      redirect_uri: `${APP_URL}/api/auth/callback`,
      response_type: "code",
      scope: SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
    });
    if (hint) params.set("login_hint", hint as string);
    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  } catch (e: any) {
    console.error("Login init error:", e?.message);
    res.status(500).json({ error: "Login init failed", details: e?.message });
  }
});

// GIS (Google Identity Services) — no redirect URI needed
app.post("/api/auth/gis-exchange", async (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ error: "code is required" });

  try {
    const r = await axios.post("https://oauth2.googleapis.com/token", {
      code,
      client_id: process.env.VITE_GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: "postmessage",
      grant_type: "authorization_code",
    });

    // Normalise to googleapis format
    const raw = r.data;
    const tokens: any = {
      access_token: raw.access_token,
      token_type: raw.token_type || "Bearer",
      scope: raw.scope,
      expiry_date: Date.now() + (raw.expires_in ?? 3600) * 1000,
    };
    if (raw.refresh_token) tokens.refresh_token = raw.refresh_token;
    if (raw.id_token) tokens.id_token = raw.id_token;

    userTokens.set("default_user", tokens);
    saveTokensToDisk();
    // Persist tokens in an httpOnly cookie so Vercel cold starts can restore them
    res.cookie("_gauth", Buffer.from(JSON.stringify(tokens)).toString("base64"), {
      httpOnly: true,
      secure: isVercel,       // https-only on Vercel, http ok locally
      sameSite: "lax",
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
      path: "/",
    });
    console.log("✓ GIS token exchange success. Has refresh_token:", !!raw.refresh_token);
    res.json({ success: true });
  } catch (err: any) {
    console.error("GIS exchange error:", err?.response?.data || err.message);
    res.status(500).json({ error: "Authentication failed", details: err?.response?.data });
  }
});

// OAuth redirect callback — used by both the popup flow and direct redirects
app.get(["/auth/callback", "/api/auth/callback"], async (req, res) => {
  const { code, error } = req.query;
  if (error) return res.status(400).send(`Auth error: ${error}`);
  const oauth2Client = new google.auth.OAuth2(
    process.env.VITE_GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    `${APP_URL}/api/auth/callback`
  );
  try {
    const { tokens } = await oauth2Client.getToken(code as string);
    userTokens.set("default_user", tokens);
    saveTokensToDisk();
    res.cookie("_gauth", Buffer.from(JSON.stringify(tokens)).toString("base64"), {
      httpOnly: true,
      secure: isVercel,
      sameSite: "lax",
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: "/",
    });
    res.send(`<html><body><script>
      if (window.opener) { window.opener.postMessage({ type:'OAUTH_AUTH_SUCCESS' },'*'); window.close(); }
      else { window.location.href='/'; }
    </script></body></html>`);
  } catch (e: any) {
    console.error("OAuth callback error:", e?.message);
    res.status(500).send("Auth failed. Please close this window and try again.");
  }
});

// Auth status + connected email
app.get("/api/auth/status", async (req, res) => {
  const tokens = userTokens.get("default_user");
  if (!tokens) return res.json({ authenticated: false });

  try {
    const auth = buildAuth()!;
    const oauth2 = google.oauth2({ version: "v2", auth });
    const info = await oauth2.userinfo.get();
    res.json({
      authenticated: true,
      email: info.data.email,
      name: info.data.name,
      picture: info.data.picture,
    });
  } catch {
    res.json({ authenticated: true, email: null });
  }
});

// Test sheet access
app.post("/api/test-sheet", async (req, res) => {
  const auth = buildAuth();
  if (!auth) return res.status(401).json({ ok: false, error: "Not authenticated" });

  const { sheetId } = req.body;
  if (!sheetId) return res.status(400).json({ ok: false, error: "sheetId required" });

  try {
    const sheets = google.sheets({ version: "v4", auth });
    const r = await sheets.spreadsheets.get({ spreadsheetId: sheetId });
    const sheet = r.data.sheets?.[0]?.properties?.title || "Sheet1";
    res.json({ ok: true, title: r.data.properties?.title, sheet });
  } catch (e: any) {
    const msg: string = e?.message || "";
    if (msg.includes("404") || msg.includes("not found")) {
      res.json({ ok: false, error: "Sheet not found — wrong ID or not shared with your Google account." });
    } else if (msg.includes("403") || msg.includes("permission")) {
      res.json({ ok: false, error: "Access denied — share the sheet with your connected Google account." });
    } else {
      res.json({ ok: false, error: msg });
    }
  }
});

// ─── Templates ───────────────────────────────────────────────────────────────

let emailTemplate = {
  subject: "Following up on my {role} application at {company}",
  body: `Hi {company} Hiring Team,

I wanted to follow up on my application for the {role} position at {company}.

I'm genuinely excited about this opportunity and I believe my background aligns well with what you're looking for in the {role} role. I'd love the chance to connect and discuss how I can contribute to {company}'s goals.

Would you be available for a brief call? You can also reach me directly at {candidate_email}.

Thank you for your time and consideration — I look forward to hearing from you.

Best regards,
{candidate_name}`,
};

app.get("/api/templates", (req, res) => res.json(emailTemplate));

app.post("/api/templates", (req, res) => {
  const { subject, body } = req.body;
  if (subject !== undefined) emailTemplate.subject = subject;
  if (body !== undefined) emailTemplate.body = body;
  res.json({ message: "Template saved", template: emailTemplate });
});

// ─── Local Results API ────────────────────────────────────────────────────────

app.get("/api/results", (req, res) => {
  const allResults = loadAllResults();
  const { email } = req.query;
  const filtered = email
    ? allResults.filter(r => r.accountEmail === (email as string))
    : allResults;
  res.json({ results: filtered });
});

app.delete("/api/results", (req, res) => {
  const { email } = req.query;
  if (email) {
    const all = loadAllResults();
    const kept = all.filter(r => r.accountEmail !== (email as string));
    saveAllResults(kept);
    res.json({ ok: true, deleted: all.length - kept.length });
  } else {
    saveAllResults([]);
    res.json({ ok: true, deleted: "all" });
  }
});

// ─── Email Discovery ──────────────────────────────────────────────────────────

const RECRUITER_KEYWORDS = ["recruiter", "hr", "talent", "hiring", "people", "recruit", "staffing"];

function pickBestEmail(emails: any[], field = "value") {
  return (
    emails.find((e: any) =>
      RECRUITER_KEYWORDS.some(
        (k) =>
          e[field]?.toLowerCase().includes(k) ||
          e.department?.toLowerCase() === "hr" ||
          e.position?.toLowerCase().includes(k) ||
          e.first_name?.toLowerCase().includes(k) ||
          e.last_name?.toLowerCase().includes(k)
      )
    ) || emails[0]
  );
}

async function findRecruiterEmail(
  companyName: string
): Promise<{ email: string; source: string; domain: string | null } | null> {
  let domain: string | null = null;

  if (process.env.HUNTER_API_KEY) {
    try {
      const r = await axios.get("https://api.hunter.io/v2/domain-search", {
        params: { company: companyName, api_key: process.env.HUNTER_API_KEY, limit: 10 },
      });
      const data = r.data?.data;
      domain = data?.domain || null;
      if (data?.emails?.length > 0) {
        const best = pickBestEmail(data.emails, "value");
        console.log(`  [Hunter] ${companyName} → ${best.value}`);
        return { email: best.value, source: "Hunter.io", domain };
      }
    } catch (e: any) {
      console.error("  [Hunter] Error:", e?.response?.data?.errors?.[0]?.details || e.message);
    }
  }

  if (process.env.PROSPEO_API_KEY && domain) {
    try {
      const r = await axios.post(
        "https://api.prospeo.io/domain-search",
        { url: domain, limit: 10 },
        { headers: { "Content-Type": "application/json", "X-KEY": process.env.PROSPEO_API_KEY } }
      );
      const emails = r.data?.response?.emails;
      if (emails?.length > 0) {
        const best = pickBestEmail(emails, "email");
        console.log(`  [Prospeo] ${domain} → ${best.email}`);
        return { email: best.email, source: "Prospeo", domain };
      }
    } catch (e: any) {
      console.error("  [Prospeo] Error:", e?.response?.data || e.message);
    }
  }

  return null;
}

// Check Gmail inbox for replies — reads from local results.json (no tracker sheet needed)
app.get("/api/check-replies", async (req, res) => {
  const auth = buildAuth();
  if (!auth) return res.status(401).json({ error: "Not authenticated" });

  try {
    const gmail = google.gmail({ version: "v1", auth });
    const { email } = req.query;
    const allResults = loadAllResults();

    // Only check "sent" entries; optionally filter by account email
    const sentResults = allResults.filter(r =>
      r.status === "sent" &&
      r.recruiterEmail &&
      (!email || r.accountEmail === (email as string))
    );

    if (sentResults.length === 0) return res.json({ replies: {} });

    const replies: Record<string, boolean> = {};
    const checked = new Set<string>();

    for (const result of sentResults) {
      const key = `${result.company}||${result.recruiterEmail}`;
      if (checked.has(key)) continue;
      checked.add(key);
      try {
        const search = await gmail.users.messages.list({
          userId: "me",
          q: `from:${result.recruiterEmail}`,
          maxResults: 1,
        });
        replies[key] = (search.data.messages?.length ?? 0) > 0;
      } catch {
        replies[key] = false;
      }
    }

    console.log(`[check-replies] Checked ${Object.keys(replies).length} recruiter(s)`);
    res.json({ replies });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Read first source-sheet data row and return detected role + company (same logic as automation)
app.get("/api/preview-row", async (req, res) => {
  const auth = buildAuth();
  if (!auth) return res.status(401).json({ error: "Not authenticated" });
  const { sheetId } = req.query;
  if (!sheetId) return res.status(400).json({ error: "sheetId required" });

  try {
    const sheets = google.sheets({ version: "v4", auth });
    const r = await sheets.spreadsheets.values.get({
      spreadsheetId: sheetId as string,
      range: "A1:F5",
    });
    const rows = (r.data.values || []) as string[][];
    if (rows.length < 2) return res.json({ role: null, company: null });

    const normalize = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
    const hdr = rows[0].map(h => normalize(h || ""));

    const findCol = (keys: string[]): number => {
      for (const k of keys) { const i = hdr.indexOf(normalize(k)); if (i !== -1) return i; }
      for (const k of keys) {
        const nk = normalize(k);
        if (nk.length < 4) continue;
        const i = hdr.findIndex(h => h.includes(nk));
        if (i !== -1) return i;
      }
      return -1;
    };

    let roleCol    = findCol(["role", "rolename", "role name", "jobtitle", "job title", "position", "title", "appliedfor", "applied for", "designation"]);
    let companyCol = findCol(["company", "companyname", "company name", "employer", "organization"]);

    const taken2 = new Set([roleCol, companyCol].filter(i => i >= 0));
    const free2  = (pref: number[]) => pref.find(p => !taken2.has(p)) ?? pref[0];
    if (roleCol    < 0) { roleCol    = free2([1, 0, 2, 3]); taken2.add(roleCol); }
    if (companyCol < 0) { companyCol = free2([2, 1, 0, 3]); taken2.add(companyCol); }

    const data = rows[1] || [];
    res.json({
      role:    (data[roleCol]    || "").trim() || null,
      company: (data[companyCol] || "").trim() || null,
      headers: rows[0],
      detectedCols: { role: roleCol, company: companyCol },
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Return connected user's name & email (from stored OAuth token).
// The source sheet stores application data (Date/Role/Company/Platform) — not personal info.
// So we decode the id_token JWT to get who is actually signed in.
app.get("/api/sheet-candidate", async (req, res) => {
  const tokens = userTokens.get("default_user");
  if (!tokens) return res.status(401).json({ error: "Not authenticated" });
  const { name, email } = getConnectedUser(tokens);
  res.json({ name: name || null, email: email || null });
});

app.post("/api/find-email", async (req, res) => {
  const { company } = req.body;
  if (!company) return res.status(400).json({ error: "company is required" });
  const result = await findRecruiterEmail(company);
  res.json(result ?? { email: null, source: null, domain: null });
});

// ─── Gmail Helper ─────────────────────────────────────────────────────────────

async function sendGmail(auth: any, to: string, subject: string, body: string, fromName?: string, fromEmail?: string): Promise<string | null> {
  const gmail = google.gmail({ version: "v1", auth });
  const enc = (s: string) => `=?utf-8?B?${Buffer.from(s).toString("base64")}?=`;
  const htmlBody = body.replace(/\n/g, "<br>");
  // Use the real sender email in the From header so it's explicit
  const senderAddr = fromEmail || "me";
  const from = fromName ? `${enc(fromName)} <${senderAddr}>` : senderAddr;
  const raw = Buffer.from(
    [
      `To: ${to}`,
      `From: ${from}`,
      "Content-Type: text/html; charset=utf-8",
      "MIME-Version: 1.0",
      `Subject: ${enc(subject)}`,
      "",
      htmlBody,
    ].join("\r\n")
  )
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const result = await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
  return result.data.threadId ?? null;
}

function fill(template: string, vars: Record<string, string>) {
  return Object.entries(vars).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v || ""), template);
}

// ─── Automation ───────────────────────────────────────────────────────────────

app.post("/api/automation/run", async (req, res) => {
  const auth = buildAuth();
  if (!auth) return res.status(401).json({ error: "Not authenticated. Please connect your Google account first." });

  const { sourceSheetId, trackerSheetId } = req.body;
  if (!sourceSheetId) return res.status(400).json({ error: "Please set your Source Sheet ID in System Config." });

  console.log("\n═══════════════ AUTOMATION START ═══════════════");

  try {
    const sheets = google.sheets({ version: "v4", auth });

    // ── Read source sheet (header + max 10 data rows) ───────────────────────
    let allRows: string[][] = [];
    try {
      const sheetData = await sheets.spreadsheets.values.get({
        spreadsheetId: sourceSheetId,
        range: "A1:F12", // row 1 = headers, rows 2–11 = first 10 data rows; no sheet-name prefix
      });
      allRows = (sheetData.data.values || []) as string[][];
    } catch (e: any) {
      const msg = e?.message || "";
      if (msg.includes("not found") || msg.includes("404")) {
        return res.status(400).json({ error: "Sheet not found. Check the Source Sheet ID and make sure it's shared with your Google account." });
      }
      if (msg.includes("403") || msg.includes("permission")) {
        return res.status(403).json({ error: "Permission denied. Share the sheet with the authenticated Google account." });
      }
      throw e;
    }

    if (allRows.length === 0) {
      return res.json({ message: "Sheet is empty. Add a header row then data rows: Name | Email | Company Name | Role Name", processedCount: 0 });
    }

    // ── Map source sheet columns by header name ──────────────────────────────
    const normalize = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
    const headerRow = allRows[0].map(h => normalize(h || ""));

    // Two-pass find:
    //  Pass 1 — exact normalized match ("Role Name" → "rolename" === "rolename" ✓)
    //  Pass 2 — header contains the key  ("Role Applied" includes "role" ✓)
    const find = (keys: string[]): number => {
      for (const k of keys) {
        const i = headerRow.indexOf(normalize(k));
        if (i !== -1) return i;
      }
      for (const k of keys) {
        const nk = normalize(k);
        if (nk.length < 4) continue; // skip short tokens ("via", "hr") to avoid false positives
        const i = headerRow.findIndex(h => h.includes(nk));
        if (i !== -1) return i;
      }
      return -1;
    };

    // Source sheet column detection — covers all common naming variations
    let dateCol     = find(["date", "applicationdate", "application date", "applied", "dateapplied", "appliedon", "applydate"]);
    let roleCol     = find(["role", "rolename", "role name", "jobtitle", "job title", "position", "title", "appliedfor", "applied for", "jobrole", "job role", "designation"]);
    let companyCol  = find(["company", "companyname", "company name", "employer", "organization", "organisation", "firm", "business"]);
    let platformCol = find(["platform", "portal", "channel", "appliedvia", "applied via", "jobboard", "job board", "source"]);

    // Smart fallback: when a column wasn't detected by header, assign it to
    // a preferred slot that isn't already taken by another detected column.
    // Expected natural order: Date(0) | Role(1) | Company(2) | Platform(3)
    const taken = new Set([dateCol, roleCol, companyCol, platformCol].filter(i => i >= 0));
    const nextFree = (preferred: number[]) => preferred.find(p => !taken.has(p)) ?? preferred[0];

    if (dateCol     < 0) { dateCol     = nextFree([0, 1, 2, 3]); taken.add(dateCol); }
    if (roleCol     < 0) { roleCol     = nextFree([1, 0, 2, 3]); taken.add(roleCol); }
    if (companyCol  < 0) { companyCol  = nextFree([2, 1, 0, 3]); taken.add(companyCol); }
    if (platformCol < 0) { platformCol = nextFree([3, 2, 1, 0]); taken.add(platformCol); }

    console.log(`Sheet headers: [${allRows[0].join(" | ")}]`);
    console.log(`Column mapping — date:${dateCol} role:${roleCol} company:${companyCol} platform:${platformCol}`);

    const get = (row: string[], idx: number) => (row[idx] ?? "").trim();

    const sheetRows = allRows.slice(1).filter(r => r.some(c => c?.trim()));
    if (sheetRows.length === 0) {
      return res.json({ message: "No data rows found. Make sure row 1 is headers and rows 2+ are data.", processedCount: 0 });
    }
    const dataRows = sheetRows.slice(0, 10);
    console.log(`Found ${dataRows.length} row(s) to process`);

    // ── Get connected user's name & email for template variables ─────────────
    const tokens = userTokens.get("default_user");
    const connectedUser = getConnectedUser(tokens);
    const candidateName  = connectedUser.name  || connectedUser.email?.split("@")[0] || "";
    const candidateEmail = connectedUser.email || "";
    console.log(`Sending as: ${candidateEmail} (${candidateName})`);

    // ── Process each row ──────────────────────────────────────────────────────
    const results: string[][] = [];

    for (const row of dataRows) {
      const appDate  = get(row, dateCol);     // e.g. "10-Apr-2026"
      const roleName = get(row, roleCol);     // e.g. "AWS Developer"
      const company  = get(row, companyCol);  // e.g. "CGI"
      const platform = get(row, platformCol); // e.g. "LinkedIn"
      if (!company.trim()) continue;

      console.log(`\n→ Processing: ${company} | ${roleName} | ${platform}`);

      const recruiter = await findRecruiterEmail(company.trim());
      const recruiterEmail = recruiter?.email  || "";
      const website        = recruiter?.domain || ""; // company domain, e.g. "cgi.com"
      let status = "not_found";

      if (recruiter) {
        status = "found";
        try {
          const subject = fill(emailTemplate.subject, {
            role: roleName, company,
            candidate_name: candidateName, candidate_email: candidateEmail,
          });
          const body = fill(emailTemplate.body, {
            role: roleName, company,
            candidate_name: candidateName, candidate_email: candidateEmail,
          });
          await sendGmail(auth, recruiterEmail, subject, body, candidateName || undefined, candidateEmail || undefined);
          status = "sent";
          console.log(`  ✓ Email sent → ${recruiterEmail}`);
        } catch (sendErr: any) {
          status = "send_failed";
          console.error(`  ✗ Send failed: ${sendErr?.message}`);
        }
      } else {
        console.log(`  ✗ No recruiter email found for "${company}"`);
      }

      // Columns: Date | Role | Company | Source | Recruiter Email | Website | Status | Timestamp
      results.push([
        appDate, roleName, company, platform,
        recruiterEmail, website, status,
        new Date().toLocaleString(),
      ]);
    }

    // ── Save results to local JSON file ──────────────────────────────────────
    if (results.length > 0) {
      const newEntries: AutoResult[] = results.map(([appDate, roleName, company, source, recruiterEmail, website, status, timestamp]) => ({
        id: `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        accountEmail: candidateEmail,
        appDate, role: roleName, company, source, recruiterEmail, website, status, timestamp,
      }));
      const allResults = loadAllResults();
      allResults.push(...newEntries);
      saveAllResults(allResults);
      console.log(`\nSaved ${newEntries.length} result(s) to local store`);
    }

    // ── Also append to tracker Google Sheet if one is configured ─────────────
    if (trackerSheetId && results.length > 0) {
      try {
        const TRACKER_HEADERS = ["Date", "Role", "Company", "Source", "Recruiter Email", "Website", "Status", "Timestamp"];
        // Ensure header row exists
        const existing = await sheets.spreadsheets.values.get({
          spreadsheetId: trackerSheetId,
          range: "A1:H1",
        });
        const firstRow = (existing.data.values?.[0] || []).map((v: string) => v?.toLowerCase().trim());
        if (!firstRow.includes("status")) {
          await sheets.spreadsheets.values.update({
            spreadsheetId: trackerSheetId,
            range: "A1",
            valueInputOption: "RAW",
            requestBody: { values: [TRACKER_HEADERS] },
          });
        }
        await sheets.spreadsheets.values.append({
          spreadsheetId: trackerSheetId,
          range: "A1",
          valueInputOption: "RAW",
          requestBody: { values: results },
        });
        console.log(`\nTracker sheet updated with ${results.length} row(s)`);
      } catch (e: any) {
        console.warn("Tracker sheet write failed (optional):", e.message);
      }
    }

    // Status is at index 6: Date(0)|Role(1)|Company(2)|Source(3)|RecruiterEmail(4)|Website(5)|Status(6)|Timestamp(7)
    const sent    = results.filter(r => r[6] === "sent").length;
    const found   = results.filter(r => r[6] === "found").length;
    const notFound= results.filter(r => r[6] === "not_found").length;
    const failed  = results.filter(r => r[6] === "send_failed").length;

    console.log(`\n═══ DONE: Sent=${sent} Found=${found} NotFound=${notFound} Failed=${failed} ═══\n`);

    res.json({
      message: `Done! ✉️ Sent: ${sent} | 🔍 Found (not sent): ${found} | ❌ Not found: ${notFound}${failed ? ` | ⚠️ Send errors: ${failed}` : ""}`,
      processedCount: results.length,
      sent, found, notFound, failed,
      // columns: Date | Role | Company | Source | Recruiter Email | Website | Status | Timestamp
      results: results.map(([appDate, roleName, company, source, recruiterEmail, website, status, ts]) => ({
        appDate, roleName, company, source, recruiterEmail, website, status, timestamp: ts,
      })),
    });
  } catch (error: any) {
    console.error("Automation error:", error?.message);
    res.status(500).json({
      error: error?.message || "Automation failed",
      hint: "Check server console for details",
    });
  }
});

// ─── Server Init ──────────────────────────────────────────────────────────────

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    // Dynamic import keeps Vite out of the Vercel serverless bundle
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "custom",
    });
    app.use(vite.middlewares);

    app.use("*", async (req, res, next) => {
      const url = req.originalUrl;
      if (url.startsWith("/api") || url.startsWith("/auth")) return next();
      try {
        const html = await vite.transformIndexHtml(
          url,
          fs.readFileSync(path.join(process.cwd(), "index.html"), "utf-8")
        );
        res.status(200).set({ "Content-Type": "text/html" }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const dist = path.join(process.cwd(), "dist");
    app.use(express.static(dist));
    app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`\n🚀  http://localhost:${PORT}\n`);
  });
}

// Export app for Vercel serverless — do NOT call listen() on Vercel
export default app;

// Only start the HTTP server when running locally (not on Vercel)
if (!isVercel) {
  startServer();
}
