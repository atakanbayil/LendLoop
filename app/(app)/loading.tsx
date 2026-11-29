export default function AppLoading() {
  return (
    <div className="grid gap-4" aria-busy="true">
      <p className="sr-only">Loading…</p>
      <div className="h-8 w-40 animate-pulse rounded-md bg-stone-200" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((item) => (
          <div key={item} className="h-36 animate-pulse rounded-xl bg-stone-200" />
        ))}
      </div>
    </div>
  );
}
