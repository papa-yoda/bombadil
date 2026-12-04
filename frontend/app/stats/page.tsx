"use client";

import { useBookChanges } from "@/lib/bookChanges";
import BookCover from "@/components/BookCover";
import BookProgress from "@/components/BookProgress";
import RatingStars from "@/components/RatingStars";
import RequestError from "@/components/RequestError";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  TimeRange,
} from "@/lib/types";
import { useRequest } from "@/lib/useRequest";
import { useCallback, useId, useState, type ReactNode } from "react";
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

const COLORS = Array.from({ length: 8 }, (_, i) => `hsl(var(--chart-${i + 1}))`);
const STATUS_COLORS: Record<string, string> = {
  TBR: "hsl(var(--status-tbr))", "Up Next": "hsl(var(--status-next))",
  Reading: "hsl(var(--status-reading))", Paused: "hsl(var(--status-paused))",
  Finished: "hsl(var(--status-finished))", DNF: "hsl(var(--status-dnf))",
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
          <DialogDescription className="text-xs">{books.length} book{books.length !== 1 ? "s" : ""}</DialogDescription>
        </DialogHeader>
        <div className="overflow-y-auto divide-y divide-[hsl(var(--muted))]">
          {books.length === 0 ? (
            <p className="p-5 text-sm text-[hsl(var(--muted-foreground))] text-center">No books</p>
          ) : (
            books.map((b) => (
              <div key={b.id} className="flex items-center gap-3 px-5 py-3">
                <BookCover url={b.cover_url} calibreCoverUrl={b.calibre_cover_url} title={b.title} author={b.author} size="sm" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate font-[family-name:var(--font-serif)]">{b.title}</p>
                  {b.author && <p className="text-xs text-[hsl(var(--muted-foreground))]">{b.author}</p>}
                  {b.rating !== null && <RatingStars value={b.rating} readonly size={12} />}
                  <BookProgress book={b} />
                </div>
                {b.date_finished && (
                  <span className="text-xs text-muted-foreground flex-shrink-0">{b.date_finished}</span>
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
    <div className="rounded-lg bg-muted/65 p-4">
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-[hsl(var(--muted-foreground))] mt-0.5">{sub}</p>}
    </div>
  );
}

function StatCardSkeleton() {
  return (
    <div className="rounded-lg border bg-[hsl(var(--card))] p-4 space-y-2">
      <Skeleton className="h-3 w-full max-w-24" />
      <Skeleton className="h-8 w-full max-w-32" />
    </div>
  );
}

function StatCardsLoading({ count }: { count: number }) {
  return Array.from({ length: count }, (_, index) => <StatCardSkeleton key={index} />);
}

function RequestContent<T>({ request, message, loading, children }: {
  request: ReturnType<typeof useRequest<T>>;
  message: string;
  loading: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const { result, retry } = request;
  if (result.status === "success") return children(result.data);
  if (result.status === "error") return <RequestError message={message} onRetry={retry} />;
  return <div aria-busy="true">{loading}</div>;
}

function EmptyChart({ children }: { children: ReactNode }) {
  return <p className="py-8 text-center text-sm text-muted-foreground">{children}</p>;
}

function ChartCard({ title, children, toolbar, hint = true, featured = false }: { title: string; children: React.ReactNode; toolbar?: React.ReactNode; hint?: boolean; featured?: boolean }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={featured ? "min-w-0 rounded-xl border bg-card lg:col-span-2" : "min-w-0 border-t"}>
      <div className="p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 id={titleId} className={featured ? "font-[family-name:var(--font-serif)] text-2xl font-semibold" : "font-[family-name:var(--font-serif)] text-xl font-semibold"}>{title}</h3>
            {hint && <p className="text-xs mt-1 text-muted-foreground">Click any section to see books</p>}
          </div>
          {toolbar}
        </div>
        {children}
      </div>
    </section>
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
          aria-pressed={value === opt}
          className={`px-2 py-1.5 text-xs font-medium focus-visible:outline-offset-[-2px] sm:px-3 transition-colors min-h-[36px] ${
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

const tooltipStyles = {
  contentStyle: {
    backgroundColor: "hsl(var(--popover))",
    borderColor: "hsl(var(--border))",
    borderRadius: "var(--radius)",
    color: "hsl(var(--popover-foreground))",
  },
  itemStyle: { color: "hsl(var(--popover-foreground))" },
};

const chartColors = {
  text: "hsl(var(--muted-foreground))",
  grid: "hsl(var(--border))",
  label: "hsl(var(--muted-foreground))",
};

const RESOLUTION_LABELS: Record<Resolution, string> = { day: "Day", week: "Week", month: "Month" };
const RANGE_LABELS: Record<TimeRange, string> = {
  current_year: "This Year", previous_year: "Last Year", trailing_1y: "Trailing 1Y", all: "All Time",
};

const loadBooks = (signal: AbortSignal) => getBooks(undefined, signal);

export default function StatsPage() {
  const [revision, setRevision] = useState(0);
  const [resolution, setResolution] = useState<Resolution>("month");
  const [timeRange, setTimeRange] = useState<TimeRange>("current_year");
  const [popup, setPopup] = useState<{ title: string; books: Book[] } | null>(null);
  const loadActivity = useCallback(
    (signal: AbortSignal) => getReadingActivity(resolution, timeRange, signal),
    [resolution, timeRange],
  );
  const overview = useRequest(getStatsOverview, revision);
  const activity = useRequest(loadActivity, revision);
  const genres = useRequest(getStatsByGenre, revision);
  const pace = useRequest(getStatsReadingPace, revision);
  const ratingDistribution = useRequest(getRatingDistribution, revision);
  const bookDetails = useRequest(loadBooks, revision);
  const allBooks = bookDetails.result.status === "success" ? bookDetails.result.data.books : undefined;
  const bookCursor = allBooks ? "pointer" : undefined;

  useBookChanges(() => {
    setPopup(null);
    setRevision((current) => current + 1);
  });

  const showPopup = (title: string, books: Book[]) => setPopup({ title, books });

  const onActivityClick = (data: ReadingActivity) => {
    if (!allBooks) return;
    const period = data.period;
    let books: Book[];
    if (resolution === "month") {
      books = allBooks.filter((b) => b.status === "Finished" && b.date_finished?.startsWith(period));
    } else if (resolution === "day") {
      books = allBooks.filter((b) => b.status === "Finished" && b.date_finished === period);
    } else {
      const ids = new Set(data.book_ids);
      books = allBooks.filter((book) => ids.has(book.id));
    }
    showPopup(`Finished in ${formatPeriod(period, resolution)}`, books);
  };

  const onGenreClick = (data: StatsByGenre) => {
    if (allBooks) showPopup(`${data.genre} books`, allBooks.filter((b) => b.genres.includes(data.genre)));
  };

  const onStatusClick = (data: { name: string }) => {
    if (allBooks) showPopup(`${data.name} books`, allBooks.filter((b) => b.status === data.name));
  };

  const onRatingClick = (data: RatingDistribution) => {
    if (allBooks) showPopup(`${data.rating}★ rated books`, allBooks.filter((b) => b.rating === data.rating));
  };

  const activityData = activity.result.status === "success"
    ? activity.result.data.map((period) => ({ ...period, periodLabel: formatPeriod(period.period, resolution) }))
    : [];
  const statusData = overview.result.status === "success"
    ? Object.entries(overview.result.data.by_status).map(([name, value]) => ({ name, value }))
    : [];

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-4 py-3 md:px-6 md:py-4 border-b flex-shrink-0 bg-[hsl(var(--background))]">
        <h1 className="text-2xl font-bold font-[family-name:var(--font-serif)]">Statistics</h1>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
        <section aria-label="Overview">
          <RequestContent
            request={overview}
            message="Could not load the library overview."
            loading={<div className="grid grid-cols-2 gap-4 lg:grid-cols-4"><StatCardsLoading count={4} /></div>}
          >
            {(summary) => (
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <StatCard label="Total Books" value={summary.total} />
                <StatCard label="Books Finished" value={summary.total_finished} />
                <StatCard label="Pages Read" value={summary.total_pages.toLocaleString()} />
                <StatCard label="Avg Rating" value={summary.avg_rating ? `${summary.avg_rating} / 5` : "—"} />
              </div>
            )}
          </RequestContent>
        </section>

        <section aria-label="Reading pace">
          <RequestContent
            request={pace}
            message="Could not load reading pace."
            loading={<div className="grid gap-4 lg:grid-cols-3"><StatCardsLoading count={3} /></div>}
          >
            {(summary) => summary.avg_days_to_finish === null ? (
              <p className="text-sm text-muted-foreground">Record start and finish dates to see your reading pace.</p>
            ) : (
              <div className="grid gap-4 lg:grid-cols-3">
                <StatCard label="Avg Days to Finish" value={`${summary.avg_days_to_finish} days`} />
                <StatCard label="Fastest Read" value={summary.fastest_days ? `${summary.fastest_days} days` : "—"} sub={summary.fastest_book ?? ""} />
                <StatCard label="Longest Read" value={summary.slowest_days ? `${summary.slowest_days} days` : "—"} sub={summary.slowest_book ?? ""} />
              </div>
            )}
          </RequestContent>
        </section>

        {bookDetails.result.status === "error" && (
          <RequestError message="Could not load the books for chart details." onRetry={bookDetails.retry} />
        )}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <ChartCard
            title="Reading Activity"
            featured
            hint={Boolean(allBooks && activityData.some((period) => period.books > 0))}
            toolbar={
              <div className="flex flex-col sm:flex-row gap-1.5">
                <ToggleGroup options={["day", "week", "month"] as Resolution[]} value={resolution} onChange={setResolution} labels={RESOLUTION_LABELS} />
                <ToggleGroup options={["current_year", "previous_year", "trailing_1y", "all"] as TimeRange[]} value={timeRange} onChange={setTimeRange} labels={RANGE_LABELS} />
              </div>
            }
          >
            <RequestContent request={activity} message="Could not load reading activity." loading={<Skeleton className="h-[280px] w-full" />}>
              {() => activityData.length === 0 ? <EmptyChart>No reading activity for this period</EmptyChart> : (
                <div role="img" aria-label={`Reading activity chart showing ${activityData.length} periods of data`}>
                  <ResponsiveContainer width="100%" height={280}>
                    <ComposedChart data={activityData}>
                      <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                      <XAxis
                        dataKey="periodLabel"
                        tick={{ fontSize: 10, fill: chartColors.text }}
                        interval={resolution === "day" ? Math.max(0, Math.floor(activityData.length / 15)) : "preserveStartEnd"}
                        angle={resolution === "day" ? -45 : 0}
                        textAnchor={resolution === "day" ? "end" : "middle"}
                        height={resolution === "day" ? 50 : 30}
                      />
                      <YAxis yAxisId="left" allowDecimals={false} tick={{ fontSize: 11, fill: chartColors.text }} width={28} />
                      <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: chartColors.text }} width={40} />
                      <Tooltip {...tooltipStyles} formatter={(val, name) => [val, name === "books" ? "Books" : "Pages"]} labelFormatter={(l) => l} />
                      <Legend wrapperStyle={{ fontSize: 13 }} formatter={(v) => <span className="text-muted-foreground">{v === "books" ? "Books finished" : "Pages read"}</span>} />
                      <Bar yAxisId="left" dataKey="books" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} cursor={bookCursor}
                        onClick={allBooks ? (_, index) => onActivityClick(activityData[index]) : undefined} />
                      <Line yAxisId="right" dataKey="pages" stroke="hsl(var(--progress))" strokeWidth={2} dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </RequestContent>
          </ChartCard>

          <ChartCard title="Library by Status" hint={Boolean(allBooks && statusData.length)}>
            <RequestContent request={overview} message="Could not load library status." loading={<Skeleton className="h-60 w-full" />}>
              {() => statusData.length === 0 ? <EmptyChart>No books in your library yet</EmptyChart> : (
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
                      onClick={allBooks ? (d) => onStatusClick(d) : undefined}
                      cursor={bookCursor}
                    >
                      {statusData.map((entry, i) => (
                        <Cell key={i} fill={STATUS_COLORS[entry.name] ?? COLORS[i % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip {...tooltipStyles} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              )}
            </RequestContent>
          </ChartCard>

          <ChartCard title="Genre Distribution" hint={Boolean(allBooks && genres.result.status === "success" && genres.result.data.length)}>
            <RequestContent request={genres} message="Could not load genre distribution." loading={<Skeleton className="h-60 w-full" />}>
              {(byGenre) => byGenre.length === 0 ? <EmptyChart>No genres assigned yet</EmptyChart> : (
                <div role="img" aria-label={`Genre distribution: ${byGenre.slice(0, 5).map(g => `${g.genre} ${g.count}`).join(", ")}${byGenre.length > 5 ? " and more" : ""}`}>
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={byGenre.slice(0, 10)} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                      <XAxis type="number" tick={{ fontSize: 11, fill: chartColors.text }} />
                      <YAxis dataKey="genre" type="category" tick={{ fontSize: 11, fill: chartColors.text }} width={115} />
                      <Tooltip {...tooltipStyles} />
                      <Bar dataKey="count" radius={[0, 4, 4, 0]} cursor={bookCursor}
                        onClick={allBooks ? (_, index) => onGenreClick(byGenre[index]) : undefined}>
                        {byGenre.slice(0, 10).map((_, i) => (
                          <Cell key={i} fill={COLORS[i % COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </RequestContent>
          </ChartCard>

          <ChartCard
            title="Rating Distribution"
            hint={Boolean(allBooks && ratingDistribution.result.status === "success" && ratingDistribution.result.data.some((rating) => rating.count > 0))}
          >
            <RequestContent request={ratingDistribution} message="Could not load rating distribution." loading={<Skeleton className="h-[200px] w-full" />}>
              {(ratings) => !ratings.some((rating) => rating.count > 0) ? <EmptyChart>No books rated yet</EmptyChart> : (
                <div role="img" aria-label={`Rating distribution: ${ratings.filter(r => r.count > 0).map(r => `${r.rating} stars: ${r.count}`).join(", ")}`}>
                  <ResponsiveContainer width="100%" height={200}>
                    <BarChart data={ratings.map((r) => ({ ...r, label: "★".repeat(r.rating) }))}>
                      <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                      <XAxis dataKey="label" tick={{ fontSize: 14, fill: chartColors.text }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: chartColors.text }} />
                      <Tooltip {...tooltipStyles} formatter={(v) => [v, "Books"]} />
                      <Bar dataKey="count" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} cursor={bookCursor}
                        onClick={allBooks ? (_, index) => onRatingClick(ratings[index]) : undefined} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </RequestContent>
          </ChartCard>
        </div>
      </div>

      {popup && <BooksPopup title={popup.title} books={popup.books} onClose={() => setPopup(null)} />}
    </div>
  );
}
