import React, { useState, useEffect } from "react";
import {
  BarChart3,
  Mail,
  Users,
  Settings,
  Play,
  Search,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  LayoutDashboard,
  Send,
  LogOut,
  Plus,
  ArrowUpRight,
  Target,
  Zap,
  Clock,
  Trash2,
  XCircle,
  Inbox,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  AreaChart,
  Area
} from "recharts";
import { motion, AnimatePresence } from "motion/react";
import { cn } from "./lib/utils";
import {
  getTemplate,
  saveTemplate,
  runAutomation,
  getAuthStatus,
  testSheet,
  checkReplies,
  getSheetCandidate,
  getPreviewRow,
  getResults,
  clearResults,
  type AutoResult,
} from "./services/api";

// --- Types ---

type AppState = "overview" | "applications" | "results" | "templates" | "settings";

interface JobApplication {
  id: string;
  role: string;
  appDate: string;
  companyName: string;
  source: string;
  status: "pending" | "searching" | "found" | "not_found" | "sent" | "send_failed";
  recruiterEmail?: string;
  website?: string;
  lastUpdate: string;
}

// --- Components ---

const SidebarItem = ({
  icon: Icon,
  label,
  active,
  onClick
}: {
  icon: any,
  label: string,
  active: boolean,
  onClick: () => void
}) => (
  <button
    onClick={onClick}
    className={cn(
      "w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-all duration-200 relative group",
      active
        ? "bg-white/5 text-white"
        : "text-gray-500 hover:bg-white/5 hover:text-white"
    )}
  >
    {active && (
      <div className="absolute left-0 w-1 h-4 bg-blue-500 rounded-full shadow-[0_0_8px_rgba(59,130,246,0.5)]" />
    )}
    <Icon size={18} className={cn("transition-opacity", active ? "opacity-100" : "opacity-60 group-hover:opacity-100")} />
    <span className="text-sm font-medium">{label}</span>
  </button>
);

const StatCard = ({ label, value, icon: Icon, trend }: any) => (
  <motion.div
    initial={{ opacity: 0, y: 20 }}
    animate={{ opacity: 1, y: 0 }}
    className="bg-[#0c0c0c] p-6 rounded-2xl border border-white/5 relative overflow-hidden group"
  >
    <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/5 blur-3xl rounded-full -mr-16 -mt-16 group-hover:bg-blue-500/10 transition-colors" />

    <div className="flex justify-between items-start mb-4">
      <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold">{label}</div>
      <div className="p-2 rounded-xl bg-white/5 text-blue-500 group-hover:scale-110 transition-transform">
         <Icon size={16} />
      </div>
    </div>

    <div className="flex items-baseline gap-2">
      <div className="text-3xl text-white font-light font-serif italic tracking-tight">{value}</div>
      {trend && (
        <div className="flex items-center gap-1 text-[10px] text-emerald-500 bg-emerald-500/10 px-2 py-0.5 rounded-full font-medium">
          <ArrowUpRight size={10} />
          {trend}
        </div>
      )}
    </div>
  </motion.div>
);

// ── Utility: human-readable time-ago ─────────────────────────────────────────
function timeAgo(ts: string): string {
  try {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return ts;
    const diff = Date.now() - d.getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  } catch { return ts; }
}

// Status badge helper
const StatusBadge = ({ status }: { status: string }) => {
  const map: Record<string, { label: string; cls: string }> = {
    sent:        { label: "Sent",        cls: "bg-emerald-500/5 text-emerald-400 border-emerald-500/10" },
    found:       { label: "Found",       cls: "bg-blue-500/5 text-blue-400 border-blue-500/10" },
    not_found:   { label: "Not Found",   cls: "bg-gray-500/5 text-gray-500 border-gray-500/10" },
    send_failed: { label: "Send Failed", cls: "bg-red-500/5 text-red-400 border-red-500/10" },
  };
  const s = map[status] || { label: status, cls: "bg-white/5 text-gray-400 border-white/10" };
  return (
    <span className={cn("px-3 py-1 rounded-xl text-[10px] font-bold uppercase tracking-widest border", s.cls)}>
      {s.label}
    </span>
  );
};

