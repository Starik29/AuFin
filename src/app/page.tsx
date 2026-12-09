export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-3xl font-semibold">AuFin</h1>
      <p className="max-w-md text-lg text-zinc-600 dark:text-zinc-400">
        Голосовой переводчик с финского на русский.
      </p>
      <p className="text-sm text-zinc-500">Приложение в разработке.</p>
    </main>
  );
}
