"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BarChart3,
  Check,
  CircleAlert,
  Clock3,
  LoaderCircle,
  Plus,
  Pencil,
  RefreshCw,
  Search,
  TicketCheck,
  Trash2,
  Trophy,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { TeamLogo } from "@/components/TeamLogo";
import type { PlayerPropMarket } from "@/lib/analysis/player-props";
import type { Game } from "@/types";

type RosterPlayer = { playerId: string; player: string; team: string; minutes: number };
type SeasonBaseResponse = { players?: RosterPlayer[]; error?: string };
type GamesResponse = { games?: Game[]; message?: string; error?: string };
type TicketRefreshResponse = {
  success?: boolean;
  games?: number;
  personalTicketLegsGraded?: number;
  personalTicketLegsVoided?: number;
  error?: string;
  message?: string;
};

type DraftLeg = {
  event_id: string;
  commence_time: string;
  player_name: string;
  player_team: string;
  opponent_team: string;
  market: PlayerPropMarket;
  line: number;
  selection: "Over" | "Under";
  decimal_odds?: number;
};

type SavedLeg = Omit<DraftLeg, "commence_time" | "player_team" | "opponent_team"> & {
  id: string;
  ticket_id: string;
  position: number;
  commence_time: string | null;
  player_team: string | null;
  opponent_team: string | null;
  american_odds: number | null;
  result: "won" | "lost" | "push" | "void" | "pending" | null;
  actual_value: string | null;
  graded_at: string | null;
};

type GameOption = Game & { historical?: boolean };
type RecentGame = { id: string; date: string; time: string; team: string; opponent: string;
  roster: { player: string; team: string }[] };
type PlayerCategory = "favorite" | "attention" | "stop";

type SavedTicket = {
  id: string;
  label: string;
  bookmaker: string;
  stake_amount: string;
  combined_decimal_odds: string | null;
  potential_return: string | null;
  actual_return: string | null;
  calculated_return: number | null;
  created_at: string;
  outcome: "won" | "lost" | "push" | "void" | "pending";
  legs: SavedLeg[];
};

const MARKETS: { id: PlayerPropMarket; label: string }[] = [
  { id: "player_points", label: "Pontos" },
  { id: "player_rebounds", label: "Rebotes" },
  { id: "player_assists", label: "Assistências" },
  { id: "player_threes", label: "Cestas de 3" },
  { id: "player_rebounds_assists", label: "Rebotes + assistências" },
  { id: "player_points_rebounds_assists", label: "Pontos + rebotes + assistências" },
];

const marketName = (market: string) => MARKETS.find(item => item.id === market)?.label || market.replaceAll("_", " ");
const normalize = (value: string | null | undefined) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const money = (value: number | string | null | undefined) => Number.isFinite(Number(value))
  ? Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
  : "—";
const odds = (value: number | string | null | undefined) => Number.isFinite(Number(value)) && Number(value) > 1
  ? Number(value).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : "—";
const americanToDecimal = (value: number | null) => value === null
  ? undefined
  : value > 0 ? 1 + value / 100 : 1 + 100 / -value;
const dateTime = (value: string) => new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
}).format(new Date(value));

function ticketStatus(outcome: SavedTicket["outcome"]) {
  const status = {
    won: { label: "Bilhete acertou", className: "bg-emerald-300/10 text-emerald-300", icon: Check },
    lost: { label: "Bilhete errou", className: "bg-rose-300/10 text-rose-300", icon: CircleAlert },
    push: { label: "Reembolsado", className: "bg-sky-300/10 text-sky-200", icon: TicketCheck },
    void: { label: "Anulado", className: "bg-white/10 text-white/60", icon: CircleAlert },
    pending: { label: "Aguardando jogos", className: "bg-amber-300/10 text-amber-200", icon: Clock3 },
  }[outcome];
  return status;
}

function playerCategoryView(category: PlayerCategory) {
  return {
    favorite: { label: "Favorito", className: "border-emerald-300/20 bg-emerald-300/10 text-emerald-200", barClass: "bg-emerald-300" },
    attention: { label: "Atenção", className: "border-amber-300/20 bg-amber-300/10 text-amber-100", barClass: "bg-amber-300" },
    stop: { label: "Pare", className: "border-rose-300/20 bg-rose-300/10 text-rose-200", barClass: "bg-rose-300" },
  }[category];
}

function legStatus(result: SavedLeg["result"]) {
  if (result === "won") return { label: "Acertou", className: "text-emerald-300" };
  if (result === "lost") return { label: "Errou", className: "text-rose-300" };
  if (result === "push") return { label: "Push", className: "text-sky-200" };
  if (result === "void") return { label: "Anulada", className: "text-white/55" };
  return { label: "Pendente", className: "text-amber-200" };
}

function advantage(leg: SavedLeg) {
  if (leg.actual_value === null) return null;
  const difference = Number(leg.actual_value) - Number(leg.line);
  return leg.selection === "Under" ? -difference : difference;
}

function rankedLegs(legs: SavedLeg[]) {
  const finished = legs
    .filter(leg => leg.actual_value !== null && leg.result !== null && leg.result !== "pending")
    .map(leg => ({ leg, score: (advantage(leg) ?? 0) / Math.max(Math.abs(Number(leg.line)), 1) }))
    .sort((a, b) => b.score - a.score);
  return { best: finished[0]?.leg || null, worst: finished.at(-1)?.leg || null };
}

function LegResult({ leg }: { leg: SavedLeg }) {
  const status = legStatus(leg.result);
  const playerTeam = leg.player_team || "Time não informado";
  const opponentTeam = leg.opponent_team || "Adversário não informado";
  const actual = leg.actual_value === null ? null : Number(leg.actual_value);
  const line = Number(leg.line);
  const difference = actual === null ? null : advantage(leg)!;
  const outcomeText = leg.result === "void"
    ? `Sem participação · linha ${line}`
    : actual === null
      ? "Resultado ainda não importado"
      : `${actual} realizado · linha ${line} · ${difference! >= 0 ? "+" : ""}${difference!.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} em relação à linha`;

  return (
    <div className="flex min-w-0 items-center gap-3 py-3">
      <PlayerAvatar name={leg.player_name} size="md" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="truncate text-sm font-bold text-white">{leg.player_name}</span>
          <span className="inline-flex items-center gap-1 text-[11px] text-white/50">
            <TeamLogo team={playerTeam} size="xs" />{playerTeam}
          </span>
        </div>
        <p className="mt-0.5 truncate text-xs text-white/65">
          {marketName(leg.market)} · {leg.selection === "Over" ? "Mais de" : "Menos de"} {line}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] text-white/40">
          <span>{playerTeam} × {opponentTeam}</span>
          {leg.commence_time && <><span>·</span><span>{dateTime(leg.commence_time)}</span></>}
        </p>
        <p className={`mt-1 text-[11px] ${actual === null ? "text-white/40" : "text-white/60"}`}>{outcomeText}</p>
      </div>
      <div className="shrink-0 text-right">
        <span className={`text-xs font-bold ${status.className}`}>{status.label}</span>
        {leg.american_odds !== null && <p className="mt-1 text-[10px] text-white/40">{leg.american_odds > 0 ? `+${leg.american_odds}` : leg.american_odds}</p>}
      </div>
    </div>
  );
}

function Highlight({ title, leg, direction }: { title: string; leg: SavedLeg; direction: "best" | "worst" }) {
  const value = Number(leg.actual_value);
  const line = Number(leg.line);
  const delta = advantage(leg) ?? 0;
  const Icon = direction === "best" ? TrendingUp : TrendingDown;
  return (
    <div className="flex min-w-0 items-center gap-3 py-3">
      <PlayerAvatar name={leg.player_name} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-white/40">{title}</p>
        <p className="truncate text-sm font-bold text-white">{leg.player_name}</p>
        <p className="truncate text-xs text-white/50">{marketName(leg.market)} · {leg.player_team || "Time não informado"}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className={`inline-flex items-center gap-1 text-sm font-extrabold tabular-nums ${direction === "best" ? "text-emerald-300" : "text-rose-300"}`}>
          <Icon size={14} /> {value} / {line}
        </p>
        <p className="text-[10px] text-white/40">{delta >= 0 ? "+" : ""}{delta.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} relativo à linha</p>
      </div>
    </div>
  );
}

