export default function Loading() {
  return (
    <div className="flex flex-col" aria-busy="true" aria-label="加载中">
      <div className="min-h-16 border-b bg-card" />
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 px-8 pt-7">
        <div className="h-8 w-48 animate-pulse rounded-md bg-hairline" />
        <div className="h-64 animate-pulse rounded-xl bg-card" />
      </div>
    </div>
  );
}
