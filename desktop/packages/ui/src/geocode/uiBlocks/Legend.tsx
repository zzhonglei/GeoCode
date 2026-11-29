/** Above a figure of several series: each one's colour, as a square for bars and a short line for lines. */
export function Legend({ names, color, lines = false }: { names: string[]; color: (index: number) => string; lines?: boolean }) {
  return (
    <div className="mb-1 flex flex-wrap gap-x-4 gap-y-1 typography-meta">
      {names.map((name, index) => (
        <span key={index} className="inline-flex items-center gap-1.5">
          <span className={lines ? 'h-0.5 w-4 rounded-full' : 'size-3 rounded-[0.125rem]'} style={{ background: color(index) }} />
          {name}
        </span>
      ))}
    </div>
  );
}