const App = () => {
  const [activeTab, setActiveTab] = useState<AppState>("overview");
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [applications, setApplications] = useState<JobApplication[]>([]);
  const [connectedEmail, setConnectedEmail] = useState<string | null>(null);

  // Per-account source sheet ID
  const getSourceKey = (email: string | null) =>
    email ? `cf_sourceId_${email}` : "cf_sourceId";

  const [sourceId, setSourceId] = useState(() => localStorage.getItem("cf_sourceId") || "");
  const [trackerId, setTrackerId] = useState(() => localStorage.getItem("cf_trackerId") || "");

  // Extract sheet ID from full URL or return as-is if already an ID
  const extractSheetId = (value: string): string => {
    const match = value.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : value.trim();
  };

  const [sheetTestResult, setSheetTestResult] = useState<{ ok: boolean; title?: string; error?: string } | null>(null);
  const [testingSheet, setTestingSheet] = useState(false);

  // Local results from results.json
  const [localResults, setLocalResults] = useState<AutoResult[]>([]);
  const [resultsLoading, setResultsLoading] = useState(false);

  // replyStatuses: key = "Company||RecruiterEmail" → true=replied, false=awaiting
  const [replyStatuses, setReplyStatuses] = useState<Record<string, boolean>>({});
  const [checkingReplies, setCheckingReplies] = useState(false);
  const [clearingResults, setClearingResults] = useState(false);

  // Real role/company from source sheet — used for template live preview
  const [previewRow, setPreviewRow] = useState<{ role: string | null; company: string | null } | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  // Candidate auto-detected from source sheet
  const [detectedCandidate, setDetectedCandidate] = useState<{ name: string | null; email: string | null } | null>(null);

  const DEFAULT_SUBJECT = "Following up on my {role} application at {company}";
  const DEFAULT_BODY = `Hi {company} Hiring Team,

I wanted to follow up on my application for the {role} position at {company}.

I'm genuinely excited about this opportunity and I believe my background aligns well with what you're looking for in the {role} role. I'd love the chance to connect and discuss how I can contribute to {company}'s goals.

Would you be available for a brief call? You can also reach me directly at {candidate_email}.

Thank you for your time and consideration — I look forward to hearing from you.

Best regards,
{candidate_name}`;

  const [templateSubject, setTemplateSubject] = useState(DEFAULT_SUBJECT);
  const [templateBody, setTemplateBody] = useState(DEFAULT_BODY);

  // ── Load results from server ──────────────────────────────────────────────
  const loadResults = async (email?: string) => {
    setResultsLoading(true);
    try {
      const data = await getResults(email);
      setLocalResults(data.results);
    } catch (e) {
      console.error("Failed to load results", e);
    } finally {
      setResultsLoading(false);
    }
  };

  const handleRunAutomation = async () => {
    if (!sourceId) {
      alert("⚠️ Source Sheet ID is required.\n\nGo to System Config and paste your Google Sheet ID.");
      setActiveTab("settings");
      return;
    }
    if (!isAuthenticated) {
      alert("⚠️ Please connect your Google account first (click Connect Workspace in the sidebar).");
      return;
    }
    setIsRunning(true);
    try {
      const result = await runAutomation(sourceId, trackerId || undefined);
      if (result.results?.length) {
        // Populate Workflow Engine table from live run
        setApplications(
          result.results.map((r: any, i: number) => ({
            id: String(i + 1),
            role:          r.roleName  || "—",
            appDate:       r.appDate   || "—",
            companyName:   r.company   || "—",
            source:        r.source    || "",
            status:        r.status as any,
            recruiterEmail: r.recruiterEmail || undefined,
            website:       r.website || undefined,
            lastUpdate:    r.timestamp || new Date().toLocaleString(),
          }))
        );
        setActiveTab("applications");
        // Reload local results so the Results tab is up-to-date
        await loadResults(connectedEmail || undefined);
      }
      alert(result.message || "Automation complete!");
    } catch (e: any) {
      const err = e?.response?.data?.error || e?.message || "Automation failed";
      const hint = e?.response?.data?.hint || "";
      alert(`❌ ${err}${hint ? `\n\n${hint}` : ""}`);
    } finally {
      setIsRunning(false);
    }
  };

  const handleTestSheet = async () => {
    if (!sourceId.trim()) { alert("Enter a Source Sheet ID first."); return; }
    setTestingSheet(true);
    setSheetTestResult(null);
    try {
      const result = await testSheet(sourceId.trim());
      setSheetTestResult(result);
      if (result.ok) fetchSheetCandidate(sourceId.trim());
    } catch {
      setSheetTestResult({ ok: false, error: "Test failed. Make sure you are connected." });
    } finally {
      setTestingSheet(false);
    }
  };

  const handleSaveTemplate = async () => {
    try {
      await saveTemplate(templateSubject, templateBody);
      alert("Template saved!");
    } catch {
      alert("Failed to save template");
    }
  };

  const handleConnect = (hintEmail?: string) => {
    const hint = hintEmail || detectedCandidate?.email;
    const loginUrl = hint
      ? `/api/auth/login?hint=${encodeURIComponent(hint)}`
      : "/api/auth/login";

    const popup = window.open(loginUrl, "google-auth", "width=500,height=650,scrollbars=yes,resizable=yes");
    if (!popup) {
      alert("Popup was blocked. Please allow popups for this site and try again.");
      return;
    }

    const handleMessage = async (event: MessageEvent) => {
      if (event.data?.type !== "OAUTH_AUTH_SUCCESS") return;
      window.removeEventListener("message", handleMessage);
      clearInterval(popupChecker);
      try {
        setIsAuthenticated(true);
        const status = await getAuthStatus();
        if (status.email) {
          setConnectedEmail(status.email);
          const targetEmail = hintEmail || detectedCandidate?.email;
          if (targetEmail && status.email !== targetEmail) {
            const switchNow = window.confirm(
              `⚠️ You connected as "${status.email}" but the sheet candidate email is "${targetEmail}".\n\nEmails will be sent FROM "${status.email}".\n\nClick OK to reconnect with the correct account, or Cancel to keep this one.`
            );
            if (switchNow) {
              setTimeout(() => handleConnect(targetEmail), 300);
              return;
            }
          }
        }
      } catch (e: any) {
        alert(e?.response?.data?.error || "Authentication failed. Please try again.");
      }
    };

    window.addEventListener("message", handleMessage);

    const popupChecker = setInterval(() => {
      if (popup?.closed) {
        clearInterval(popupChecker);
        window.removeEventListener("message", handleMessage);
      }
    }, 1000);
  };

  const handleCheckReplies = async () => {
    if (!isAuthenticated) { alert("Please connect your Google account first."); return; }
    setCheckingReplies(true);
    try {
      const data = await checkReplies(connectedEmail || undefined);
      setReplyStatuses(data.replies);
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.message || "Failed to check replies";
      if (msg.includes("401") || msg.includes("Not authenticated")) {
        alert("Authentication error. Please reconnect your Google account.");
      } else if (msg.includes("403") || msg.includes("insufficient")) {
        alert("Permission error. Please disconnect and reconnect your Google account to grant Gmail read access.");
      } else {
        alert(msg);
      }
    } finally {
      setCheckingReplies(false);
    }
  };

  const handleClearResults = async () => {
    if (!connectedEmail) return;
    if (!window.confirm(`Clear all outreach results for ${connectedEmail}? This cannot be undone.`)) return;
    setClearingResults(true);
    try {
      await clearResults(connectedEmail);
      setLocalResults([]);
      setApplications([]);
      setReplyStatuses({});
    } catch (e: any) {
      alert(e?.response?.data?.error || "Failed to clear results");
    } finally {
      setClearingResults(false);
    }
  };

  // ── Per-account sourceId: load when email changes ─────────────────────────
  useEffect(() => {
    if (connectedEmail) {
      const saved =
        localStorage.getItem(getSourceKey(connectedEmail)) ||
        localStorage.getItem("cf_sourceId") ||
        "";
      setSourceId(saved);
    }
  }, [connectedEmail]);

  // Save sourceId under the current account's key
  useEffect(() => {
    localStorage.setItem(getSourceKey(connectedEmail), sourceId);
  }, [sourceId, connectedEmail]);

  // Persist tracker sheet ID (shared across accounts — one tracker for all)
  useEffect(() => {
    localStorage.setItem("cf_trackerId", trackerId);
  }, [trackerId]);

  // ── Check existing auth session on mount ──────────────────────────────────
  useEffect(() => {
    getAuthStatus()
      .then((s) => {
        if (s.authenticated) {
          setIsAuthenticated(true);
          if (s.email) {
            setConnectedEmail(s.email);
            loadResults(s.email);
          }
        }
      })
      .catch(() => {});
  }, []);

  // Load results when email becomes known
  useEffect(() => {
    if (isAuthenticated && connectedEmail) {
      loadResults(connectedEmail);
    }
  }, [connectedEmail]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === "OAUTH_AUTH_SUCCESS") {
        setIsAuthenticated(true);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  useEffect(() => {
    getTemplate()
      .then((t) => {
        setTemplateSubject(t.subject);
        setTemplateBody(t.body);
      })
      .catch(() => {});
  }, []);

  // ── Auto-detect candidate from source sheet ───────────────────────────────
  const fetchSheetCandidate = async (sheetId: string) => {
    try {
      const c = await getSheetCandidate(sheetId);
      if (c.email || c.name) setDetectedCandidate(c);
    } catch { /* silently ignore */ }
  };

  useEffect(() => {
    if (isAuthenticated && sourceId) fetchSheetCandidate(sourceId);
  }, [isAuthenticated, sourceId]);

  // Load source-sheet preview values when templates tab opens
  useEffect(() => {
    if (activeTab === "templates" && isAuthenticated && sourceId) {
      getPreviewRow(sourceId)
        .then(d => setPreviewRow(d))
        .catch(() => {});
    }
  }, [activeTab, isAuthenticated, sourceId]);

  // Reload results when switching to results tab
  useEffect(() => {
    if (activeTab === "results" && isAuthenticated && connectedEmail) {
      loadResults(connectedEmail);
    }
  }, [activeTab]);

  // ── Derive stats from localResults ────────────────────────────────────────
  const myResults = connectedEmail
    ? localResults.filter(r => r.accountEmail === connectedEmail)
    : localResults;

  return (
    <div className="flex min-h-screen bg-[#050505] text-gray-400 font-sans selection:bg-blue-500/30">
      {/* Sidebar */}
      <aside className="w-72 bg-[#080808] border-r border-white/5 p-8 flex flex-col sticky top-0 h-screen shrink-0">
        <div className="px-2 mb-12">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-8 h-8 rounded-xl bg-blue-500 shadow-[0_0_20px_rgba(59,130,246,0.3)] flex items-center justify-center text-white">
              <Zap size={18} fill="currentColor" />
            </div>
            <div className="text-white font-serif italic text-2xl tracking-tighter">ColdFlow</div>
          </div>
          <div className="text-[10px] uppercase tracking-[0.3em] text-gray-600 font-bold">Intelligent Outreach</div>
        </div>

        <nav className="flex-1 space-y-2">
          <div className="text-[10px] uppercase tracking-widest text-gray-700 font-bold mb-4 ml-4">Main Menu</div>
          <SidebarItem
            icon={LayoutDashboard}
            label="Command Center"
            active={activeTab === "overview"}
            onClick={() => setActiveTab("overview")}
          />
          <SidebarItem
            icon={FileSpreadsheet}
            label="Workflow Engine"
            active={activeTab === "applications"}
            onClick={() => setActiveTab("applications")}
          />
          <SidebarItem
            icon={Inbox}
            label="Outreach Results"
            active={activeTab === "results"}
            onClick={() => setActiveTab("results")}
          />

          <div className="pt-8 text-[10px] uppercase tracking-widest text-gray-700 font-bold mb-4 ml-4">Automation</div>
          <SidebarItem
            icon={Mail}
            label="Message Center"
            active={activeTab === "templates"}
            onClick={() => setActiveTab("templates")}
          />
          <SidebarItem
            icon={Settings}
            label="System Config"
            active={activeTab === "settings"}
            onClick={() => setActiveTab("settings")}
          />
        </nav>

        <div className="mt-auto pt-8 border-t border-white/5 space-y-3">
          {!isAuthenticated ? (
            <div className="space-y-2">
              {detectedCandidate?.email && (
                <div className="px-3 py-2 bg-amber-500/10 border border-amber-500/20 rounded-xl text-[10px] text-amber-400 font-mono text-center truncate">
                  Connect as: {detectedCandidate.email}
                </div>
              )}
              <button
                onClick={() => handleConnect()}
                className="w-full flex items-center justify-center gap-3 px-6 py-4 bg-white text-black font-bold rounded-2xl hover:bg-gray-200 transition-all text-sm shadow-[0_0_30px_rgba(255,255,255,0.05)]"
              >
                <Mail size={18} />
                Connect Workspace
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {detectedCandidate?.email && connectedEmail && connectedEmail !== detectedCandidate.email && (
                <button
                  onClick={() => handleConnect(detectedCandidate.email!)}
                  className="w-full px-3 py-2 bg-amber-500/10 border border-amber-500/20 rounded-xl text-[10px] text-amber-400 font-bold text-center hover:bg-amber-500/20 transition-all"
                >
                  ⚠ Switch to {detectedCandidate.email}
                </button>
              )}
              <div className="p-4 bg-blue-500/5 border border-blue-500/10 rounded-2xl flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-blue-500/20 flex items-center justify-center border border-blue-500/30 shrink-0">
                  <span className="text-blue-400 text-xs font-bold uppercase">
                    {(detectedCandidate?.name || connectedEmail || "?")[0]}
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-white truncate">
                    {detectedCandidate?.name || connectedEmail?.split("@")[0] || "Connected"}
                  </div>
                  <div className="text-[10px] text-emerald-500 uppercase tracking-widest font-bold truncate">
                    {connectedEmail || "Active"}
                  </div>
                </div>
                <LogOut
                  size={15}
                  className="text-gray-600 hover:text-white transition-colors cursor-pointer shrink-0"
                  onClick={() => {
                    setIsAuthenticated(false);
                    setConnectedEmail(null);
                    setDetectedCandidate(null);
                    setLocalResults([]);
                    setApplications([]);
                    setReplyStatuses({});
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col bg-[radial-gradient(circle_at_50%_0%,rgba(59,130,246,0.03),transparent_50%)]">
        <header className="h-24 px-12 flex items-center justify-between border-b border-white/5 sticky top-0 z-20 backdrop-blur-md bg-[#050505]/80">
          <div className="flex items-center gap-10">
            <div className="flex flex-col">
              <span className="text-[10px] uppercase tracking-widest text-gray-600 font-bold mb-1">Current Session</span>
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-sm text-gray-300 font-medium">System Active</span>
              </div>
            </div>
            <div className="h-8 w-px bg-white/5" />
            <div className="flex gap-10">
              <div>
                <div className="text-[10px] uppercase tracking-widest text-gray-600 font-bold mb-1">Processed</div>
                <div className="text-xl text-white font-serif italic">
                  {myResults.length > 0 ? myResults.length.toLocaleString() : "—"}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-widest text-gray-600 font-bold mb-1">Sent</div>
                <div className="text-xl text-blue-500 font-serif italic">
                  {(() => {
                    const sent = myResults.filter(r => r.status === "sent").length;
                    return myResults.length > 0 ? `${Math.round((sent / myResults.length) * 100)}%` : "—";
                  })()}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="relative group">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-600">
                <Search size={14} />
              </div>
              <input
                type="text"
                placeholder="Global Search..."
                className="bg-white/5 border border-white/5 rounded-full py-2 pl-9 pr-6 text-xs text-white placeholder:text-gray-700 focus:border-blue-500/50 outline-hidden transition-all w-64"
              />
            </div>
            <button className="w-10 h-10 rounded-full border border-white/10 flex items-center justify-center text-gray-500 hover:text-white transition-colors">
              <Zap size={18} />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-12 custom-scrollbar">
          <AnimatePresence mode="wait">

            {/* ── COMMAND CENTER ── */}
            {activeTab === "overview" && (() => {
              const total       = myResults.length;
              const sentRows    = myResults.filter(r => r.status === "sent");
              const foundRows   = myResults.filter(r => ["sent", "found"].includes(r.status));
              const notFound    = myResults.filter(r => r.status === "not_found").length;
              const failed      = myResults.filter(r => r.status === "send_failed").length;
              const repliedCnt  = Object.values(replyStatuses).filter(Boolean).length;
              const awaitingCnt = sentRows.length - repliedCnt;
              const discRate    = total > 0 ? Math.round((foundRows.length / total) * 100) : 0;
              const responseRate = sentRows.length > 0 && Object.keys(replyStatuses).length > 0
                ? Math.round((repliedCnt / sentRows.length) * 100) : null;

              const repliedRows = myResults.filter(r => {
                const key = `${r.company}||${r.recruiterEmail}`;
                return replyStatuses[key] === true;
              }).map(r => ({
                company:        r.company,
                role:           r.role,
                recruiterEmail: r.recruiterEmail,
                time:           timeAgo(r.timestamp),
              }));

              const byDate: Record<string, number> = {};
              sentRows.forEach(r => {
                const ts = r.timestamp;
                if (!ts) return;
                const date = ts.split(",")[0]?.trim() || ts.substring(0, 8);
                byDate[date] = (byDate[date] || 0) + 1;
              });
              const chartData = Object.entries(byDate).slice(-8).map(([name, value]) => ({ name, value }));
              const chartDisplay = chartData.length > 0 ? chartData : [{ name: "No data", value: 0 }];

              const recentActivity = [...myResults].reverse().slice(0, 5).map(r => ({
                company: r.company,
                status:  r.status,
                time:    timeAgo(r.timestamp),
              }));

              return (
              <motion.div
                key="overview"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-12 max-w-7xl mx-auto"
              >
                <div className="flex justify-between items-end">
                  <div>
                    <h2 className="text-4xl text-white font-serif italic tracking-tight mb-3">Command Center</h2>
                    <p className="text-gray-500 text-sm max-w-md">Unified dashboard for candidate discovery, outreach status, and conversion analytics.</p>
                  </div>
                  <div className="flex gap-4">
                    <button
                      onClick={handleRunAutomation}
                      disabled={isRunning}
                      className="px-8 py-3 rounded-2xl bg-blue-500 text-white text-xs font-bold uppercase tracking-widest hover:bg-blue-600 transition-all shadow-[0_0_30px_rgba(59,130,246,0.2)] disabled:opacity-50 flex items-center gap-2"
                    >
                      {isRunning ? <><span className="animate-spin inline-block w-3 h-3 border-2 border-white/30 border-t-white rounded-full" /> Running…</> : <><Play size={14} /> Run Automation</>}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-6">
                  <StatCard label="Total Processed" value={total > 0 ? String(total) : "—"} icon={FileSpreadsheet} />
                  <StatCard label="Discovery Rate" value={total > 0 ? `${discRate}%` : "—"} icon={Search} trend={total > 0 ? `${foundRows.length} found` : undefined} />
                  <StatCard label="Emails Sent" value={sentRows.length > 0 ? String(sentRows.length) : "—"} icon={Send} trend={notFound + failed > 0 ? `${notFound + failed} failed` : undefined} />
                  <StatCard label="Response Rate" value={responseRate !== null ? `${responseRate}%` : "—"} icon={BarChart3} trend={repliedCnt > 0 ? `${repliedCnt} replied` : awaitingCnt > 0 ? `${awaitingCnt} awaiting` : undefined} />
                  <StatCard label="Awaiting Reply" value={sentRows.length > 0 ? String(awaitingCnt) : "—"} icon={Clock} trend={awaitingCnt > 0 && sentRows.length > 0 ? `of ${sentRows.length} sent` : undefined} />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                  <div className="lg:col-span-2 bg-[#0c0c0c] p-10 rounded-[2.5rem] border border-white/5 relative overflow-hidden group">
                    <div className="absolute top-0 right-0 w-96 h-96 bg-blue-500/5 blur-[120px] rounded-full -mr-48 -mt-48" />
                    <div className="flex justify-between items-center mb-10">
                      <div>
                        <h3 className="text-xl text-white font-serif italic mb-1">Outreach History</h3>
                        <p className="text-[10px] text-gray-500 uppercase tracking-widest font-bold">Emails sent per day</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="w-1.5 h-1.5 rounded-full bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.8)]" />
                        <span className="text-[10px] text-gray-400 font-bold uppercase tracking-widest">Sent</span>
                      </div>
                    </div>
                    <div className="h-72 w-full">
                      {chartData.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-gray-700 space-y-2">
                          <BarChart3 size={32} />
                          <p className="text-xs">No outreach data yet — run automation first</p>
                        </div>
                      ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={chartDisplay}>
                          <defs>
                            <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.2}/>
                              <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#ffffff05" vertical={false} />
                          <XAxis dataKey="name" stroke="#333" fontSize={10} axisLine={false} tickLine={false} dy={10} />
                          <YAxis stroke="#333" fontSize={10} axisLine={false} tickLine={false} dx={-10} allowDecimals={false} />
                          <RechartsTooltip
                            cursor={{ stroke: 'rgba(59,130,246,0.2)', strokeWidth: 1 }}
                            contentStyle={{ backgroundColor: '#0c0c0c', border: '1px solid rgba(255,255,255,0.05)', borderRadius: '16px', padding: '12px' }}
                            itemStyle={{ color: '#fff', fontSize: '12px', fontWeight: 'bold' }}
                            formatter={(v: any) => [`${v} sent`, "Emails"]}
                          />
                          <Area type="monotone" dataKey="value" stroke="#3b82f6" strokeWidth={3} fillOpacity={1} fill="url(#colorValue)" dot={{ fill: "#3b82f6", r: 4 }} />
                        </AreaChart>
                      </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  <div className="bg-[#0c0c0c] p-10 rounded-[2.5rem] border border-white/5 flex flex-col">
                    <h3 className="text-xl text-white font-serif italic mb-8">Recent Activity</h3>
                    {recentActivity.length === 0 ? (
                      <div className="flex-1 flex flex-col items-center justify-center text-gray-700 space-y-3">
                        <Clock size={28} />
                        <p className="text-xs text-center">No activity yet.<br/>Run automation to see results here.</p>
                      </div>
                    ) : (
                    <div className="flex-1 space-y-6">
                      {recentActivity.map((a, i) => {
                        const isSent   = a.status === "sent";
                        const isFailed = a.status === "send_failed" || a.status === "not_found";
                        return (
                        <div key={i} className="flex items-center gap-4 group">
                          <div className={cn(
                            "w-11 h-11 rounded-2xl flex items-center justify-center border shrink-0 transition-all",
                            isSent   ? "border-emerald-500/20 bg-emerald-500/5 text-emerald-500 group-hover:bg-emerald-500/10" :
                            isFailed ? "border-rose-500/20 bg-rose-500/5 text-rose-500 group-hover:bg-rose-500/10" :
                                       "border-blue-500/20 bg-blue-500/5 text-blue-400"
                          )}>
                            {isSent ? <CheckCircle2 size={16} /> : isFailed ? <AlertCircle size={16} /> : <Send size={16} />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium text-gray-200 truncate group-hover:text-white transition-colors">{a.company || "—"}</div>
                            <div className={cn(
                              "text-[10px] uppercase tracking-widest font-bold mt-0.5",
                              isSent ? "text-emerald-600" : isFailed ? "text-rose-600" : "text-blue-600"
                            )}>{a.status.replace("_", " ")}</div>
                          </div>
                          <div className="text-[10px] text-gray-700 font-mono shrink-0">{a.time}</div>
                        </div>
                        );
                      })}
                    </div>
                    )}
                    <button
                      onClick={() => setActiveTab("results")}
                      className="mt-8 group flex items-center justify-center gap-2 text-xs font-bold text-gray-600 hover:text-blue-500 transition-colors uppercase tracking-widest"
                    >
                      View All Results
                      <ArrowUpRight size={14} className="group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                    </button>
                  </div>
                </div>

                {/* Replies from Outreach */}
                <div className="bg-[#0c0c0c] rounded-[2.5rem] border border-white/5 overflow-hidden">
                  <div className="flex items-center justify-between px-10 py-7 border-b border-white/5">
                    <div>
                      <h3 className="text-xl text-white font-serif italic">Replies from Outreach</h3>
                      <p className="text-[11px] text-gray-600 mt-1">
                        {Object.keys(replyStatuses).length === 0
                          ? "Go to Workflow Engine → click Sync Replies to check your Gmail for responses"
                          : `${repliedCnt} of ${sentRows.length} outreach emails received a reply — ${responseRate ?? 0}% response rate`}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      {responseRate !== null && (
                        <div className={cn(
                          "px-5 py-2.5 rounded-2xl border text-sm font-bold font-serif italic",
                          responseRate >= 50 ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400" :
                          responseRate >= 20 ? "bg-blue-500/10 border-blue-500/20 text-blue-400" :
                                              "bg-amber-500/10 border-amber-500/20 text-amber-400"
                        )}>
                          {responseRate}% response rate
                        </div>
                      )}
                      <button
                        onClick={() => setActiveTab("applications")}
                        className="px-5 py-2.5 rounded-2xl bg-white/5 border border-white/5 text-[10px] text-white font-bold uppercase tracking-widest hover:bg-white/10 transition-all flex items-center gap-2"
                      >
                        Sync Replies <ArrowUpRight size={12} />
                      </button>
                    </div>
                  </div>

                  {Object.keys(replyStatuses).length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 space-y-4 text-center">
                      <div className="w-16 h-16 rounded-full bg-white/5 flex items-center justify-center text-gray-700">
                        <Mail size={28} />
                      </div>
                      <p className="text-gray-600 text-sm max-w-sm">
                        Reply data not loaded yet.<br />Go to <button onClick={() => setActiveTab("applications")} className="text-blue-400 underline">Workflow Engine</button> and click <span className="text-white font-medium">Sync Replies</span>.
                      </p>
                    </div>
                  ) : repliedRows.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 space-y-4 text-center">
                      <div className="w-16 h-16 rounded-full bg-amber-500/5 border border-amber-500/10 flex items-center justify-center text-amber-600">
                        <Clock size={28} />
                      </div>
                      <p className="text-gray-600 text-sm">No replies received yet for <span className="text-white">{sentRows.length}</span> outreach emails sent.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.04]">
                      {repliedRows.map((row, i) => (
                        <div key={i} className="flex items-center gap-6 px-10 py-5 hover:bg-white/[0.02] transition-colors group">
                          <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                            <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_#10b981]" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-3 mb-0.5">
                              <span className="text-white font-medium group-hover:text-emerald-400 transition-colors">{row.company}</span>
                              {row.role && <span className="text-[11px] text-gray-600 font-mono">· {row.role}</span>}
                            </div>
                            <div className="text-xs text-blue-400/80 font-mono">{row.recruiterEmail}</div>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="px-3 py-1 rounded-xl text-[10px] font-bold uppercase tracking-widest bg-emerald-500/8 border border-emerald-500/15 text-emerald-400">Replied</span>
                            <span className="text-[10px] text-gray-700 font-mono">{row.time}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
              );
            })()}

            {/* ── WORKFLOW ENGINE ── */}
            {activeTab === "applications" && (
              <motion.div
                key="apps"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-12 max-w-7xl mx-auto"
              >
                <div className="flex justify-between items-end">
                  <div>
                    <h2 className="text-4xl text-white font-serif italic tracking-tight mb-3">Workflow Engine</h2>
                    <p className="text-gray-500 text-sm">Real-time status of candidate processing and email outreach.</p>
                  </div>
                  <div className="flex gap-3">
                    <button
                      onClick={handleCheckReplies}
                      disabled={checkingReplies || !isAuthenticated}
                      className="px-5 py-3 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-xs text-blue-400 font-bold uppercase tracking-widest hover:bg-blue-500/20 transition-all flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {checkingReplies ? (
                        <span className="animate-spin inline-block w-3 h-3 border-2 border-blue-400/30 border-t-blue-400 rounded-full" />
                      ) : (
                        <Mail size={14} />
                      )}
                      Sync Replies
                    </button>
                  </div>
                </div>

                {Object.keys(replyStatuses).length > 0 && (() => {
                  const total   = Object.keys(replyStatuses).length;
                  const replied = Object.values(replyStatuses).filter(Boolean).length;
                  const awaiting = total - replied;
                  return (
                    <div className="flex items-center gap-6 bg-[#0c0c0c] border border-white/5 rounded-2xl px-8 py-5">
                      <div className="flex items-center gap-3">
                        <div className="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_6px_#10b981]" />
                        <span className="text-xs text-gray-500 uppercase tracking-widest font-bold">Replied</span>
                        <span className="text-2xl text-white font-serif italic">{replied}</span>
                      </div>
                      <div className="w-px h-8 bg-white/5" />
                      <div className="flex items-center gap-3">
                        <div className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                        <span className="text-xs text-gray-500 uppercase tracking-widest font-bold">Awaiting</span>
                        <span className="text-2xl text-white font-serif italic">{awaiting}</span>
                      </div>
                      <div className="w-px h-8 bg-white/5" />
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-gray-500 uppercase tracking-widest font-bold">Response Rate</span>
                        <span className="text-2xl text-emerald-400 font-serif italic">{total > 0 ? Math.round((replied / total) * 100) : 0}%</span>
                      </div>
                    </div>
                  );
                })()}

                <div className="bg-[#0c0c0c] rounded-[2.5rem] border border-white/5 overflow-hidden">
                  {applications.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-24 space-y-6">
                      <div className="w-16 h-16 rounded-full bg-white/5 flex items-center justify-center text-gray-700">
                        <FileSpreadsheet size={32} />
                      </div>
                      <p className="text-gray-600 text-sm">No results yet. Run automation from the Command Center.</p>
                      <p className="text-gray-700 text-xs">Past runs are stored in <button onClick={() => setActiveTab("results")} className="text-blue-400 underline">Outreach Results</button>.</p>
                    </div>
                  ) : (
                  <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-white/5 bg-white/[0.01]">
                        <th className="px-8 py-6 text-[10px] uppercase tracking-[0.2em] text-gray-600 font-bold">Role / Date</th>
                        <th className="px-8 py-6 text-[10px] uppercase tracking-[0.2em] text-gray-600 font-bold">Company / Platform</th>
                        <th className="px-8 py-6 text-[10px] uppercase tracking-[0.2em] text-gray-600 font-bold">Recruiter</th>
                        <th className="px-8 py-6 text-[10px] uppercase tracking-[0.2em] text-gray-600 font-bold">Send Status</th>
                        <th className="px-8 py-6 text-[10px] uppercase tracking-[0.2em] text-gray-600 font-bold">Reply</th>
                        <th className="px-8 py-6 text-[10px] uppercase tracking-[0.2em] text-gray-600 font-bold text-right">Sent</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {applications.map((app) => {
                        const replyKey = `${app.companyName}||${app.recruiterEmail || ""}`;
                        const replyChecked = replyStatuses[replyKey] !== undefined;
                        const replied = replyStatuses[replyKey] === true;
                        return (
                        <tr key={app.id} className="group hover:bg-white/[0.02] transition-colors">
                          <td className="px-8 py-5">
                            <div className="text-white font-medium group-hover:text-blue-400 transition-colors text-sm">{app.role}</div>
                            <div className="text-xs text-gray-700 font-mono mt-0.5">{app.appDate}</div>
                          </td>
                          <td className="px-8 py-5">
                            <div className="text-gray-300 font-serif italic">{app.companyName}</div>
                            {app.source && <div className="text-xs text-gray-700 mt-0.5">{app.source}</div>}
                          </td>
                          <td className="px-8 py-5">
                            {app.recruiterEmail ? (
                              <div className="flex items-center gap-2">
                                <div className="text-blue-400/80 font-mono text-xs">{app.recruiterEmail}</div>
                                <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                              </div>
                            ) : (
                              <div className="text-gray-700 italic text-xs">Not found</div>
                            )}
                          </td>
                          <td className="px-8 py-5">
                            <StatusBadge status={app.status} />
                          </td>
                          <td className="px-8 py-5">
                            {app.status !== "sent" ? (
                              <span className="text-gray-700 text-xs">—</span>
                            ) : replyChecked ? (
                              replied ? (
                                <div className="flex items-center gap-2">
                                  <div className="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_6px_#10b981]" />
                                  <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-400">Replied</span>
                                </div>
                              ) : (
                                <div className="flex items-center gap-2">
                                  <div className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                                  <span className="text-[10px] font-bold uppercase tracking-widest text-amber-500">Awaiting</span>
                                </div>
                              )
                            ) : (
                              <span className="text-gray-700 text-xs italic">Click Sync Replies</span>
                            )}
                          </td>
                          <td className="px-8 py-5 text-right">
                            <div className="text-xs text-gray-700 font-mono">{app.lastUpdate}</div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  </div>
                  )}
                </div>
              </motion.div>
            )}

            {/* ── OUTREACH RESULTS (replaces Tracker Sheet) ── */}
            {activeTab === "results" && (
              <motion.div
                key="results"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-10 max-w-7xl mx-auto"
              >
                <div className="flex justify-between items-end">
                  <div>
                    <h2 className="text-4xl text-white font-serif italic tracking-tight mb-3">Outreach Results</h2>
                    <p className="text-gray-500 text-sm">All automation runs stored locally — no Google Sheet required.</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => loadResults(connectedEmail || undefined)}
                      disabled={resultsLoading}
                      className="px-5 py-3 rounded-2xl bg-white/5 border border-white/5 text-xs text-white font-bold uppercase tracking-widest hover:bg-white/10 transition-all flex items-center gap-2 disabled:opacity-40"
                    >
                      {resultsLoading ? (
                        <span className="animate-spin inline-block w-3 h-3 border-2 border-white/30 border-t-white rounded-full" />
                      ) : (
                        <ArrowUpRight size={14} className="rotate-180" />
                      )}
                      Refresh
                    </button>
                    {myResults.length > 0 && connectedEmail && (
                      <button
                        onClick={handleClearResults}
                        disabled={clearingResults}
                        className="px-5 py-3 rounded-2xl bg-red-500/10 border border-red-500/20 text-xs text-red-400 font-bold uppercase tracking-widest hover:bg-red-500/20 transition-all flex items-center gap-2 disabled:opacity-40"
                      >
                        {clearingResults ? (
                          <span className="animate-spin inline-block w-3 h-3 border-2 border-red-400/30 border-t-red-400 rounded-full" />
                        ) : (
                          <Trash2 size={14} />
                        )}
                        Clear All
                      </button>
                    )}
                  </div>
                </div>

                {/* Summary stats */}
                {myResults.length > 0 && (() => {
                  const sent      = myResults.filter(r => r.status === "sent").length;
                  const found     = myResults.filter(r => r.status === "found").length;
                  const notFound  = myResults.filter(r => r.status === "not_found").length;
                  const failed    = myResults.filter(r => r.status === "send_failed").length;
                  return (
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      {[
                        { label: "Sent",       value: sent,     cls: "border-emerald-500/20 text-emerald-400" },
                        { label: "Found",      value: found,    cls: "border-blue-500/20 text-blue-400" },
                        { label: "Not Found",  value: notFound, cls: "border-gray-500/20 text-gray-500" },
                        { label: "Send Failed",value: failed,   cls: "border-red-500/20 text-red-400" },
                      ].map(({ label, value, cls }) => (
                        <div key={label} className={cn("bg-[#0c0c0c] p-5 rounded-2xl border", cls)}>
                          <div className="text-[10px] uppercase tracking-widest text-gray-600 font-bold mb-2">{label}</div>
                          <div className={cn("text-3xl font-serif italic font-light", cls.split(" ")[1])}>{value}</div>
                        </div>
                      ))}
                    </div>
                  );
                })()}

                {/* Loading state */}
                {resultsLoading && (
                  <div className="bg-[#0c0c0c] p-20 rounded-[2.5rem] border border-white/5 flex flex-col items-center justify-center text-center space-y-6">
                    <div className="w-12 h-12 border-2 border-white/10 border-t-blue-500 rounded-full animate-spin" />
                    <p className="text-gray-500 text-sm">Loading results…</p>
                  </div>
                )}

                {/* Empty state */}
                {!resultsLoading && myResults.length === 0 && (
                  <div className="bg-[#0c0c0c] p-20 rounded-[2.5rem] border border-white/5 flex flex-col items-center justify-center text-center space-y-6">
                    <div className="w-20 h-20 rounded-full bg-white/5 flex items-center justify-center text-gray-700">
                      <Inbox size={40} />
                    </div>
                    <h3 className="text-2xl text-white font-serif italic">No Results Yet</h3>
                    <p className="text-gray-600 max-w-md">
                      {!isAuthenticated
                        ? "Connect your Google account, add a Source Sheet, and run automation to see results here."
                        : "Run automation from Command Center — results will be stored here automatically."}
                    </p>
                    <button
                      onClick={handleRunAutomation}
                      disabled={isRunning || !isAuthenticated}
                      className="px-8 py-3 rounded-2xl bg-blue-500 text-white text-xs font-bold uppercase tracking-widest hover:bg-blue-600 transition-all disabled:opacity-40 flex items-center gap-2"
                    >
                      <Play size={14} /> Run Automation
                    </button>
                  </div>
                )}

                {/* Results cards grid */}
                {!resultsLoading && myResults.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                    {[...myResults].reverse().map((r) => {
                      const replyKey  = `${r.company}||${r.recruiterEmail}`;
                      const repliedStatus = replyStatuses[replyKey];
                      return (
                        <motion.div
                          key={r.id}
                          initial={{ opacity: 0, scale: 0.97 }}
                          animate={{ opacity: 1, scale: 1 }}
                          className="bg-[#0c0c0c] border border-white/5 rounded-3xl p-7 flex flex-col gap-4 hover:border-white/10 transition-colors group"
                        >
                          {/* Header row */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex-1 min-w-0">
                              <div className="text-white font-serif italic text-lg leading-tight truncate group-hover:text-blue-400 transition-colors">
                                {r.company}
                              </div>
                              {r.role && (
                                <div className="text-xs text-gray-500 mt-0.5 truncate">{r.role}</div>
                              )}
                            </div>
                            <StatusBadge status={r.status} />
                          </div>

                          {/* Recruiter email */}
                          {r.recruiterEmail ? (
                            <div className="flex items-center gap-2 bg-white/[0.03] border border-white/5 rounded-xl px-4 py-2.5">
                              <Mail size={12} className="text-blue-400 shrink-0" />
                              <span className="text-blue-400/90 font-mono text-xs truncate">{r.recruiterEmail}</span>
                              {repliedStatus === true && (
                                <span className="ml-auto shrink-0 text-[10px] text-emerald-400 font-bold uppercase tracking-widest">Replied</span>
                              )}
                              {repliedStatus === false && (
                                <span className="ml-auto shrink-0 text-[10px] text-amber-500 font-bold uppercase tracking-widest">Awaiting</span>
                              )}
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 bg-white/[0.02] border border-white/5 rounded-xl px-4 py-2.5 text-gray-700 text-xs italic">
                              <XCircle size={12} className="shrink-0" />
                              No recruiter email found
                            </div>
                          )}

                          {/* Meta row */}
                          <div className="flex items-center gap-3 text-[11px] text-gray-700">
                            {r.source && (
                              <span className="bg-white/5 px-2.5 py-1 rounded-lg font-medium">{r.source}</span>
                            )}
                            {r.website && (
                              <span className="bg-white/5 px-2.5 py-1 rounded-lg font-mono">{r.website}</span>
                            )}
                            <span className="ml-auto font-mono">{timeAgo(r.timestamp)}</span>
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>
                )}
              </motion.div>
            )}

            {/* ── SYSTEM CONFIG ── */}
            {activeTab === "settings" && (
              <motion.div
                key="settings"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="max-w-3xl space-y-12 mx-auto"
              >
                <div>
                  <h2 className="text-4xl text-white font-serif italic tracking-tight mb-3">Integration Hub</h2>
                  <p className="text-gray-500 text-sm">Configure your automation endpoints and cloud data sources.</p>
                </div>

                <div className="space-y-8">

                  {detectedCandidate?.email && (
                    <div className={cn(
                      "flex items-center gap-4 p-5 rounded-2xl border",
                      connectedEmail === detectedCandidate.email
                        ? "bg-emerald-500/5 border-emerald-500/20"
                        : "bg-amber-500/5 border-amber-500/20"
                    )}>
                      <div className={cn(
                        "w-10 h-10 rounded-full flex items-center justify-center text-lg font-bold border shrink-0",
                        connectedEmail === detectedCandidate.email
                          ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400"
                          : "bg-amber-500/10 border-amber-500/20 text-amber-400"
                      )}>
                        {detectedCandidate.name?.[0]?.toUpperCase() || "?"}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className={cn("text-[10px] uppercase tracking-widest font-bold",
                          connectedEmail === detectedCandidate.email ? "text-emerald-500" : "text-amber-500"
                        )}>
                          {connectedEmail === detectedCandidate.email ? "✓ Candidate Detected & Matched" : "⚠ Candidate Detected — Account Mismatch"}
                        </div>
                        <div className="text-sm text-white font-medium">{detectedCandidate.name}</div>
                        <div className="text-xs text-gray-500 font-mono">{detectedCandidate.email}</div>
                      </div>
                      {connectedEmail !== detectedCandidate.email && (
                        <button
                          onClick={() => handleConnect(detectedCandidate.email!)}
                          className="shrink-0 px-4 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-400 font-bold uppercase tracking-widest hover:bg-amber-500/20 transition-all"
                        >
                          Connect as this email
                        </button>
                      )}
                    </div>
                  )}

                  {connectedEmail && (
                    <div className="flex items-center gap-4 p-5 bg-blue-500/5 border border-blue-500/10 rounded-2xl">
                      <CheckCircle2 size={18} className="text-blue-400 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <div className="text-[10px] uppercase tracking-widest text-blue-400 font-bold">Sending Emails As</div>
                        <div className="text-sm text-white font-mono truncate">{connectedEmail}</div>
                      </div>
                      <div className="text-[10px] text-gray-600 text-right shrink-0">Results stored per account<br/>Switch accounts to set a different sheet</div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">

                    {/* Source sheet */}
                    <div className="space-y-3">
                      <label className="text-[10px] uppercase tracking-widest text-gray-700 font-bold block ml-2">
                        Source Spreadsheet ID
                        {connectedEmail && (
                          <span className="ml-2 text-gray-700 normal-case tracking-normal font-normal">
                            — per account
                          </span>
                        )}
                      </label>
                      <div className="relative group">
                        <div className="absolute inset-y-0 left-0 pl-5 flex items-center pointer-events-none text-gray-600 group-focus-within:text-blue-500 transition-colors">
                          <FileSpreadsheet size={18} />
                        </div>
                        <input
                          type="text"
                          value={sourceId}
                          onChange={(e) => { setSourceId(extractSheetId(e.target.value)); setSheetTestResult(null); }}
                          onPaste={(e) => { e.preventDefault(); const pasted = e.clipboardData.getData("text"); setSourceId(extractSheetId(pasted)); setSheetTestResult(null); }}
                          placeholder="Paste full Sheet URL or just the ID..."
                          className="w-full bg-[#0c0c0c] border border-white/5 rounded-3xl py-5 pl-14 pr-8 text-white placeholder:text-gray-800 outline-hidden focus:border-blue-500/50 transition-all font-mono text-sm"
                        />
                      </div>
                      <button
                        onClick={handleTestSheet}
                        disabled={testingSheet || !sourceId.trim()}
                        className="w-full py-3 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-400 text-xs font-bold uppercase tracking-widest hover:bg-blue-500/20 transition-all disabled:opacity-40"
                      >
                        {testingSheet ? "Testing..." : "▶ Test Sheet Access"}
                      </button>
                      {sheetTestResult && (
                        <div className={`p-4 rounded-2xl text-xs leading-relaxed ${sheetTestResult.ok ? "bg-emerald-500/10 border border-emerald-500/20 text-emerald-400" : "bg-rose-500/10 border border-rose-500/20 text-rose-400"}`}>
                          {sheetTestResult.ok
                            ? `✓ Sheet found: "${sheetTestResult.title}"`
                            : `✗ ${sheetTestResult.error}`}
                          {!sheetTestResult.ok && connectedEmail && (
                            <div className="mt-2 text-gray-500 font-mono">Share with: <span className="text-white">{connectedEmail}</span></div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Tracker sheet (optional) */}
                    <div className="space-y-3">
                      <label className="text-[10px] uppercase tracking-widest text-gray-700 font-bold block ml-2">
                        Tracker Spreadsheet ID
                        <span className="ml-2 text-gray-700 normal-case tracking-normal font-normal">— optional</span>
                      </label>
                      <div className="relative group">
                        <div className="absolute inset-y-0 left-0 pl-5 flex items-center pointer-events-none text-gray-600 group-focus-within:text-blue-500 transition-colors">
                          <Target size={18} />
                        </div>
                        <input
                          type="text"
                          value={trackerId}
                          onChange={(e) => setTrackerId(extractSheetId(e.target.value))}
                          onPaste={(e) => { e.preventDefault(); const pasted = e.clipboardData.getData("text"); setTrackerId(extractSheetId(pasted)); }}
                          placeholder="Paste Tracker Sheet URL or ID..."
                          className="w-full bg-[#0c0c0c] border border-white/5 rounded-3xl py-5 pl-14 pr-8 text-white placeholder:text-gray-800 outline-hidden focus:border-blue-500/50 transition-all font-mono text-sm"
                        />
                      </div>
                      <p className="text-[11px] text-gray-700 ml-2 leading-relaxed">
                        If set, results are <span className="text-gray-500">also</span> written to this Google Sheet after each run — in addition to the local Outreach Results cards.
                      </p>
                      {trackerId && (
                        <a
                          href={`https://docs.google.com/spreadsheets/d/${trackerId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 text-[11px] text-blue-400/70 hover:text-blue-400 transition-colors ml-2"
                        >
                          Open tracker sheet <ArrowUpRight size={11} />
                        </a>
                      )}
                    </div>

                  </div>

                  <div className="p-10 bg-blue-500/5 border border-blue-500/10 rounded-[2.5rem] relative overflow-hidden group">
                    <div className="absolute top-0 right-0 p-8 text-blue-500 opacity-20 group-hover:opacity-40 transition-opacity">
                      <AlertCircle size={80} />
                    </div>
                    <h4 className="text-xl text-white font-serif italic mb-6">Workflow Requirements</h4>
                    <div className="space-y-6">
                      {[
                        { title: 'Data Schema', desc: 'Ensure Sheet1 has columns: Date, Role, Company, Platform (any order)' },
                        { title: 'API Permissions', desc: 'OAuth client must have Sheets & Gmail (send + read) scopes active' },
                        { title: 'Credit Balance', desc: 'Verify Hunter.io / Prospeo API keys in environment config' },
                        { title: 'Results Storage', desc: 'Results saved locally as cards (always) + optionally synced to your Tracker Sheet' },
                      ].map((req, i) => (
                        <div key={i} className="flex gap-5">
                          <div className="w-10 h-10 rounded-2xl bg-white/5 flex items-center justify-center text-blue-500 font-mono font-bold">
                            0{i+1}
                          </div>
                          <div>
                            <div className="text-sm text-gray-200 font-medium">{req.title}</div>
                            <div className="text-xs text-gray-600">{req.desc}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {/* ── MESSAGE CENTER ── */}
            {activeTab === "templates" && (
              <motion.div
                key="templates"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-10 max-w-4xl mx-auto"
              >
                <div>
                  <h2 className="text-4xl text-white font-serif italic tracking-tight mb-3">Message Architect</h2>
                  <p className="text-gray-500 text-sm">Dynamic variable injection and tone-calibrated templates.</p>
                </div>

                <div className="bg-[#0c0c0c] border border-white/5 rounded-2xl px-8 py-6 space-y-5">
                  <div className="flex items-center justify-between">
                    <div className="text-[10px] uppercase tracking-widest text-gray-600 font-bold">Variables from your Sheet — click to copy</div>
                    <span className="text-[10px] text-gray-700 bg-white/5 px-3 py-1 rounded-full">Not from email discovery</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      {
                        token: "{role}",
                        source: "Sheet col: \"role\"",
                        note: "Job title you applied for — read from your source sheet",
                        example: previewRow?.role || "AWS Developer",
                      },
                      {
                        token: "{company}",
                        source: "Sheet col: \"company\"",
                        note: "Company you applied to — read from your source sheet",
                        example: previewRow?.company || "CGI",
                      },
                      {
                        token: "{candidate_name}",
                        source: "Connected Google account",
                        note: "Your full name — taken from your signed-in Google account",
                        example: detectedCandidate?.name || connectedEmail?.split("@")[0] || "Jane Doe",
                      },
                      {
                        token: "{candidate_email}",
                        source: "Connected Google account",
                        note: "Your Gmail address — taken from your signed-in Google account",
                        example: detectedCandidate?.email || connectedEmail || "jane@example.com",
                      },
                    ].map(({ token, source, note, example }) => (
                      <button
                        key={token}
                        onClick={() => navigator.clipboard.writeText(token)}
                        title={`Click to copy ${token}`}
                        className="group text-left flex flex-col gap-1.5 px-5 py-4 rounded-2xl bg-white/[0.03] border border-white/5 hover:bg-blue-500/5 hover:border-blue-500/20 transition-all"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-blue-400 font-mono text-sm font-bold">{token}</span>
                          <span className="text-[10px] text-gray-700 group-hover:text-blue-500/60 transition-colors font-mono uppercase tracking-widest">copy</span>
                        </div>
                        <div className="text-[11px] text-gray-600"><span className="text-gray-400 font-medium">{source}</span></div>
                        <div className="text-[10px] text-gray-700 italic">{note}</div>
                        <div className="mt-1 text-[10px] text-emerald-600 font-mono">e.g. → {example}</div>
                      </button>
                    ))}
                  </div>

                  <p className="text-[11px] text-gray-700 border-t border-white/5 pt-4">
                    ✦ <span className="text-gray-500">{"{role}"} and {"{company}"}</span> are filled per-row from your source sheet. <span className="text-gray-500">{"{candidate_name}"} and {"{candidate_email}"}</span> come from your connected Google account — the same account emails are sent from.
                  </p>
                </div>

                {(() => {
                  const previewRole    = previewRow?.role    || null;
                  const previewCompany = previewRow?.company || null;
                  const previewName    = detectedCandidate?.name  || connectedEmail?.split("@")[0] || "Your Name";
                  const previewEmail   = detectedCandidate?.email || connectedEmail || "you@gmail.com";
                  const hasRealData    = !!(previewRole && previewCompany);

                  const fill = (tmpl: string) =>
                    tmpl
                      .replace(/\{role\}/g,           previewRole    || "[role from sheet]")
                      .replace(/\{company\}/g,         previewCompany || "[company from sheet]")
                      .replace(/\{candidate_name\}/g,  previewName)
                      .replace(/\{candidate_email\}/g, previewEmail);

                  return (
                  <>
                  <div className="bg-[#0c0c0c] p-12 rounded-[3rem] border border-white/5 space-y-8 relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-80 h-80 bg-blue-500/5 blur-[100px] rounded-full -mr-40 -mt-40" />

                    <div className="flex justify-between items-center">
                      <div className="space-y-1">
                        <h4 className="text-white font-serif italic text-lg">Active Flow Template</h4>
                        <p className="text-[10px] text-gray-600 uppercase tracking-widest font-bold">
                          {hasRealData
                            ? `Previewing with real data — ${previewRole} @ ${previewCompany}`
                            : "Use {role} and {company} — filled per-row from your sheet"}
                        </p>
                      </div>
                      <div className="flex gap-3">
                        <button
                          onClick={() => { setTemplateSubject(DEFAULT_SUBJECT); setTemplateBody(DEFAULT_BODY); }}
                          className="px-6 py-2.5 rounded-full border border-white/10 text-[10px] text-gray-500 font-bold uppercase tracking-widest hover:text-white hover:bg-white/5 transition-all"
                        >Reset Default</button>
                        <button
                          onClick={handleSaveTemplate}
                          className="px-6 py-2.5 rounded-full bg-white text-black text-[10px] font-bold uppercase tracking-widest shadow-xl"
                        >Commit Changes</button>
                      </div>
                    </div>

                    <div className="space-y-6 pt-4">
                      <div>
                        <label className="text-[10px] uppercase tracking-widest text-gray-700 font-bold block ml-2 mb-3">Subject Line Pattern</label>
                        <input
                          type="text"
                          value={templateSubject}
                          onChange={(e) => setTemplateSubject(e.target.value)}
                          className="w-full bg-[#050505] border border-white/5 rounded-2xl py-4 px-6 text-white text-sm font-medium focus:border-blue-500/50 transition-all outline-hidden"
                          placeholder='e.g. Following up on my {role} application at {company}'
                        />
                        {templateSubject && (
                          <div className="mt-2 ml-2 text-[11px] font-mono flex items-center gap-2">
                            <span className="text-gray-700">Preview →</span>
                            <span className={hasRealData ? "text-emerald-500" : "text-gray-500"}>
                              {fill(templateSubject)}
                            </span>
                            {hasRealData && (
                              <span className="text-[9px] bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 px-2 py-0.5 rounded-full font-bold uppercase tracking-widest">live data</span>
                            )}
                          </div>
                        )}
                      </div>
                      <div>
                        <label className="text-[10px] uppercase tracking-widest text-gray-700 font-bold block ml-2 mb-3">Intelligent Draft</label>
                        <textarea
                          rows={12}
                          value={templateBody}
                          onChange={(e) => setTemplateBody(e.target.value)}
                          className="w-full bg-[#050505] border border-white/5 rounded-[2rem] py-8 px-10 text-gray-300 font-serif italic text-xl leading-relaxed outline-hidden focus:border-blue-500/50 transition-all"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="bg-[#0c0c0c] rounded-[2.5rem] border border-white/5 overflow-hidden">
                    <div className="px-10 py-6 border-b border-white/5 flex items-center justify-between">
                      <div>
                        <h4 className="text-white font-serif italic text-lg">Live Email Preview</h4>
                        <p className="text-[11px] text-gray-600 mt-0.5">
                          {hasRealData
                            ? <>Showing real values: <span className="text-blue-400 font-mono">{previewRole}</span> at <span className="text-blue-400 font-mono">{previewCompany}</span></>
                            : "Set your Source Sheet in System Config to see preview with real data"}
                        </p>
                      </div>
                      {hasRealData && (
                        <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                          <div className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          <span className="text-[10px] text-emerald-400 font-bold uppercase tracking-widest">Live Data</span>
                        </div>
                      )}
                    </div>

                    <div className="p-10 space-y-6">
                      <div className="flex items-start gap-4">
                        <span className="text-[10px] text-gray-700 uppercase tracking-widest font-bold pt-1 w-16 shrink-0">Subject</span>
                        <div className="flex-1 px-5 py-3 bg-white/[0.03] border border-white/5 rounded-xl">
                          <span className="text-white text-sm font-medium">{fill(templateSubject) || "—"}</span>
                        </div>
                      </div>
                      <div className="flex items-start gap-4">
                        <span className="text-[10px] text-gray-700 uppercase tracking-widest font-bold pt-1 w-16 shrink-0">To</span>
                        <div className="flex-1 px-5 py-3 bg-white/[0.03] border border-white/5 rounded-xl flex items-center gap-2">
                          <span className="text-blue-400/80 text-sm font-mono">
                            recruiter@{(previewCompany || "company").toLowerCase().replace(/\s+/g, "")}.com
                          </span>
                          <span className="text-[10px] text-gray-700 italic">(discovered by Hunter.io at run time)</span>
                        </div>
                      </div>
                      <div className="flex items-start gap-4">
                        <span className="text-[10px] text-gray-700 uppercase tracking-widest font-bold pt-1 w-16 shrink-0">Body</span>
                        <div className="flex-1 px-6 py-5 bg-white/[0.03] border border-white/5 rounded-2xl">
                          <pre className="text-gray-300 text-sm leading-relaxed font-sans whitespace-pre-wrap">
                            {fill(templateBody)}
                          </pre>
                        </div>
                      </div>
                      {!hasRealData && (
                        <p className="text-center text-[11px] text-gray-700 pt-2">
                          💡 Go to <button onClick={() => setActiveTab("settings")} className="text-blue-400 underline">System Config</button> → set your Source Sheet ID → open Message Center again to see live preview.
                        </p>
                      )}
                    </div>
                  </div>
                  </>
                  );
                })()}
              </motion.div>
            )}

          </AnimatePresence>
        </div>
      </main>

    </div>
  );
};

export default App;
