import Link from "next/link";
import { BasketballLogo } from "@/components/BasketballLogo";
import { PlayerMarketExplorer } from "@/components/PlayerMarketExplorer";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return (
    <main className="min-h-screen bg-[#07090B]">
      <header className="border-b border-white/10 bg-[#0B0D0F]">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-7 lg:px-10">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2.5 text-white"
            aria-label="Odd Fácil NBA - início"
          >
            <BasketballLogo />
            <span className="text-lg font-extrabold tracking-tight sm:text-xl">
              Odd Fácil
            </span>
            <span className="hidden border-l border-white/15 pl-3 text-sm font-bold uppercase tracking-[0.16em] text-[#00519F] sm:inline">
              NBA
            </span>
          </Link>
          <Link href="/bilhetes" className="rounded-lg border border-white/15 px-3 py-2 text-sm font-semibold text-white hover:border-emerald-400 hover:text-emerald-300">Meus bilhetes</Link>
        </div>
      </header>
      <PlayerMarketExplorer />
    </main>
  );
}
