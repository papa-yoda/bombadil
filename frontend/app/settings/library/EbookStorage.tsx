"use client";
import { useEffect, useState } from "react";
import { retryCalibreIssues, type CalibreRetry, fetchCalibreStatus, linkCalibreImport, getBooks, getIntegrations, monitorCalibre, type IntegrationSettings } from "@/lib/api";
import { useInbox } from "@/components/layout/InboxStatus";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import FeatureSwitch from "../_components/FeatureSwitch";
import CalibreBulkImport from "./CalibreBulkImport";
import IntegrationCard from "../_components/IntegrationCard";

export default function EbookStorage() {
  const { refresh: refreshInbox } = useInbox();
  const [calibre,setCalibre] = useState<IntegrationSettings|null>(null);
  const [status,setStatus] = useState<Awaited<ReturnType<typeof fetchCalibreStatus>>|null>(null);
  const [matches,setMatches] = useState<{id:number;title:string;author?:string|null}[]>([]);
  const [error,setError] = useState("");
  const [statusError, setStatusError] = useState("");
  const [saving, setSaving] = useState(false);
  const uploads = status?.uploads.filter(u => u.state === "failed" || Boolean(u.detail)) ?? [];
  const imports = status?.imports.filter(i => i.state === "review" || (["manual","legacy","auto"].includes(i.state) && i.detail)) ?? [];
  const issueCount = uploads.length + imports.length + Number(Boolean(error || statusError));
  const uploadQueue = status?.uploads ?? [];
  const importQueue = status?.imports ?? [];
  const pending = uploadQueue.filter(u => u.state === "pending" && !u.detail).length
    + importQueue.filter(i => ["auto", "legacy", "manual"].includes(i.state) && !i.detail).length;
  const completed = uploadQueue.filter(u => u.state === "success").length
    + importQueue.filter(i => i.state === "copied").length;
  const checkStatus = statusError ? "Sync status unavailable" : !status ? "Loading sync status…" : status.checked
    ? `Last successful automatic check ${new Date(status.checked.replace(" ", "T") + "Z").toLocaleString()}`
    : "No automatic check yet";
  const [retrying, setRetrying] = useState(false);
  const [notice, setNotice] = useState("");
  const [issuesOpen, setIssuesOpen] = useState(false);
  async function retry(target: CalibreRetry) {
    setRetrying(true);
    setNotice("");
    try {
      const result = await retryCalibreIssues(target);
      setStatus(result.status);
      void refreshInbox().catch(() => {});
      setError("");
      setNotice(result.queued ? `Queued ${result.queued} for the next sync check.` : "Already up to date.");
    } catch (e) {
      setError(String(e));
    } finally {
      setRetrying(false);
    }
  }
  useEffect(()=>{
    getIntegrations().then(r=>setCalibre(r["ebook-library"])).catch(e=>setError(e.message));
    const refresh=()=>fetchCalibreStatus().then(next => { setStatus(next); setStatusError(""); }).catch(e=>setStatusError(e.message));
    void refresh();
    const timer=setInterval(refresh,5000);
    return ()=>clearInterval(timer);
  },[]);
  return <section>
    {error && !calibre && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {calibre && <IntegrationCard id="ebook-library" name="Calibre library" connection="Calibre"
      description="Import books and sync new uploads to your Calibre library."
      disabledDescription="Your books remain available in Bombadil." initialSettings={calibre}
      onSaved={async updated=>{setCalibre(updated);setStatus(await fetchCalibreStatus())}}>
      {calibre.enabled && <div className="space-y-1 border-t pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1">
            <span className="text-sm font-medium">Automatically import new books</span>
            <FeatureSwitch label="Automatically import new books" checked={status?.enabled ?? false}
              disabled={saving || !status} onChange={async enabled => {
                setSaving(true);
                try { setStatus(await monitorCalibre(enabled)); setError(""); }
                catch (e) { setError(String(e)); }
                finally { setSaving(false); }
              }} />
          </div>
          <div className="flex flex-wrap gap-2">
          <CalibreBulkImport />
          <Dialog open={issuesOpen} onOpenChange={open => { setIssuesOpen(open); setNotice(""); }}>
            <DialogTrigger asChild><Button variant="outline" className="min-h-11 px-2">
              Sync status {issueCount > 0 && <span className="text-destructive">· {issueCount} {issueCount === 1 ? "issue" : "issues"}</span>}
            </Button></DialogTrigger>
            <DialogContent className="max-h-[80dvh] overflow-y-auto">
              <DialogTitle>Calibre sync status</DialogTitle>
              <DialogDescription>Upload and import activity for this library.</DialogDescription>
              <div role="status" className="space-y-1 text-sm text-muted-foreground">
                {status?.enabled && <p>{checkStatus}</p>}
                {!status && !statusError && <p>Loading sync status…</p>}
                {status && <p>{pending} queued</p>}
              </div>
              {uploads.length + imports.length > 0 && <Button variant="outline" disabled={retrying} onClick={() => void retry({kind: "all"})}>Retry all</Button>}
              <p role="status" className="text-sm text-muted-foreground">{notice}</p>
              <ul className="divide-y text-sm [overflow-wrap:anywhere]">
                {(error || statusError) && <li role="alert" className="py-2 text-destructive">{error || statusError}</li>}
                {status && !uploadQueue.length && !importQueue.length && <li className="py-2 text-muted-foreground">No sync activity yet.</li>}
                {[
                  ...uploads.map(u => ({ u })),
                  ...imports.filter(i => i.state !== "review").map(i => ({ i })),
                  ...imports.filter(i => i.state === "review").map(i => ({ i })),
                  ...uploadQueue.filter(u => u.state === "pending" && !uploads.includes(u)).map(u => ({ u })),
                  ...importQueue.filter(i => i.state !== "copied" && !imports.includes(i)).map(i => ({ i })),
                ].map(row => {
                  if ("u" in row) {
                    const { u } = row;
                    return (<li key={u.book_id + "-" + u.fmt} className="space-y-1 py-2">
                      <strong>{u.filename}</strong>
                      <p>{u.state === "failed" ? "Upload failed" : u.detail ? "Waiting to retry" : "Upload queued"}</p>
                      {uploads.includes(u) && <Button variant="outline" size="sm" disabled={retrying} aria-label={`Retry ${u.filename}`} onClick={() => void retry({kind: "upload", book_id: u.book_id, fmt: u.fmt})}>Retry</Button>}
                      {u.detail && <p className="text-muted-foreground">{u.detail}</p>}
                      </li>);
                  }
                  const { i } = row;
                  return (<li key={i.remote_id} className="space-y-1 py-2">
                  <strong>{i.filenames || `Calibre book #${i.remote_id}`}</strong>
                  <p>{i.state === "review" ? "Match needs review" : i.state === "skipped" ? "Skipped" : i.detail ? "Import needs attention" : "Import queued"}</p>
                  {i.detail && <p className="text-muted-foreground">{i.detail}</p>}
                  {imports.includes(i) && <Button variant="outline" size="sm" disabled={retrying} aria-label={`Retry Calibre book ${i.remote_id}`} onClick={() => void retry({kind: "import", remote_id: i.remote_id})}>Retry</Button>}
                  {i.state === "review" && <>
                    <Button variant="outline" onClick={()=>getBooks({search:i.detail ?? ""}).then(r=>setMatches(r.books)).catch(e=>setError(e.message))}>Find matching books</Button>
                    <select aria-label="Link to existing book" defaultValue="" onChange={e=>linkCalibreImport(i.remote_id,Number(e.target.value)).then(setStatus).catch(e=>setError(e.message))}>
                      <option value="" disabled>Choose existing book</option>
                      {matches.filter(b=>b.title.toLowerCase()===i.detail?.toLowerCase()).map(b=><option key={b.id} value={b.id}>{b.title} · {b.author}</option>)}
                    </select>
                  </>}
                </li>);
                })}
              </ul>
              <details className="border-t pt-3 text-sm">
                <summary className="cursor-pointer font-medium">{completed} successful</summary>
                {completed > 0 ? (
                  <ul className="mt-2 divide-y text-muted-foreground [overflow-wrap:anywhere]">
                    {uploadQueue.filter(u => u.state === "success").map(u => (
                      <li key={`${u.book_id}-${u.fmt}`} className="py-2">Uploaded · {u.filename}</li>
                    ))}
                    {importQueue.filter(i => i.state === "copied").map(i => (
                      <li key={i.remote_id} className="py-2">Imported · {i.filenames || i.detail || `Calibre book #${i.remote_id}`}</li>
                    ))}
                  </ul>
                ) : <p className="mt-2 text-muted-foreground">No successful syncs yet.</p>}
              </details>
            </DialogContent>
          </Dialog>
          </div>
        </div>
      </div>}
    </IntegrationCard>}
  </section>;
}
