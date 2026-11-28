import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';

import { fetchPairCandles } from '@/api/candles';
import { fetchWhitelist, loadTradeWindow } from '@/api/insights';
import { CandleChart, type ChartPriceLine } from '@/components/CandleChart';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { errorMessage } from '@/hooks/useBotClient';
import { useTerminal } from '@/hooks/useTerminal';
import { barsFromCandles, candleTimeframe, markersForTrades } from '@/lib/candles';
import { CANDLE_POLL_MS, CHART_HISTORY_POLL_MS, formatNumber, formatPercentPoints, fractionDigits, profitTone, visibleInterval } from '@/lib/format';
import { latestTradeRange } from '@/lib/trades';
import { candleLimitForTrades } from '@/lib/levels';

const RECENT_CANDLES = 400;
const EXTENDED_CANDLES = 2_500;
const EMPTY_CHART = { bars: [], volume: [] };

export function ChartPage() {
  const terminal = useTerminal();
  const navigate = useNavigate();
  const { tradeId } = useParams();
  const [expandedChart, setExpandedChart] = useState<string | null>(null);
  const tradesReady = !terminal.tradesLoading;
  const trade = terminal.trades.find((item) => String(item.trade_id) === tradeId) ?? null;
  const shouldUseOpenTrade = tradesReady && terminal.trades.length > 0 && !trade;
  const timeframe = candleTimeframe(terminal.config?.timeframe, trade?.timeframe);
  const queryClient = useQueryClient();
  const totalKey = ['bot', terminal.bot.id, 'trade-total'] as const;
  const historyQuery = useQuery({
    queryKey: ['bot', terminal.bot.id, 'chart-trades'],
    queryFn: async () => {
      const known = queryClient.getQueryData<number>(totalKey) ?? null;
      const window = await loadTradeWindow(terminal.client, (total) => latestTradeRange(total, 500), known);
      queryClient.setQueryData(totalKey, window.total);
      return window.trades;
    },
    staleTime: CHART_HISTORY_POLL_MS,
    refetchInterval: visibleInterval(CHART_HISTORY_POLL_MS),
    refetchOnWindowFocus: false,
  });
  const historyPair = useMemo(() => {
    const latest = [...(historyQuery.data ?? [])].sort(
      (a, b) => (b.close_timestamp ?? b.open_timestamp ?? 0) - (a.close_timestamp ?? a.open_timestamp ?? 0),
    )[0];
    return latest?.pair ?? null;
  }, [historyQuery.data]);
  const whitelistQuery = useQuery({
    queryKey: ['bot', terminal.bot.id, 'whitelist'],
    queryFn: () => fetchWhitelist(terminal.client),
    enabled: tradesReady && terminal.trades.length === 0 && !historyQuery.isPending && !historyPair,
  });
  const pair = trade?.pair ?? (!shouldUseOpenTrade ? historyPair ?? whitelistQuery.data?.whitelist?.[0] ?? null : null);
  const pairTrades = useMemo(() => {
    if (!pair) return [];
    const byId = new Map<number, (typeof terminal.trades)[number] | NonNullable<typeof historyQuery.data>[number]>();
    for (const item of historyQuery.data ?? []) {
      if (item.pair === pair) byId.set(item.trade_id, item);
    }
    for (const item of terminal.trades) {
      if (item.pair === pair) byId.set(item.trade_id, item);
    }
    return [...byId.values()];
  }, [historyQuery.data, pair, terminal.trades]);
  const chartKey = JSON.stringify([terminal.bot.id, pair, timeframe]);
  const candleLimit = expandedChart === chartKey ? EXTENDED_CANDLES : RECENT_CANDLES;
  const candleKey = ['bot', terminal.bot.id, 'candles', pair, timeframe] as const;
  const candleQuery = useQuery({
    queryKey: [...candleKey, candleLimit],
    queryFn: () => fetchPairCandles(terminal.client, { pair: pair ?? '', timeframe: timeframe ?? '', limit: candleLimit }),
    enabled: Boolean(pair && timeframe),
    staleTime: CANDLE_POLL_MS,
    refetchInterval: visibleInterval(CANDLE_POLL_MS),
  });
  const recentData = queryClient.getQueryData<typeof candleQuery.data>([...candleKey, RECENT_CANDLES]);
  const candleData = candleQuery.data ?? recentData;
  const chart = useMemo(() => candleData ? barsFromCandles(candleData) : EMPTY_CHART, [candleData]);
  const markers = useMemo(() => markersForTrades(
    pairTrades.map((item) => ({
      trade_id: item.trade_id,
      is_open: item.is_open,
      is_short: item.is_short,
      open_rate: item.open_rate,
      open_timestamp: item.open_timestamp,
      close_rate: 'close_rate' in item ? item.close_rate : undefined,
      close_timestamp: 'close_timestamp' in item ? item.close_timestamp : undefined,
      close_date: 'close_date' in item ? item.close_date : undefined,
    })),
    chart.bars,
  ), [pairTrades, chart.bars]);

  if (shouldUseOpenTrade && terminal.trades[0]) {
    return <Navigate to={`/chart/${terminal.trades[0].trade_id}`} replace />;
  }
  const canExpand = Boolean(timeframe && recentData && candleLimit === RECENT_CANDLES &&
    (recentData.length >= RECENT_CANDLES || candleLimitForTrades(timeframe, pairTrades.map((item) => item.open_timestamp)) > RECENT_CANDLES));
  const resolvingPair = terminal.tradesLoading || historyQuery.isLoading || whitelistQuery.isLoading;
  const priceLines: ChartPriceLine[] = trade
    ? [
        {
          price: trade.open_rate,
          title: '',
          color: trade.is_short ? '#ff5470' : '#3fd68b',
          style: 'dashed',
        },
        { price: trade.stop_loss_abs, title: '止损', color: '#ffd25f', style: 'dashed' },
        ...(trade.liquidation_price
          ? [{ price: trade.liquidation_price, title: '清算', color: '#ff5470', style: 'dotted' as const }]
          : []),
      ]
    : [];
  const percent = trade ? (trade.profit_pct ?? (trade.profit_ratio == null ? null : trade.profit_ratio * 100)) : null;
  const digits = trade?.price_precision ?? 4;

  return (
    <section className="flex h-full min-h-0 flex-col gap-3 overflow-hidden p-3">
      <PageHeader title="图表">
        {canExpand ? (
          <Button variant="outline" size="sm" onClick={() => setExpandedChart(chartKey)}>
            加载更早 K 线
          </Button>
        ) : null}
        {terminal.trades.length > 0 ? (
          <Select value={tradeId ?? ''} onValueChange={(value) => navigate(`/chart/${value}`)}>
            <SelectTrigger className="w-64 font-mono" aria-label="选择持仓">
              <SelectValue placeholder="选择持仓" />
            </SelectTrigger>
            <SelectContent>
              {terminal.trades.map((item) => (
                <SelectItem key={item.trade_id} value={String(item.trade_id)}>
                  {item.pair} #{item.trade_id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </PageHeader>
      {!pair ? (
        <div className="grid flex-1 place-items-center">
          <p className="text-sm text-muted-foreground">
            {resolvingPair ? '正在读取可用交易对…' : '这个策略还没有持仓或历史成交。'}
            {!resolvingPair ? (
              <Link to="/positions" className="mx-1 underline">
                查看持仓
              </Link>
            ) : null}
          </p>
        </div>
      ) : (
        <>
          {trade ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant={trade.is_short ? 'destructive' : 'secondary'}>{trade.is_short ? '空' : '多'}</Badge>
              <span className="font-mono text-muted-foreground">#{trade.trade_id}</span>
              <span className={`font-mono ${profitTone(trade.profit_ratio ?? trade.profit_pct)}`}>{formatPercentPoints(percent)}</span>
              <span className="font-mono text-[#ffd25f]">止损 {formatNumber(trade.stop_loss_abs, digits)}</span>
              <span className="font-mono text-[#ff5470]">清算 {formatNumber(trade.liquidation_price, digits)}</span>
            </div>
          ) : null}
          <div className="min-h-0 flex-1 overflow-hidden">
            {timeframe ? (
              <CandleChart
                key={chartKey}
                pair={pair}
                timeframe={timeframe}
                bars={chart.bars}
                volume={chart.volume}
                markers={markers}
                priceLines={priceLines}
                precision={trade?.price_precision != null ? fractionDigits(trade.price_precision, 4) : undefined}
                loading={candleQuery.isLoading}
                error={errorMessage(candleQuery.error)}
              />
            ) : (
              <p className="p-6 text-sm text-muted-foreground">还没有读到 K 线周期</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
