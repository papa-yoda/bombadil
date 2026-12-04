"use client";
import { useEffect, useState } from "react";
import { importCalibre, searchCalibreBooks } from "@/lib/api";
import { Button } from "@/components/ui/button";

export default function CalibrePicker() {
  const [query,setQuery] = useState("");
  const [books,setBooks] = useState<Awaited<ReturnType<typeof searchCalibreBooks>>>([]);
  const [ids,setIds] = useState<number[]>([]);
  const [message,setMessage] = useState("");
  useEffect(() => {
    let active = true;
    searchCalibreBooks(query).then(rows => {if(active) setBooks(rows)}).catch(e => {if(active) setMessage(e.message)});
    return () => {active=false};
  }, [query]);
  async function enqueue(selection: number[]) {
    try {await importCalibre(selection); setMessage("Queued. View progress in Settings under Sync status.")}
    catch(e) {setMessage(String(e))}
  }
  return <section className="space-y-2">
    <input aria-label="Search Calibre by title or author" placeholder="Search by title or author" value={query} onChange={e=>setQuery(e.target.value)} />
    <div className="max-h-52 overflow-auto">{books.map(b=><label className="block" key={b.id}><input type="checkbox" checked={ids.includes(b.id)} onChange={e=>setIds(e.target.checked?[...ids,b.id]:ids.filter(i=>i!==b.id))}/> {b.title} · {b.author}</label>)}</div>
    <Button disabled={!ids.length} onClick={()=>void enqueue(ids)}>Import selected</Button>
    <p role="status">{message}</p>
  </section>;
}