function TicketOutcomeChart({ counts }: { counts: { won: number; lost: number; pending: number; returned: number } }) {
  const segments = [
    { key: "won", label: "Acertou", value: counts.won, color: "#34d399" },
    { key: "lost", label: "Errou", value: counts.lost, color: "#fb7185" },
    { key: "pending", label: "Pendente", value: counts.pending, color: "#fbbf24" },
    { key: "returned", label: "Push / anulados", value: counts.returned, color: "#60a5fa" },
  ];
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const circumference = 2 * Math.PI * 38;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:justify-center sm:gap-8">
      <svg viewBox="0 0 120 120" role="img" aria-label={`Resultados de ${total} bilhetes`} className="h-36 w-36 shrink-0">
        <circle cx="60" cy="60" r="38" fill="none" stroke="#252B2F" strokeWidth="12" />
        {segments.map(segment => {
          const length = total ? segment.value / total * circumference : 0;
          const currentOffset = offset;
          offset += length;
          return length ? (
            <circle key={segment.key} cx="60" cy="60" r="38" fill="none" stroke={segment.color}
              strokeWidth="12" strokeDasharray={`${length} ${circumference - length}`}
              strokeDashoffset={-currentOffset} transform="rotate(-90 60 60)" />
          ) : null;
        })}
        <text x="60" y="57" textAnchor="middle" fill="#fff" fontSize="23" fontWeight="700">{total}</text>
        <text x="60" y="74" textAnchor="middle" fill="#9ca3af" fontSize="9">bilhetes</text>
      </svg>
      <div className="grid w-full grid-cols-2 gap-x-5 gap-y-3 sm:max-w-[250px] sm:grid-cols-1">
        {segments.map(segment => (
          <div key={segment.key} className="flex items-center justify-between gap-3 text-xs">
            <span className="inline-flex items-center gap-2 text-white/55">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: segment.color }} />
              {segment.label}
            </span>
            <span className="font-bold tabular-nums text-white">{segment.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

type TicketNetPoint = { id: string; label: string; date: string; net: number };

function TicketNetChart({ items }: { items: TicketNetPoint[] }) {
  if (!items.length) {
    return (
      <div className="flex min-h-40 flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-[#0D1012] px-5 text-center">
        <BarChart3 size={24} className="text-white/25" />
        <p className="mt-2 text-sm font-semibold text-white/60">Ainda sem resultados financeiros</p>
        <p className="mt-1 text-xs text-white/35">O gráfico aparece depois da apuração dos primeiros bilhetes.</p>
      </div>
    );
  }

  const minimum = Math.min(0, ...items.map(item => item.net));
  const maximum = Math.max(0, ...items.map(item => item.net));
  const range = maximum - minimum || 1;
  const width = 720;
  const plotTop = 12;
  const plotHeight = 118;
  const zeroY = plotTop + maximum / range * plotHeight;
  const slotWidth = (width - 48) / items.length;
  const barWidth = Math.min(48, slotWidth * 0.56);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between text-[10px] text-white/35">
        <span>Lucro</span><span>Últimos {items.length} bilhetes apurados</span><span>Prejuízo</span>
      </div>
      <svg viewBox={`0 0 ${width} 168`} role="img" aria-label="Lucro ou prejuízo líquido por bilhete" className="h-44 w-full overflow-visible">
        <line x1="12" x2={width - 12} y1={zeroY} y2={zeroY} stroke="#475057" strokeDasharray="4 4" />
        {items.map((item, index) => {
          const valueY = plotTop + (maximum - item.net) / range * plotHeight;
          const y = Math.min(zeroY, valueY);
          const height = Math.max(Math.abs(zeroY - valueY), 2);
          const x = 24 + index * slotWidth + (slotWidth - barWidth) / 2;
          return (
            <g key={item.id}>
              <title>{item.label} · {money(item.net)} líquido</title>
              <rect x={x} y={y} width={barWidth} height={height} rx="5" fill={item.net > 0 ? "#34d399" : item.net < 0 ? "#fb7185" : "#64748b"} opacity="0.88" />
              <text x={x + barWidth / 2} y="153" textAnchor="middle" fill="#9ca3af" fontSize="10">{item.date}</text>
            </g>
          );
        })}
      </svg>
      <p className="mt-1 text-[10px] text-white/35">Cada barra representa retorno calculado menos valor apostado.</p>
      <div className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 border-t border-white/8 pt-3 sm:grid-cols-2">
        {items.map(item => (
          <div key={item.id} title={item.label} className="flex min-w-0 items-center justify-between gap-3 text-[10px]">
            <span className="truncate text-white/45">{item.date} · {item.label}</span>
            <strong className={`shrink-0 font-mono tabular-nums ${item.net > 0 ? "text-emerald-300" : item.net < 0 ? "text-rose-300" : "text-white/65"}`}>
              {money(item.net)}
            </strong>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function BilhetesPage() {
  const [tickets, setTickets] = useState<SavedTicket[]>([]);
  const [games, setGames] = useState<GameOption[]>([]);
  const [recentGames, setRecentGames] = useState<RecentGame[]>([]);
  const [dates, setDates] = useState<string[]>([]);
  const [ticketDate, setTicketDate] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const pastGames: GameOption[] = recentGames.filter(game => game.date === ticketDate).map(game => ({
    id: game.id, league: "NBA", status: "finished", historical: true, markets: [],
    updated_at: game.time, commence_time: game.time,
    home_team: { id: game.team, name: game.team, league: "NBA", abbreviation: "" },
    away_team: { id: game.opponent, name: game.opponent, league: "NBA", abbreviation: "" },
  }));
  const gameOptions = ticketDate ? pastGames : games;
  const [players, setPlayers] = useState<RosterPlayer[]>([]);
  const [loading, setLoading] = useState(true);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshingResults, setRefreshingResults] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editingTicketId, setEditingTicketId] = useState<string | null>(null);
  const [editingDraftIndex, setEditingDraftIndex] = useState<number | null>(null);
  const [playerFilter, setPlayerFilter] = useState<PlayerCategory>("favorite");
  const [analyticsTab, setAnalyticsTab] = useState<"tickets" | "players">("tickets");
  const [selectedPlayerKey, setSelectedPlayerKey] = useState<string | null>(null);
  const playerDialogRef = useRef<HTMLDialogElement>(null);

  const [label, setLabel] = useState("");
  const [bookmaker, setBookmaker] = useState("");
  const [stake, setStake] = useState("");
  const [combinedOdds, setCombinedOdds] = useState("");
  const [potentialReturn, setPotentialReturn] = useState("");
  const [gameId, setGameId] = useState("");
  const [teamSide, setTeamSide] = useState<"home" | "away">("home");
  const [playerName, setPlayerName] = useState("");
  const [market, setMarket] = useState<PlayerPropMarket>("player_points");
  const [selection, setSelection] = useState<"Over" | "Under">("Over");
  const [line, setLine] = useState("");
  const [legOdds, setLegOdds] = useState("");
  const [draft, setDraft] = useState<DraftLeg[]>([]);

  async function loadTickets() {
    const response = await fetch("/api/bilhetes", { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Não consegui carregar seus bilhetes.");
    setTickets(body.tickets || []);
    setDates(body.dates);
    setRecentGames(body.recentGames);
  }

  async function refreshTicketResults() {
    setRefreshingResults(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/bilhetes/atualizar", { method: "POST", cache: "no-store" });
      const body = await response.json() as TicketRefreshResponse;
      if (!response.ok || !body.success) throw new Error(body.error || "Não consegui atualizar os resultados.");

      await loadTickets();
      const updated = (body.personalTicketLegsGraded || 0) + (body.personalTicketLegsVoided || 0);
      setMessage(updated
        ? `Atualização concluída: ${updated} seleções dos seus bilhetes foram apuradas em ${body.games || 0} jogos.`
        : `Dados conferidos em ${body.games || 0} jogos. Nenhuma seleção nova dos seus bilhetes foi apurada.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao atualizar os resultados.");
    } finally {
      setRefreshingResults(false);
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setOptionsLoading(true);
    Promise.allSettled([
      fetch("/api/bilhetes", { cache: "no-store" }).then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Não consegui carregar seus bilhetes.");
        if (active) {
          setDates(body.dates);
          setRecentGames(body.recentGames);
        }
        return body.tickets as SavedTicket[];
      }),
      fetch("/api/games", { cache: "no-store" }).then(async response => {
        const body = await response.json() as GamesResponse;
        if (!response.ok) throw new Error(body.error || "Não consegui carregar a agenda.");
        return body.games || [];
      }),
      fetch("/api/analysis/nba/season-base", { cache: "no-store" }).then(async response => {
        const body = await response.json() as SeasonBaseResponse;
        if (!response.ok) throw new Error(body.error || "Não consegui carregar os jogadores.");
        return body.players || [];
      }),
    ]).then(([ticketResult, gamesResult, playersResult]) => {
      if (!active) return;
      if (ticketResult.status === "rejected") throw ticketResult.reason;
      setTickets(ticketResult.value);
      if (gamesResult.status === "fulfilled") {
        const availableGames = gamesResult.value
          .filter(game => game.status === "scheduled" && Date.parse(game.commence_time) > Date.now())
          .sort((a, b) => Date.parse(a.commence_time) - Date.parse(b.commence_time));
        setGames(availableGames);
        setGameId(availableGames[0]?.id || "");
      } else {
        setError("Não consegui carregar a agenda. Os bilhetes salvos continuam disponíveis.");
      }
      if (playersResult.status === "fulfilled") setPlayers(playersResult.value);
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : "Falha ao carregar os dados.");
    }).finally(() => {
      if (active) {
        setLoading(false);
        setOptionsLoading(false);
      }
    });
    return () => { active = false; };
  }, []);

  const selectedGame = gameOptions.find(game => game.id === gameId) || null;
  const playerTeam = selectedGame
    ? teamSide === "home" ? selectedGame.home_team.name : selectedGame.away_team.name
    : "";
  const opponentTeam = selectedGame
    ? teamSide === "home" ? selectedGame.away_team.name : selectedGame.home_team.name
    : "";
  const rosterSuggestions = players.filter(player => normalize(player.team) === normalize(playerTeam));

  const perLegOdds = draft.map(item => item.decimal_odds);
  const calculatedOdds = draft.length && perLegOdds.every((price): price is number => price !== undefined)
    ? perLegOdds.reduce((total, price) => total * price, 1)
    : null;
  const enteredOdds = Number(combinedOdds);
  const finalOdds = combinedOdds.trim() && Number.isFinite(enteredOdds) && enteredOdds > 1
    ? enteredOdds
    : calculatedOdds;
  const stakeValue = Number(stake);
  const calculatedReturn = finalOdds !== null && Number.isFinite(stakeValue) ? stakeValue * finalOdds : null;
  const enteredReturn = Number(potentialReturn);
  const finalReturn = potentialReturn.trim() && Number.isFinite(enteredReturn) && enteredReturn >= 0
    ? enteredReturn
    : calculatedReturn;
  const hasUncommittedLeg = editingDraftIndex !== null || Boolean(playerName.trim() || line.trim() || legOdds.trim());

  const teams = Array.from(new Set(tickets.flatMap(ticket => ticket.legs.flatMap(leg =>
    leg.player_team ? [leg.player_team] : [])))).sort();
  const playerStats = useMemo(() => {
    const byName = new Map<string, {
      player: string;
      team: string | null;
      won: number;
      lost: number;
      push: number;
      void: number;
      pending: number;
      markets: Set<string>;
    }>();
    for (const leg of tickets.flatMap(ticket => ticket.legs)) {
      if (teamFilter && leg.player_team !== teamFilter) continue;
      const key = normalize(leg.player_name);
      const item = byName.get(key) || {
        player: leg.player_name,
        team: leg.player_team,
        won: 0,
        lost: 0,
        push: 0,
        void: 0,
        pending: 0,
        markets: new Set<string>(),
      };
      item.team = leg.player_team || item.team;
      item.markets.add(leg.market);
      if (leg.result === "won") item.won += 1;
      else if (leg.result === "lost") item.lost += 1;
      else if (leg.result === "push") item.push += 1;
      else if (leg.result === "void") item.void += 1;
      else item.pending += 1;
      byName.set(key, item);
    }
    return Array.from(byName.values())
      .map(item => {
        const decided = item.won + item.lost;
        const rate = decided ? item.won / decided : null;
        const category: PlayerCategory = decided < 4
          ? "attention"
          : rate !== null && rate >= 0.7
            ? "favorite"
            : rate !== null && rate <= 0.4
              ? "stop"
              : "attention";
        return { ...item, markets: Array.from(item.markets), decided, rate, category };
      })
      .sort((a, b) => {
        const order: Record<PlayerCategory, number> = { favorite: 0, attention: 1, stop: 2 };
        if (order[a.category] !== order[b.category]) return order[a.category] - order[b.category];
        if (a.category === "stop") return (a.rate ?? 0) - (b.rate ?? 0) || b.decided - a.decided;
        return (b.rate ?? 0) - (a.rate ?? 0) || b.decided - a.decided;
      });
  }, [tickets, teamFilter]);

  const ticketCharts = useMemo(() => {
    const counts = {
      won: tickets.filter(ticket => ticket.outcome === "won").length,
      lost: tickets.filter(ticket => ticket.outcome === "lost").length,
      pending: tickets.filter(ticket => ticket.outcome === "pending").length,
      returned: tickets.filter(ticket => ticket.outcome === "push" || ticket.outcome === "void").length,
    };
    const netHistory = tickets
      .filter(ticket => ticket.outcome !== "pending" && ticket.calculated_return !== null)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
      .slice(-8)
      .map(ticket => ({
        id: ticket.id,
        label: ticket.label || "Bilhete",
        date: new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Bahia", day: "2-digit", month: "2-digit" }).format(new Date(ticket.created_at)),
        net: Number(ticket.calculated_return) - Number(ticket.stake_amount),
      }));
    return { counts, netHistory };
  }, [tickets]);

  const stats = useMemo(() => {
    const legs = tickets.flatMap(ticket => ticket.legs);
    const decided = legs.filter(leg => leg.result === "won" || leg.result === "lost");
    const wins = decided.filter(leg => leg.result === "won").length;
    const pendingTickets = tickets.filter(ticket => ticket.outcome === "pending");
    const settledTickets = tickets.filter(ticket => ticket.outcome !== "pending"
      && ticket.calculated_return !== null
      && Number.isFinite(Number(ticket.calculated_return)));
    const settledStake = settledTickets.reduce((total, ticket) => total + Number(ticket.stake_amount || 0), 0);
    const settledReturn = settledTickets.reduce((total, ticket) => total + Number(ticket.calculated_return), 0);
    const net = settledReturn - settledStake;
    return {
      tickets: tickets.length,
      pending: pendingTickets.length,
      hitRate: decided.length ? wins / decided.length : null,
      openStake: pendingTickets.reduce((total, ticket) => total + Number(ticket.stake_amount || 0), 0),
      settledCount: settledTickets.length,
      settledStake,
      settledReturn,
      net,
      roi: settledStake > 0 ? net / settledStake : null,
      picks: legs.length,
    };
  }, [tickets]);

  const playerFilterCounts = useMemo(() => ({
    favorite: playerStats.filter(player => player.category === "favorite").length,
    attention: playerStats.filter(player => player.category === "attention").length,
    stop: playerStats.filter(player => player.category === "stop").length,
  }), [playerStats]);
  const visiblePlayerStats = playerStats.filter(player => player.category === playerFilter);

  function selectAnalyticsTab(tab: "tickets" | "players") {
    if (tab === "players" && analyticsTab !== tab) setPlayerFilter("favorite");
    setAnalyticsTab(tab);
  }
  const selectedPlayer = selectedPlayerKey
    ? playerStats.find(player => normalize(player.player) === selectedPlayerKey) || null
    : null;
  const selectedPlayerResults = selectedPlayer
    ? tickets.flatMap(ticket => ticket.legs
      .filter(leg => (!teamFilter || leg.player_team === teamFilter) && normalize(leg.player_name) === normalize(selectedPlayer.player))
      .map(leg => ({ ticket, leg })))
      .sort((a, b) => Date.parse(b.leg.commence_time || b.ticket.created_at) - Date.parse(a.leg.commence_time || a.ticket.created_at))
    : [];

  useEffect(() => {
    const dialog = playerDialogRef.current;
    if (selectedPlayer && dialog && !dialog.open) dialog.showModal();
  }, [selectedPlayer]);

  function addLeg(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setError("");
    if (!selectedGame) return setError("Escolha uma partida da agenda.");
    if (!playerName.trim()) return setError("Informe o jogador desta seleção.");
    if (!line.trim() || !Number.isFinite(Number(line))) return setError("Informe a linha do mercado.");
    if (legOdds.trim() && (!Number.isFinite(Number(legOdds)) || Number(legOdds) <= 1)) {
      return setError("A odd individual deve ser maior que 1,00.");
    }
    if (editingDraftIndex === null && draft.length >= 20) return setError("Cada bilhete aceita até 20 seleções.");

    const next: DraftLeg = {
      event_id: selectedGame.id,
      commence_time: selectedGame.commence_time,
      player_name: playerName.trim(),
      player_team: playerTeam,
      opponent_team: opponentTeam,
      market,
      line: Number(line),
      selection,
      ...(legOdds.trim() ? { decimal_odds: Number(legOdds) } : {}),
    };
    setDraft(current => editingDraftIndex === null
      ? [...current, next]
      : current.map((leg, index) => index === editingDraftIndex ? next : leg));
    setEditingDraftIndex(null);
    setPlayerName("");
    setLine("");
    setLegOdds("");
  }

  function editDraftLeg(index: number) {
    const leg = draft[index];
    const selectedGame = gameOptions.find(game => game.id === leg.event_id);
    if (selectedGame) {
      setGameId(selectedGame.id);
      setTeamSide(normalize(leg.player_team) === normalize(selectedGame.home_team.name) ? "home" : "away");
    }
    setPlayerName(leg.player_name);
    setMarket(leg.market);
    setSelection(leg.selection);
    setLine(String(leg.line));
    setLegOdds(leg.decimal_odds === undefined ? "" : String(leg.decimal_odds));
    setEditingDraftIndex(index);
    setError("");
  }

  function startEdit(ticket: SavedTicket) {
    const hasUnsavedTicket = draft.length > 0 || Boolean(
      label.trim() || bookmaker.trim() || stake.trim() || combinedOdds.trim() || potentialReturn.trim(),
    );
    if (editingTicketId === null && hasUnsavedTicket && !window.confirm("Descartar o rascunho atual e abrir este bilhete para edição?")) {
      return;
    }

    const historicalGames = new Map<string, GameOption>();
    for (const leg of ticket.legs) {
      if (games.some(game => game.id === leg.event_id) || historicalGames.has(leg.event_id)) continue;
      const commenceTime = leg.commence_time || ticket.created_at;
      historicalGames.set(leg.event_id, {
        id: leg.event_id,
        league: "NBA",
        home_team: {
          id: `${leg.event_id}-home`,
          name: leg.player_team || "Time do jogador",
          abbreviation: "",
          league: "NBA",
        },
        away_team: {
          id: `${leg.event_id}-away`,
          name: leg.opponent_team || "Adversário",
          abbreviation: "",
          league: "NBA",
        },
        commence_time: commenceTime,
        status: "finished",
        markets: [],
        updated_at: commenceTime,
        historical: true,
      });
    }
    const mergedGames = [...games];
    historicalGames.forEach(game => mergedGames.push(game));
    const firstLeg = ticket.legs[0];
    const firstGame = mergedGames.find(game => game.id === firstLeg?.event_id);

    setGames(mergedGames);
    setEditingTicketId(ticket.id);
    setTicketDate("");
    setEditingDraftIndex(null);
    setLabel(ticket.label || "");
    setBookmaker(ticket.bookmaker);
    setStake(ticket.stake_amount);
    setCombinedOdds(ticket.combined_decimal_odds || "");
    setPotentialReturn(ticket.potential_return || "");
    setDraft(ticket.legs.map(leg => ({
      event_id: leg.event_id,
      commence_time: leg.commence_time || ticket.created_at,
      player_name: leg.player_name,
      player_team: leg.player_team || "Time não informado",
      opponent_team: leg.opponent_team || "Adversário não informado",
      market: leg.market,
      line: Number(leg.line),
      selection: leg.selection,
      ...(americanToDecimal(leg.american_odds) !== undefined
        ? { decimal_odds: americanToDecimal(leg.american_odds) }
        : {}),
    })));
    setGameId(firstGame?.id || mergedGames.find(game => !game.historical)?.id || "");
    setTeamSide(firstGame && normalize(firstLeg?.player_team) !== normalize(firstGame.home_team.name) ? "away" : "home");
    setPlayerName("");
    setLine("");
    setLegOdds("");
    setMarket("player_points");
    setSelection("Over");
    setError("");
    setMessage("");
    document.getElementById("create-ticket-title")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function resetTicketForm() {
    setTicketDate("");
    const upcomingGames = games.filter(game => !game.historical);
    setGames(upcomingGames);
    setGameId(upcomingGames[0]?.id || "");
    setTeamSide("home");
    setEditingTicketId(null);
    setEditingDraftIndex(null);
    setDraft([]);
    setLabel("");
    setBookmaker("");
    setStake("");
    setCombinedOdds("");
    setPotentialReturn("");
    setPlayerName("");
    setLine("");
    setLegOdds("");
    setMarket("player_points");
    setSelection("Over");
  }

  async function saveTicket() {
    setError("");
    setMessage("");
    if (!draft.length) return setError("Adicione ao menos um palpite ao bilhete.");
    if (!bookmaker.trim()) return setError("Informe a casa de apostas.");
    if (!Number.isFinite(stakeValue) || stakeValue <= 0) return setError("Informe um valor apostado maior que zero.");
    if (finalOdds === null || finalOdds <= 1) return setError("Informe a odd total ou as odds de todas as seleções.");

    setSaving(true);
    try {
      const response = await fetch(editingTicketId ? `/api/bilhetes/${editingTicketId}` : "/api/bilhetes", {
        method: editingTicketId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label,
          ticket_date: ticketDate || undefined,
          bookmaker: bookmaker.trim(),
          stake_amount: stakeValue,
          combined_decimal_odds: finalOdds,
          potential_return: finalReturn ?? undefined,
          legs: draft,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || (editingTicketId ? "Não consegui editar o bilhete." : "Não consegui salvar o bilhete."));
      await loadTickets();
      const wasEditing = editingTicketId !== null;
      resetTicketForm();
      setMessage(wasEditing
        ? "Bilhete atualizado. As novas seleções serão apuradas quando os boxscores entrarem na base."
        : ticketDate ? "Bilhete salvo e apurado." : "Bilhete salvo. As seleções serão apuradas quando os boxscores entrarem na base.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falha ao salvar o bilhete.");
    } finally {
      setSaving(false);
    }
  }

  function removeDraft(index: number) {
    setDraft(current => current.filter((_, itemIndex) => itemIndex !== index));
    setEditingDraftIndex(current => current === null ? null : current === index ? null : current > index ? current - 1 : current);
  }

  return (
    <main className="min-h-screen bg-[#07090B] text-white">
      <header className="border-b border-white/10 bg-[#0B0D0F]">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center px-4 sm:px-7 lg:px-10">
          <Link href="/" className="inline-flex items-center gap-2 text-sm font-semibold text-white/60 transition hover:text-white">
            <ArrowLeft size={16} /> Voltar à análise
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-[1440px] space-y-8 px-4 py-8 sm:px-7 lg:px-10">
        <section className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Meus bilhetes</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-white/55">
              Registre as seleções por partida e acompanhe cada resultado assim que os jogos forem importados.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void refreshTicketResults()} disabled={refreshingResults || loading}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#58A9E3]/30 bg-[#00519F]/15 px-3 text-xs font-bold text-[#8CCBEE] transition hover:border-[#58A9E3]/55 hover:bg-[#00519F]/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8CCBEE] disabled:cursor-not-allowed disabled:opacity-50">
              <RefreshCw size={15} className={refreshingResults ? "animate-spin" : ""} />
              {refreshingResults ? "Atualizando resultados…" : "Atualizar resultados"}
            </button>
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#111416] px-3 py-2 text-xs font-semibold text-white/55">
              <TicketCheck size={15} className="text-[#8CCBEE]" /> Até 20 seleções por bilhete
            </span>
          </div>
        </section>

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-300/20 bg-rose-300/10 px-4 py-3 text-sm text-rose-100">
            <CircleAlert size={17} className="mt-0.5 shrink-0" /> <span>{error}</span>
          </div>
        )}
        {message && (
          <div role="status" className="flex items-start gap-2 rounded-xl border border-emerald-300/20 bg-emerald-300/10 px-4 py-3 text-sm text-emerald-100">
            <Check size={17} className="mt-0.5 shrink-0" /> <span>{message}</span>
          </div>
        )}

        <section aria-label="Análises pessoais" className="space-y-5">
          <div role="tablist" aria-label="Tipo de análise" className="inline-flex max-w-full gap-1 rounded-xl border border-white/10 bg-[#0D1012] p-1">
            {([
              { id: "tickets", label: "Bilhetes", count: stats.tickets, icon: TicketCheck },
              { id: "players", label: "Jogadores", count: playerStats.length, icon: Trophy },
            ] as const).map(tab => {
              const Icon = tab.icon;
              const active = analyticsTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`analytics-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`analytics-panel-${tab.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => selectAnalyticsTab(tab.id)}
                  onKeyDown={event => {
                    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                    event.preventDefault();
                    const next = analyticsTab === "tickets" ? "players" : "tickets";
                    selectAnalyticsTab(next);
                    requestAnimationFrame(() => document.getElementById(`analytics-tab-${next}`)?.focus());
                  }}
                  className={`inline-flex h-10 items-center gap-2 rounded-lg px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8CCBEE] sm:px-4 ${active ? "bg-[#00519F]/35 text-[#8CCBEE] shadow-sm" : "text-white/50 hover:bg-white/5 hover:text-white/80"}`}
                >
                  <Icon size={15} />
                  {tab.label}
                  <span className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${active ? "bg-[#00519F]/45 text-white" : "bg-white/5 text-white/45"}`}>{tab.count}</span>
                </button>
              );
            })}
          </div>

          <section id="analytics-panel-tickets" role="tabpanel" aria-labelledby="analytics-tab-tickets" tabIndex={0} hidden={analyticsTab !== "tickets"} className="space-y-4">
          <div>
            <h2 id="ticket-analytics-title" className="flex items-center gap-2 text-xl font-bold">
              <BarChart3 size={19} className="text-[#8CCBEE]" /> Desempenho dos bilhetes
            </h2>
            <p className="mt-1 text-sm text-white/50">Resultados gerais e saldo líquido dos bilhetes já apurados.</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {([
              { label: "Apostado · apurados", value: stats.settledCount ? money(stats.settledStake) : "—", detail: stats.settledCount ? `${stats.settledCount} bilhetes com retorno calculável` : "Nenhum bilhete apurado", tone: "text-white" },
              { label: "Retorno apurado", value: stats.settledCount ? money(stats.settledReturn) : "—", detail: "Pagamentos e reembolsos registrados", tone: "text-white" },
              { label: "Saldo líquido", value: stats.settledCount ? money(stats.net) : "—", detail: "Retorno menos valor apostado", tone: stats.settledCount ? stats.net >= 0 ? "text-emerald-300" : "text-rose-300" : "text-white/45" },
              { label: "ROI apurado", value: stats.roi === null ? "—" : `${(stats.roi * 100).toFixed(1)}%`, detail: "Saldo ÷ valor apostado", tone: stats.roi === null ? "text-white/45" : stats.roi >= 0 ? "text-emerald-300" : "text-rose-300" },
            ]).map(item => (
              <article key={item.label} className="rounded-xl border border-white/10 bg-[#111416] px-4 py-3.5">
                <p className="text-xs font-medium text-white/45">{item.label}</p>
                <p className={`mt-1 text-xl font-extrabold tabular-nums sm:text-2xl ${item.tone}`}>{item.value}</p>
                <p className="mt-1 text-[10px] text-white/35">{item.detail}</p>
              </article>
            ))}
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {([
              { label: "Bilhetes cadastrados", value: String(stats.tickets), detail: `${stats.picks} seleções registradas` },
              { label: "Aguardando resultado", value: String(stats.pending), detail: `${money(stats.openStake)} em aberto` },
              { label: "Acerto das seleções", value: stats.hitRate === null ? "—" : `${(stats.hitRate * 100).toFixed(1)}%`, detail: "Só acertos e erros apurados" },
            ]).map(item => (
              <article key={item.label} className="rounded-xl border border-white/10 bg-[#111416] px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-medium text-white/45">{item.label}</p>
                    <p className="mt-1 text-[10px] text-white/35">{item.detail}</p>
                  </div>
                  <p className="text-xl font-extrabold tabular-nums text-white">{item.value}</p>
                </div>
              </article>
            ))}
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <article className="rounded-2xl border border-white/10 bg-[#111416] p-4 sm:p-5">
              <h3 className="font-bold text-white">Status dos bilhetes</h3>
              <p className="mt-1 text-xs text-white/40">Visão geral de acertos, erros e pendências.</p>
              <div className="mt-5"><TicketOutcomeChart counts={ticketCharts.counts} /></div>
            </article>
            <article className="rounded-2xl border border-white/10 bg-[#111416] p-4 sm:p-5">
              <h3 className="font-bold text-white">Saldo por bilhete</h3>
              <p className="mt-1 text-xs text-white/40">Retorno apurado menos o valor apostado.</p>
              <div className="mt-4"><TicketNetChart items={ticketCharts.netHistory} /></div>
            </article>
          </div>
          </section>

          <section id="analytics-panel-players" role="tabpanel" aria-labelledby="analytics-tab-players" tabIndex={0} hidden={analyticsTab !== "players"} className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="player-analytics-title" className="flex items-center gap-2 text-xl font-bold">
                <Trophy size={18} className="text-[#8CCBEE]" /> Jogadores apostados
              </h2>
              <p className="mt-1 text-sm text-white/50">Taxa baseada apenas em seleções acertadas ou erradas; push e anuladas ficam fora do cálculo.</p>
              <details className="relative mt-3 w-full max-w-xs text-sm"
                onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
                onKeyDown={event => { if (event.key === "Escape") event.currentTarget.open = false; }}>
                <summary className="flex h-11 cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-[#090B0D] px-3" aria-label={`Filtrar por time, ${teamFilter || "Todos os times"}`}>
                  {teamFilter && <TeamLogo team={teamFilter} size="xs" />}
                  {teamFilter || "Todos os times"}<span className="ml-auto">▾</span>
                </summary>
                <div className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-white/10 bg-[#111416] p-1 shadow-xl">
                  {["", ...teams].map(team => (
                    <button key={team} type="button" aria-pressed={teamFilter === team}
                      onClick={event => { setTeamFilter(team); event.currentTarget.closest("details")!.open = false; }}
                      className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left hover:bg-white/10 aria-pressed:bg-[#00519F]/30">
                      {team && <TeamLogo team={team} size="xs" />}{team || "Todos os times"}
                    </button>
                  ))}
                </div>
              </details>
            </div>
            <p className="max-w-xl text-[11px] leading-5 text-white/35">
              Favorito: 70% ou mais · Pare: 40% ou menos · ambas as faixas exigem 4 resultados. Amostras menores ficam em Atenção.
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {([
              { key: "favorite", label: "Favoritos", note: "70%+ · mínimo 4", bar: "bg-emerald-300", text: "text-emerald-200" },
              { key: "attention", label: "Atenção", note: "amostra curta ou faixa intermediária", bar: "bg-amber-300", text: "text-amber-100" },
              { key: "stop", label: "Pare", note: "40% ou menos · mínimo 4", bar: "bg-rose-300", text: "text-rose-200" },
            ] as const).map(item => {
              const count = playerFilterCounts[item.key];
              const share = playerStats.length ? count / playerStats.length * 100 : 0;
              return (
                <button key={item.key} type="button" onClick={() => setPlayerFilter(item.key)}
                  aria-pressed={playerFilter === item.key}
                  className={`rounded-xl border px-4 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8CCBEE] ${playerFilter === item.key ? "border-[#58A9E3]/50 bg-[#00519F]/20" : "border-white/10 bg-[#111416] hover:border-white/30"}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className={`text-xs font-bold ${item.text}`}>{item.label}</p>
                      <p className="mt-1 text-[10px] text-white/40">{item.note}</p>
                    </div>
                    <span className={`text-2xl font-extrabold tabular-nums ${item.text}`}>{count}</span>
                  </div>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/8" aria-hidden="true">
                    <div className={`h-full rounded-full ${item.bar}`} style={{ width: `${share}%` }} />
                  </div>
                </button>
              );
            })}
          </div>

          {visiblePlayerStats.length ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {visiblePlayerStats.map(player => {
                const category = playerCategoryView(player.category);
                return (
                  <button
                    key={normalize(player.player)}
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={`Ver palpites e resultados de ${player.player}`}
                    onClick={() => setSelectedPlayerKey(normalize(player.player))}
                    className="w-full cursor-pointer rounded-xl border border-white/10 bg-[#111416] p-4 text-left transition-colors hover:border-[#58A9E3]/35 hover:bg-[#13191D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8CCBEE]"
                  >
                    <div className="flex items-start gap-3">
                      <PlayerAvatar name={player.player} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="truncate text-sm font-bold text-white">{player.player}</h3>
                          <span className={`rounded-md border px-2 py-1 text-[10px] font-bold ${category.className}`}>{category.label}</span>
                        </div>
                        {player.team && <p className="mt-1 flex items-center gap-1.5 text-[11px] text-white/45"><TeamLogo team={player.team} size="xs" />{player.team}</p>}
                      </div>
                    </div>
                    <div className="mt-4 flex items-end justify-between gap-3">
                      <div>
                        <p className="text-[10px] text-white/40">Acerto nas seleções decididas</p>
                        <p className="mt-0.5 text-lg font-extrabold tabular-nums text-white">{player.rate === null ? "—" : `${(player.rate * 100).toFixed(0)}%`}</p>
                      </div>
                      <p className="text-right text-[10px] leading-4 text-white/45">
                        {player.won} acertos · {player.lost} erros<br />
                        {player.pending} pendentes · {player.push + player.void} push/anuladas
                      </p>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/8" aria-hidden="true">
                      <div className={`h-full rounded-full transition-all ${category.barClass}`} style={{ width: `${Math.round((player.rate ?? 0) * 100)}%` }} />
                    </div>
                    <p className="mt-3 truncate text-[10px] text-white/35">Mercados: {player.markets.map(marketName).join(" · ")}</p>
                    {player.decided < 4 && <p className="mt-1 text-[10px] text-amber-100/55">Poucos resultados para definir uma tendência.</p>}
                    <p className="mt-3 border-t border-white/8 pt-2 text-[10px] font-semibold text-[#8CCBEE]">Abrir palpites e resultados</p>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-white/15 bg-[#111416] px-6 py-10 text-center">
              <PlayerAvatar name="NBA" size="lg" />
              <p className="mt-3 text-sm font-semibold text-white/65">{loading ? "Carregando jogadores…" : "Nenhum jogador nesta faixa ainda"}</p>
              <p className="mt-1 text-xs text-white/40">Cadastre bilhetes e aguarde os resultados para montar suas estatísticas pessoais.</p>
            </div>
          )}
          </section>
        </section>

        <section aria-labelledby="create-ticket-title" hidden={analyticsTab !== "tickets"} className={`grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.9fr)] ${analyticsTab !== "tickets" ? "hidden" : ""}`}>
          <div className="space-y-5 rounded-2xl border border-white/10 bg-[#111416] p-4 sm:p-6">
            <div>
              <h2 id="create-ticket-title" className="text-xl font-bold">{editingTicketId ? "Editar bilhete" : "Cadastrar bilhete"}</h2>
              <p className="mt-1 text-sm text-white/50">{editingTicketId ? "Ajuste os dados e as seleções. Itens que não mudarem mantêm o resultado apurado." : "Inclua palpites de uma ou várias partidas antes de salvar."}</p>
            </div>
            {editingTicketId && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#58A9E3]/20 bg-[#00519F]/10 px-3 py-2">
                <p className="text-xs text-[#8CCBEE]">Você está alterando um bilhete salvo.</p>
                <button type="button" onClick={resetTicketForm} className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/60 transition hover:text-white">
                  <X size={14} /> Cancelar edição
                </button>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-white/55 sm:col-span-2">
                Nome do bilhete <span className="font-normal text-white/35">· opcional</span>
                <input value={label} onChange={event => setLabel(event.target.value)} maxLength={100} placeholder="Ex.: Múltipla da rodada" className="mt-1.5 h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] px-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#00519F]" />
              </label>
              <label className="block text-xs font-semibold text-white/55">
                Casa de apostas
                <input value={bookmaker} onChange={event => setBookmaker(event.target.value)} required maxLength={100} placeholder="Ex.: Betby" className="mt-1.5 h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] px-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#00519F]" />
              </label>
              <label className="block text-xs font-semibold text-white/55">
                Valor apostado
                <span className="relative mt-1.5 block">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-white/40">R$</span>
                  <input value={stake} onChange={event => setStake(event.target.value)} required type="number" min="0.01" step="0.01" placeholder="10,00" className="h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] pl-9 pr-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#00519F]" />
                </span>
              </label>
              <label className="block text-xs font-semibold text-white/55">
                Odd total
                <input value={combinedOdds} onChange={event => setCombinedOdds(event.target.value)} type="number" min="1.01" step="0.01" placeholder={calculatedOdds ? odds(calculatedOdds) : "Preenchida pelas odds individuais"} className="mt-1.5 h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] px-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#00519F]" />
                <span className="mt-1 block font-normal text-white/35">Você pode ajustar pelo valor exibido na casa.</span>
              </label>
              <label className="block text-xs font-semibold text-white/55">
                Retorno potencial
                <span className="relative mt-1.5 block">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-white/40">R$</span>
                  <input value={potentialReturn} onChange={event => setPotentialReturn(event.target.value)} type="number" min="0" step="0.01" placeholder={calculatedReturn === null ? "Calculado pela odd" : money(calculatedReturn).replace("R$", "").trim()} className="h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] pl-9 pr-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#00519F]" />
                </span>
                <span className="mt-1 block font-normal text-white/35">Edite se houver bônus na casa.</span>
              </label>
            </div>

            <div className="border-t border-white/10 pt-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-white">{editingDraftIndex === null ? "Adicionar palpite" : "Editar seleção"}</h3>
                  <p className="mt-0.5 text-xs text-white/45">Cada palpite fica ligado à partida escolhida.</p>
                </div>
                <span className="text-xs tabular-nums text-white/40">{draft.length}/20</span>
              </div>

              <form onSubmit={addLeg} className="grid gap-3 sm:grid-cols-2">
                {!editingTicketId && <label className="block text-xs font-semibold text-white/55 sm:col-span-2">
                  Data da rodada
                  <select value={ticketDate} disabled={optionsLoading || draft.length > 0}
                    onChange={event => {
                      const day = event.target.value;
                      setTicketDate(day);
                      setGameId((day ? recentGames.find(game => game.date === day) : games[0])?.id || "");
                      setPlayerName("");
                      setTeamSide("home");
                    }}
                    className="mt-1.5 h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] px-3 text-sm text-white disabled:opacity-60">
                    <option value="">Hoje e próximos jogos</option>
                    {dates.map(day => <option key={day} value={day}>{day.split("-").reverse().join("/")}</option>)}
                  </select>
                  {draft.length > 0 && <span className="mt-1 block">Remova as seleções para trocar a rodada.</span>}
                </label>}
                <label className="block text-xs font-semibold text-white/55 sm:col-span-2">
                  Partida
                  <select value={gameId} onChange={event => { setGameId(event.target.value); setPlayerName(""); }} disabled={optionsLoading || !gameOptions.length} required className="mt-1.5 h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] px-3 text-sm text-white outline-none focus:border-[#00519F] disabled:opacity-50">
                    <option value="">{optionsLoading ? "Carregando agenda…" : "Selecione uma partida"}</option>
                    {gameOptions.map(game => <option key={game.id} value={game.id}>{dateTime(game.commence_time)} · {game.away_team.name} × {game.home_team.name}{game.historical ? " · histórico" : ""}</option>)}
                  </select>
                  {!optionsLoading && !gameOptions.length && <span className="mt-1 block font-normal text-amber-200/75">{ticketDate ? "Nenhum jogo importado nessa rodada. Atualize os dados." : "Nenhuma partida futura disponível."}</span>}
                </label>
                <label className="block text-xs font-semibold text-white/55">
                  Time do jogador
                  <select value={teamSide} onChange={event => { setTeamSide(event.target.value as "home" | "away"); setPlayerName(""); }} disabled={!selectedGame} className="mt-1.5 h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] px-3 text-sm text-white outline-none focus:border-[#00519F] disabled:opacity-50">
                    {selectedGame ? <>
                      <option value="home">{selectedGame.home_team.name}</option>
                      <option value="away">{selectedGame.away_team.name}</option>
                    </> : <option value="home">Escolha primeiro a partida</option>}
                  </select>
                </label>
                <label className="block text-xs font-semibold text-white/55">
                  Jogador
                  <span className="relative mt-1.5 block">
                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/35" />
                    {ticketDate ? (<select required value={playerName} onChange={event => setPlayerName(event.target.value)} className="h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] pl-9 text-sm text-white"><option value="">Selecione o jogador</option>{recentGames.find(game => game.id === gameId)?.roster.filter(row => row.team === playerTeam).map(row => <option key={row.player}>{row.player}</option>)}</select>) : <input list="ticket-player-suggestions" value={playerName} onChange={event => setPlayerName(event.target.value)} autoComplete="off" required placeholder="Busque ou digite o nome" className="h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] pl-9 pr-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#00519F]" />}
                    <datalist id="ticket-player-suggestions">{rosterSuggestions.map(player => <option key={player.playerId} value={player.player}>{player.minutes.toFixed(1)} min por jogo</option>)}</datalist>
                  </span>
                  <span className="mt-1 block font-normal text-white/35">Sugestões da base; também é possível digitar outro nome.</span>
                </label>
                <label className="block text-xs font-semibold text-white/55">
                  Mercado
                  <select value={market} onChange={event => setMarket(event.target.value as PlayerPropMarket)} className="mt-1.5 h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] px-3 text-sm text-white outline-none focus:border-[#00519F]">
                    {MARKETS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-semibold text-white/55">
                  Direção
                  <select value={selection} onChange={event => setSelection(event.target.value as "Over" | "Under")} className="mt-1.5 h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] px-3 text-sm text-white outline-none focus:border-[#00519F]">
                    <option value="Over">Mais de</option>
                    <option value="Under">Menos de</option>
                  </select>
                </label>
                <label className="block text-xs font-semibold text-white/55">
                  Linha
                  <input value={line} onChange={event => setLine(event.target.value)} required type="number" step="0.5" placeholder="Ex.: 24,5" className="mt-1.5 h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] px-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#00519F]" />
                </label>
                <label className="block text-xs font-semibold text-white/55">
                  Odd da seleção <span className="font-normal text-white/35">· opcional</span>
                  <input value={legOdds} onChange={event => setLegOdds(event.target.value)} type="number" min="1.01" step="0.01" placeholder="Ex.: 1,85" className="mt-1.5 h-11 w-full rounded-lg border border-white/10 bg-[#090B0D] px-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#00519F]" />
                </label>
                <button type="submit" disabled={!selectedGame || (draft.length >= 20 && editingDraftIndex === null)} className="mt-1 inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#00519F] px-4 text-sm font-bold text-white transition hover:bg-[#0866B8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8CCBEE] disabled:cursor-not-allowed disabled:opacity-45 sm:col-span-2">
                  {editingDraftIndex === null ? <Plus size={17} /> : <Pencil size={16} />}
                  {editingDraftIndex === null ? "Adicionar seleção" : "Salvar alteração na seleção"}
                </button>
                {editingDraftIndex !== null && (
                  <button type="button" onClick={() => { setEditingDraftIndex(null); setPlayerName(""); setLine(""); setLegOdds(""); }} className="-mt-1 text-xs font-semibold text-white/45 transition hover:text-white sm:col-span-2">
                    Cancelar edição desta seleção
                  </button>
                )}
              </form>
            </div>

            {hasUncommittedLeg && (
              <p className="text-xs text-amber-100/70">Finalize o palpite em andamento para incluir a alteração no bilhete.</p>
            )}
            <button type="button" onClick={() => void saveTicket()} disabled={saving || !draft.length || optionsLoading || hasUncommittedLeg} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-emerald-400 px-4 text-sm font-extrabold text-[#062116] transition hover:bg-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200 disabled:cursor-not-allowed disabled:opacity-45">
              {saving ? <LoaderCircle size={17} className="animate-spin" /> : <TicketCheck size={17} />}
              {saving ? "Salvando bilhete…" : `${editingTicketId ? "Salvar alterações" : "Salvar bilhete"}${draft.length ? ` · ${draft.length} ${draft.length === 1 ? "seleção" : "seleções"}` : ""}`}
            </button>
          </div>

          <aside className="overflow-hidden rounded-2xl border border-white/10 bg-[#111416]">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-4 sm:px-5">
              <div>
                <h2 className="font-bold text-white">Seleções do bilhete</h2>
                <p className="mt-0.5 text-xs text-white/45">Confira as partidas e as linhas antes de salvar.</p>
              </div>
              <span className="rounded-md bg-white/5 px-2 py-1 text-xs font-bold tabular-nums text-white/60">{draft.length}</span>
            </div>
            {draft.length ? (
              <div className="divide-y divide-white/8 px-4 sm:px-5">
                {draft.map((leg, index) => (
                  <div key={`${leg.event_id}-${leg.player_name}-${leg.market}-${index}`} className="flex items-center gap-3 py-3">
                    <PlayerAvatar name={leg.player_name} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-white">{leg.player_name}</p>
                      {editingDraftIndex === index && <p className="mt-0.5 text-[10px] font-bold text-[#8CCBEE]">Editando esta seleção</p>}
                      <p className="truncate text-xs text-white/60">{marketName(leg.market)} · {leg.selection === "Over" ? "Mais de" : "Menos de"} {leg.line}</p>
                      <p className="mt-0.5 flex items-center gap-1 text-[10px] text-white/40">
                        <TeamLogo team={leg.player_team} size="xs" />{leg.player_team} × {leg.opponent_team} · {dateTime(leg.commence_time)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-xs font-bold tabular-nums text-white/70">{leg.decimal_odds ? odds(leg.decimal_odds) : "Odd —"}</p>
                      <div className="mt-1 flex justify-end gap-1">
                        <button type="button" onClick={() => editDraftLeg(index)} aria-label={`Editar seleção de ${leg.player_name}`} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-white/35 transition hover:bg-[#58A9E3]/10 hover:text-[#8CCBEE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8CCBEE]">
                          <Pencil size={14} />
                        </button>
                        <button type="button" onClick={() => removeDraft(index)} aria-label={`Remover ${leg.player_name}`} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-white/35 transition hover:bg-rose-300/10 hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-5 py-12 text-center">
                <TicketCheck size={24} className="mx-auto text-white/25" />
                <p className="mt-3 text-sm font-semibold text-white/65">O bilhete está vazio</p>
                <p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-white/40">Adicione um palpite. Você pode combinar atletas e partidas no mesmo bilhete.</p>
              </div>
            )}
            <div className="grid grid-cols-3 border-t border-white/10 bg-[#0D1012] text-xs">
              <div className="px-3 py-3"><p className="text-white/40">Odd total</p><p className="mt-1 font-bold tabular-nums text-white">{finalOdds ? odds(finalOdds) : "—"}</p></div>
              <div className="border-l border-white/8 px-3 py-3"><p className="text-white/40">Aposta</p><p className="mt-1 font-bold tabular-nums text-white">{stakeValue > 0 ? money(stakeValue) : "—"}</p></div>
              <div className="border-l border-white/8 px-3 py-3"><p className="text-white/40">Retorno</p><p className="mt-1 font-bold tabular-nums text-emerald-300">{finalReturn !== null ? money(finalReturn) : "—"}</p></div>
            </div>
          </aside>
        </section>

        <section aria-labelledby="results-title" hidden={analyticsTab !== "tickets"} className={`space-y-4 ${analyticsTab !== "tickets" ? "hidden" : ""}`}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="results-title" className="text-xl font-bold">Resultados dos bilhetes</h2>
              <p className="mt-1 text-sm text-white/50">Cada seleção é apurada com o boxscore da partida quando a rotina atualizar a base.</p>
            </div>
            <span className="text-xs text-white/40">{stats.picks} seleções · {tickets.length} bilhetes</span>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#111416] px-4 py-5 text-sm text-white/50">
              <LoaderCircle size={16} className="animate-spin" /> Carregando seus resultados…
            </div>
          ) : tickets.length ? (
            <div className="space-y-4">
              {tickets.map(ticket => {
                const status = ticketStatus(ticket.outcome);
                const StatusIcon = status.icon;
                const highlights = rankedLegs(ticket.legs);
                const gameCount = new Set(ticket.legs.map(leg => leg.event_id)).size;
                return (
                  <article key={ticket.id} className="overflow-hidden rounded-2xl border border-white/10 bg-[#111416]">
                    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 px-4 py-4 sm:px-5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate font-bold text-white">{ticket.label || "Bilhete pessoal"}</h3>
                          <span className="rounded-md bg-white/5 px-2 py-1 text-[10px] font-semibold text-white/50">{ticket.bookmaker}</span>
                        </div>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-white/45">
                          <span>{ticket.legs.length} {ticket.legs.length === 1 ? "seleção" : "seleções"}</span><span>·</span>
                          <span>{gameCount} {gameCount === 1 ? "partida" : "partidas"}</span><span>·</span>
                          <span>{dateTime(ticket.created_at)}</span>
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button type="button" onClick={() => startEdit(ticket)} disabled={editingTicketId !== null || saving}
                          className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs font-semibold text-white/65 transition hover:border-[#58A9E3]/40 hover:text-[#8CCBEE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8CCBEE] disabled:cursor-not-allowed disabled:opacity-40">
                          <Pencil size={13} /> {editingTicketId === ticket.id ? "Em edição" : "Editar"}
                        </button>
                        <span className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold ${status.className}`}>
                          <StatusIcon size={14} /> {status.label}
                        </span>
                      </div>
                    </header>

                    <div className="grid grid-cols-2 divide-x divide-white/8 border-b border-white/10 sm:grid-cols-4">
                      {[
                        { label: "Odd combinada", value: odds(ticket.combined_decimal_odds) },
                        { label: "Valor apostado", value: money(ticket.stake_amount) },
                        { label: "Retorno potencial", value: ticket.potential_return ? money(ticket.potential_return) : "—" },
                        { label: "Retorno calculado", value: ticket.calculated_return === null ? "—" : money(ticket.calculated_return) },
                      ].map(item => (
                        <div key={item.label} className="border-b border-white/8 px-4 py-3 last:border-b-0 sm:border-b-0 sm:px-5">
                          <p className="text-[10px] font-medium text-white/40">{item.label}</p>
                          <p className="mt-1 text-sm font-bold tabular-nums text-white">{item.value}</p>
                        </div>
                      ))}
                    </div>

                    {!ticket.legs.some(leg => leg.result === null || leg.result === "pending") && highlights.best && highlights.worst && highlights.best.id !== highlights.worst.id && ticket.legs.length > 1 && (
                      <section aria-label="Destaques deste bilhete" className="grid gap-x-6 divide-y divide-white/8 px-4 sm:grid-cols-2 sm:divide-x sm:divide-y-0 sm:px-5">
                        <Highlight title="Maior superação proporcional" leg={highlights.best} direction="best" />
                        <Highlight title="Menor margem proporcional" leg={highlights.worst} direction="worst" />
                      </section>
                    )}

                    <div className="divide-y divide-white/8 px-4 sm:px-5">
                      {ticket.legs.map(leg => <LegResult key={leg.id} leg={leg} />)}
                    </div>
                    {ticket.outcome === "pending" && (
                      <p className="flex items-center gap-2 border-t border-white/8 bg-[#0D1012] px-4 py-3 text-xs text-white/45 sm:px-5">
                        <Clock3 size={14} className="shrink-0 text-amber-200/70" /> Os resultados aparecerão depois que os jogos terminarem e seus boxscores forem importados.
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-white/15 bg-[#111416] px-6 py-12 text-center">
              <TicketCheck size={26} className="mx-auto text-white/30" />
              <h3 className="mt-3 font-bold text-white">Nenhum bilhete cadastrado</h3>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-white/50">Monte o bilhete acima com a partida, os jogadores e as linhas que você apostou. Depois acompanhe aqui a apuração automática.</p>
            </div>
          )}
        </section>
      </div>

      {selectedPlayer && (
        <dialog
          ref={playerDialogRef}
          aria-modal="true"
          aria-labelledby="player-results-title"
          onClose={() => setSelectedPlayerKey(null)}
          onClick={event => {
            if (event.target === event.currentTarget) event.currentTarget.close();
          }}
          className="fixed inset-0 z-[70] m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-2xl border border-white/10 bg-[#111416] p-0 text-white shadow-2xl backdrop:bg-black/75"
        >
          <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
            <header className="flex items-center gap-3 border-b border-white/10 px-4 py-4 sm:px-5">
              <PlayerAvatar name={selectedPlayer.player} size="lg" />
              <div className="min-w-0 flex-1">
                <h2 id="player-results-title" className="truncate text-lg font-bold">{selectedPlayer.player}</h2>
                {selectedPlayer.team && <p className="mt-1 flex items-center gap-1.5 text-xs text-white/50"><TeamLogo team={selectedPlayer.team} size="xs" />{selectedPlayer.team}</p>}
                <p className="mt-1 text-[11px] text-white/40">Seus palpites e resultados registrados</p>
              </div>
              <button
                type="button"
                autoFocus
                aria-label="Fechar resultados do jogador"
                onClick={() => playerDialogRef.current?.close()}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-white/55 transition hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8CCBEE]"
              >
                <X size={17} />
              </button>
            </header>

            <div className="overflow-y-auto p-4 sm:p-5">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {([
                  { label: "Acertos", value: selectedPlayer.won, color: "text-emerald-300" },
                  { label: "Erros", value: selectedPlayer.lost, color: "text-rose-300" },
                  { label: "Pendentes", value: selectedPlayer.pending, color: "text-amber-200" },
                  { label: "Push / anuladas", value: selectedPlayer.push + selectedPlayer.void, color: "text-white/65" },
                  { label: "Taxa de acerto", value: selectedPlayer.rate === null ? "—" : `${(selectedPlayer.rate * 100).toFixed(0)}%`, color: "text-[#8CCBEE]" },
                ]).map(item => (
                  <div key={item.label} className="rounded-lg border border-white/8 bg-[#0D1012] px-3 py-2.5">
                    <p className="text-[10px] text-white/40">{item.label}</p>
                    <p className={`mt-1 text-lg font-bold tabular-nums ${item.color}`}>{item.value}</p>
                  </div>
                ))}
              </div>

              <div className="mt-5">
                <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                  <h3 className="text-sm font-bold">Palpites registrados</h3>
                  <span className="text-[10px] text-white/40">{selectedPlayerResults.length} {selectedPlayerResults.length === 1 ? "seleção" : "seleções"}</span>
                </div>
                <div className="space-y-2">
                  {selectedPlayerResults.map(({ ticket, leg }) => {
                    const status = legStatus(leg.result);
                    const actual = leg.actual_value === null
                      ? leg.result === "void"
                        ? "Sem participação · anulada"
                        : leg.result === "won" || leg.result === "lost" || leg.result === "push"
                          ? "Apurado · valor individual indisponível"
                          : "Aguardando resultado"
                      : `Realizado: ${Number(leg.actual_value).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}`;
                    return (
                      <article key={leg.id} className="rounded-xl border border-white/8 bg-[#0D1012] p-3 sm:p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-white/80">{ticket.label || "Bilhete pessoal"}</p>
                            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10px] text-white/45">
                              {leg.player_team && <TeamLogo team={leg.player_team} size="xs" />}
                              {leg.player_team || "Time não informado"}
                              <span>vs</span>
                              {leg.opponent_team && <TeamLogo team={leg.opponent_team} size="xs" />}
                              {leg.opponent_team || "Adversário não informado"}
                              <span>·</span>
                              {leg.commence_time ? dateTime(leg.commence_time) : dateTime(ticket.created_at)}
                            </p>
                          </div>
                          <span className={`shrink-0 rounded-md bg-white/5 px-2 py-1 text-[10px] font-bold ${status.className}`}>{status.label}</span>
                        </div>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/8 pt-2.5">
                          <p className="text-xs font-semibold text-white/75">{marketName(leg.market)} · {leg.selection === "Over" ? "Mais de" : "Menos de"} {Number(leg.line).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}</p>
                          <p className="text-xs font-bold tabular-nums text-white/60">{actual}</p>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </dialog>
      )}
    </main>
  );
}
