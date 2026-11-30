"use client";

import { useBookChanges } from "@/lib/bookChanges";
import BookCover from "@/components/BookCover";
import RatingStars from "@/components/RatingStars";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getBooks,
  getReadingActivity,
  getRatingDistribution,
  getStatsByGenre,
  getStatsOverview,
  getStatsReadingPace,
} from "@/lib/api";
import {
  Book,
  RatingDistribution,
  ReadingActivity,
  Resolution,
  StatsByGenre,
  StatsOverview,
  StatsReadingPace,
  TimeRange,
} from "@/lib/types";
import { useTheme } from "@/lib/useTheme";
import { useCallback, useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#ec4899", "#84cc16"];
const STATUS_COLORS: Record<string, string> = {
  TBR: "#94a3b8", "Up Next": "#3b82f6", Reading: "#f59e0b", Paused: "#8b5cf6", Finished: "#10b981", DNF: "#ef4444",
};

function formatPeriod(period: string, resolution: Resolution) {
  if (resolution === "day") {
    const d = new Date(period + "T00:00:00");
    return d.toLocaleString("default", { month: "short", day: "numeric" });
  }
  if (resolution === "week") {
    // Format: "2026-W12" → "W12 '26"
    const parts = period.split("-W");
    if (parts.length === 2) return `W${parts[1]} '${parts[0].slice(2)}`;
    return period;
  }
  // month: "2026-03" → "Mar '26"
  const [y, mo] = period.split("-");
  return new Date(+y, +mo - 1, 1).toLocaleString("default", { month: "short", year: "2-digit" });
}

function BooksPopup({ title, books, onClose }: { title: string; books: Book[]; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg max-h-[80vh] flex flex-col overflow-hidden p-0 gap-0">
        <DialogHeader className="px-5 py-4 border-b flex-shrink-0">
          <DialogTitle>{title}</DialogTitle>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">{books.length} book{books.length !== 1 ? "s" : ""}</p>
        </DialogHeader>
        <div className="overflow-y-auto divide-y divide-[hsl(var(--muted))]">
          {books.length === 0 ? (
            <p className="p-5 text-sm text-[hsl(var(--muted-foreground))] text-center">No books</p>
          ) : (
            books.map((b) => (
              <div key={b.id} className="flex items-center gap-3 px-5 py-3">
                <BookCover url={b.cover_url} calibreCoverUrl={b.calibre_cover_url} title={b.title} size="sm" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate font-[family-name:var(--font-serif)]">{b.title}</p>
                  {b.author && <p className="text-xs text-[hsl(var(--muted-foreground))]">{b.author}</p>}
                  {b.rating !== null && <RatingStars value={b.rating} readonly size={12} />}
                </div>
                {b.date_finished && (
                  <span className="text-xs text-[hsl(var(--muted-foreground))]/60 flex-shrink-0">{b.date_finished}</span>
                )}
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-lg border bg-[hsl(var(--card))] text-[hsl(var(--card-foreground))] p-4">
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{label}</p>
      <p className="text-2xl font-bold mt-1">{value}</p>
      {sub && <p className="text-xs text-[hsl(var(--muted-foreground))] mt-0.5">{sub}</p>}
    </div>
  );
}

function StatCardSkeleton() {
  return (
    <div className="rounded-lg border bg-[hsl(var(--card))] p-4 space-y-2">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-8 w-32" />
    </div>
  );
}

function ChartCard({ title, children, toolbar, hint = true }: { title: string; children: React.ReactNode; toolbar?: React.ReactNode; hint?: boolean }) {
  return (
    <div className="rounded-lg border bg-[hsl(var(--card))] text-[hsl(var(--card-foreground))]">
      <div className="p-5">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div>
            <h3 className="font-semibold text-sm">{title}</h3>
            {hint && <p className="text-xs text-[hsl(var(--muted-foreground))]/60 -mt-1">Click any section to see books</p>}
          </div>
          {toolbar}
        </div>
        {children}
      </div>
    </div>
  );
}

function ToggleGroup<T extends string>({ options, value, onChange, labels }: {
  options: T[];
  value: T;
  onChange: (v: T) => void;
  labels: Record<T, string>;
}) {
  return (
    <div className="flex rounded-md border overflow-hidden">
      {options.map((opt) => (
        <button
          key={opt}
          className={`px-3 py-1.5 text-xs font-medium transition-colors min-h-[36px] ${
            value === opt
              ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
              : "hover:bg-[hsl(var(--muted))]"
          }`}
          onClick={() => onChange(opt)}
        >
          {labels[opt]}
        </button>
      ))}
    </div>
  );
}

const CHART_THEME = {
  light: { text: "#374151", grid: "#e2e8f0", label: "#374151" },
  dark: { text: "#a1a1aa", grid: "#27272a", label: "#d4d4d8" },
};

const RESOLUTION_LABELS: Record<Resolution, string> = { day: "Day", week: "Week", month: "Month" };
const RANGE_LABELS: Record<TimeRange, string> = {
  current_year: "This Year", previous_year: "Last Year", trailing_1y: "Trailing 1Y", all: "All Time",
};

export default function StatsPage() {
  const { theme } = useTheme();
  const chartColors = CHART_THEME[theme];
  const [overview, setOverview] = useState<StatsOverview | null>(null);
  const [activity, setActivity] = useState<ReadingActivity[]>([]);
  const [resolution, setResolution] = useState<Resolution>("month");
  const [timeRange, setTimeRange] = useState<TimeRange>("current_year");
  const [byGenre, setByGenre] = useState<StatsByGenre[]>([]);
  const [pace, setPace] = useState<StatsReadingPace | null>(null);
  const [ratings, setRatings] = useState<RatingDistribution[]>([]);
  const [allBooks, setAllBooks] = useState<Book[]>([]);
  const [popup, setPopup] = useState<{ title: string; books: Book[] } | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshSummary = useCallback(() => Promise.all([
    getStatsOverview(), getStatsByGenre(), getStatsReadingPace(), getRatingDistribution(), getBooks(),
  ]).then(([overview, genres, pace, ratings, books]) => {
    setOverview(overview);
    setByGenre(genres);
    setPace(pace);
    setRatings(ratings);
    setAllBooks(books.books);
  }), []);

  useEffect(() => {
    Promise.all([refreshSummary(), getReadingActivity("month", "current_year").then(setActivity)])
      .then(() => setLoading(false))
      .catch(console.error);
  }, [refreshSummary]);

  const fetchActivity = useCallback((res: Resolution, rng: TimeRange) => {
    getReadingActivity(res, rng).then(setActivity).catch(console.error);
  }, []);

  useBookChanges(() => {
    void refreshSummary().catch(console.error);
    fetchActivity(resolution, timeRange);
  });

  const onResolutionChange = (r: Resolution) => {
    setResolution(r);
    fetchActivity(r, timeRange);
  };

  const onRangeChange = (r: TimeRange) => {
    setTimeRange(r);
    fetchActivity(resolution, r);
  };

  const showPopup = (title: string, books: Book[]) => setPopup({ title, books });

  const onActivityClick = (data: ReadingActivity) => {
    const period = data.period;
    let books: Book[];
    if (resolution === "month") {
      books = allBooks.filter((b) => b.status === "Finished" && b.date_finished?.startsWith(period));
    } else if (resolution === "day") {
      books = allBooks.filter((b) => b.status === "Finished" && b.date_finished === period);
    } else {
      // week - show all finished books (no easy filter)
      books = allBooks.filter((b) => b.status === "Finished");
    }
    showPopup(`Finished in ${formatPeriod(period, resolution)}`, books);
  };

  const onGenreClick = (data: StatsByGenre) => {
    showPopup(`${data.genre} books`, allBooks.filter((b) => b.genres.includes(data.genre)));
  };

  const onStatusClick = (data: { name: string }) => {
    showPopup(`${data.name} books`, allBooks.filter((b) => b.status === data.name));
  };

  const onRatingClick = (data: RatingDistribution) => {
    showPopup(`${data.rating}★ rated books`, allBooks.filter((b) => b.rating === data.rating));
  };

  const activityData = activity.map((a) => ({ ...a, periodLabel: formatPeriod(a.period, resolution) }));
  const statusData = overview ? Object.entries(overview.by_status).map(([k, v]) => ({ name: k, value: v })) : [];

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-4 py-3 md:px-6 md:py-4 border-b flex-shrink-0 bg-[hsl(var(--background))]">
        <h1 className="text-2xl font-bold font-[family-name:var(--font-serif)]">Statistics</h1>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
        {/* Overview */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {loading ? (
            Array.from({ length: 4 }).map((_, i) => <StatCardSkeleton key={i} />)
          ) : overview ? (
            <>
              <StatCard label="Total Books" value={overview.total} />
              <StatCard label="Books Finished" value={overview.total_finished} />
              <StatCard label="Pages Read" value={overview.total_pages.toLocaleString()} />
              <StatCard label="Avg Rating" value={overview.avg_rating ? `${overview.avg_rating} / 5` : "—"} />
            </>
          ) : null}
        </div>

        {/* Pace */}
        {!loading && pace?.avg_days_to_finish !== null && pace && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <StatCard label="Avg Days to Finish" value={`${pace.avg_days_to_finish} days`} />
            <StatCard label="Fastest Read" value={pace.fastest_days ? `${pace.fastest_days} days` : "—"} sub={pace.fastest_book ?? ""} />
            <StatCard label="Longest Read" value={pace.slowest_days ? `${pace.slowest_days} days` : "—"} sub={pace.slowest_book ?? ""} />
          </div>
        )}

        {!loading && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ChartCard
              title="Reading Activity"
              toolbar={
                <div className="flex flex-col sm:flex-row gap-1.5">
                  <ToggleGroup options={["day", "week", "month"] as Resolution[]} value={resolution} onChange={onResolutionChange} labels={RESOLUTION_LABELS} />
                  <ToggleGroup options={["current_year", "previous_year", "trailing_1y", "all"] as TimeRange[]} value={timeRange} onChange={onRangeChange} labels={RANGE_LABELS} />
                </div>
              }
            >
              {activityData.length > 0 ? (
                <div role="img" aria-label={`Reading activity chart showing ${activityData.length} periods of data`}>
                <ResponsiveContainer width="100%" height={240}>
                  <ComposedChart data={activityData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                    <XAxis
                      dataKey="periodLabel"
                      tick={{ fontSize: 10, fill: chartColors.text }}
                      interval={resolution === "day" ? Math.max(0, Math.floor(activityData.length / 15)) : 0}
                      angle={resolution === "day" ? -45 : 0}
                      textAnchor={resolution === "day" ? "end" : "middle"}
                      height={resolution === "day" ? 50 : 30}
                    />
                    <YAxis yAxisId="left" allowDecimals={false} tick={{ fontSize: 11, fill: chartColors.text }} width={28} />
                    <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: chartColors.text }} width={40} />
                    <Tooltip formatter={(val, name) => [val, name === "books" ? "Books" : "Pages"]} labelFormatter={(l) => l} />
                    <Legend formatter={(v) => v === "books" ? "Books finished" : "Pages read"} />
                    <Bar yAxisId="left" dataKey="books" fill="#3b82f6" radius={[4, 4, 0, 0]} cursor="pointer"
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      onClick={(d: any) => onActivityClick(d)} />
                    <Line yAxisId="right" dataKey="pages" stroke="#10b981" strokeWidth={2} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-sm text-[hsl(var(--muted-foreground))] text-center py-8">No reading activity for this period</p>
              )}
            </ChartCard>

            <ChartCard title="Library by Status">
              <div role="img" aria-label={`Library status distribution: ${statusData.map(s => `${s.name} ${s.value}`).join(", ")}`}>
              <ResponsiveContainer width="100%" height={240}>
                <PieChart>
                  <Pie
                    data={statusData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={90}
                    label={({ name, value, x, y, textAnchor, dominantBaseline }) => (
                      <text x={x} y={y} textAnchor={textAnchor} dominantBaseline={dominantBaseline} fontSize={11} fill={chartColors.label}>{`${name}: ${value}`}</text>
                    )}
                    labelLine={false}
                    onClick={(d) => onStatusClick(d)}
                    cursor="pointer"
                  >
                    {statusData.map((entry, i) => (
                      <Cell key={i} fill={STATUS_COLORS[entry.name] ?? COLORS[i % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
              </div>
            </ChartCard>

            {byGenre.length > 0 && (
              <ChartCard title="Genre Distribution">
                <div role="img" aria-label={`Genre distribution: ${byGenre.slice(0, 5).map(g => `${g.genre} ${g.count}`).join(", ")}${byGenre.length > 5 ? " and more" : ""}`}>
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={byGenre.slice(0, 10)} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                    <XAxis type="number" tick={{ fontSize: 11, fill: chartColors.text }} />
                    <YAxis dataKey="genre" type="category" tick={{ fontSize: 11, fill: chartColors.text }} width={115} />
                    <Tooltip />
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    <Bar dataKey="count" radius={[0, 4, 4, 0]} cursor="pointer" onClick={(d: any) => onGenreClick(d)}>
                      {byGenre.slice(0, 10).map((_, i) => (
                        <Cell key={i} fill={COLORS[i % COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
                </div>
              </ChartCard>
            )}

            {ratings.some((r) => r.count > 0) && (
              <ChartCard title="Rating Distribution">
                <div role="img" aria-label={`Rating distribution: ${ratings.filter(r => r.count > 0).map(r => `${r.rating} stars: ${r.count}`).join(", ")}`}>
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={ratings.map((r) => ({ ...r, label: "★".repeat(r.rating) }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                    <XAxis dataKey="label" tick={{ fontSize: 14, fill: chartColors.text }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: chartColors.text }} />
                    <Tooltip formatter={(v) => [v, "Books"]} />
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    <Bar dataKey="count" fill="#f59e0b" radius={[4, 4, 0, 0]} cursor="pointer" onClick={(d: any) => onRatingClick(d)} />
                  </BarChart>
                </ResponsiveContainer>
                </div>
              </ChartCard>
            )}
          </div>
        )}
      </div>

      {popup && <BooksPopup title={popup.title} books={popup.books} onClose={() => setPopup(null)} />}
    </div>
  );
}
