export default function Loading() {
  return (
    <div className="space-y-6 py-4" aria-busy="true" aria-label="Loading market data">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <div className="h-3 w-36 animate-pulse rounded bg-surface" />
          <div className="h-8 w-64 animate-pulse rounded bg-surface" />
        </div>
        <div className="h-9 w-36 animate-pulse rounded-lg bg-surface" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card h-56 animate-pulse p-5 lg:col-span-2" />
        <div className="card h-56 animate-pulse p-5" />
      </div>
      <div className="card h-72 animate-pulse p-5" />
    </div>
  );
}
