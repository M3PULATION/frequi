import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { createApiClient } from '@/api/client';
import { fetchHistoricBalance } from '@/api/insights';
import { CompareLineChart } from '@/components/CompareLineChart';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { ListedBot } from '@/hooks/useListedBots';
import { ARCHIVE_STALE_MS, formatPercentPoints, profitTone } from '@/lib/format';
import { cn } from '@/lib/utils';
import { balancePoints, indexedReturn } from '@/lib/wallet';
import type { WalletHistory } from '@/types';

const COLORS = ['#97fce4', '#3fd68b', '#ffd25f', '#ff5470', '#7eb6ff', '#50d2c1'];

function combineHistories(queries: UseQueryResult<WalletHistory>[]) {
  return queries.map(({ data, isLoading }) => ({ data, isLoading }));
}

export function BotComparison({ bots }: { bots: ListedBot[] }) {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const histories = useQueries({
    queries: bots.map((bot) => ({
      queryKey: ['bot', bot.id, 'historic-balance'] as const,
      queryFn: () => fetchHistoricBalance(createApiClient({ getBotId: () => bot.id })),
      enabled: bot.online,
      staleTime: ARCHIVE_STALE_MS,
      refetchOnWindowFocus: false,
    })),
    combine: combineHistories,
  });
  const series = useMemo(() => bots.map((bot, index) => {
    const history = histories[index]?.data;
    const points = history ? indexedReturn(balancePoints(history)) : [];
    return {
      id: bot.id,
      name: bot.name,
      color: COLORS[index % COLORS.length] ?? '#d4d4d4',
      online: bot.online,
      points,
      latest: points.at(-1)?.value ?? null,
    };
  }), [bots, histories]);
  const visibleSeries = useMemo(() => series.filter((item) => !hidden.has(item.id)), [series, hidden]);
  const loading = histories.some((query) => query.isLoading);

  return (
    <Card>
      <CardContent className="pt-4">
        <div className="mb-3 grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-4">
          {series.map((item) => {
            const isHidden = hidden.has(item.id);
            return (
              <Button
                key={item.id}
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={!isHidden}
                disabled={!item.online}
                onClick={() =>
                  setHidden((current) => {
                    const next = new Set(current);
                    if (next.has(item.id)) next.delete(item.id);
                    else next.add(item.id);
                    return next;
                  })
                }
                className={cn('h-8 w-full justify-start px-2 font-normal', isHidden ? 'opacity-40' : 'bg-muted/40')}
              >
                <span
                  className="h-0.5 w-3.5 shrink-0 rounded-full"
                  style={
                    isHidden
                      ? { boxShadow: `inset 0 0 0 1.5px ${item.color}` }
                      : { backgroundColor: item.color }
                  }
                />
                <span className={cn('min-w-0 flex-1 truncate text-left', isHidden && 'line-through')}>{item.name}</span>
                <span className={cn('font-mono text-xs', item.latest == null ? 'text-muted-foreground' : profitTone(item.latest))}>
                  {item.online ? formatPercentPoints(item.latest) : '离线'}
                </span>
              </Button>
            );
          })}
        </div>
        {visibleSeries.length === 0 ? (
          <p className="py-16 text-center text-sm text-muted-foreground">曲线都已隐藏，点上面的名字可以重新显示</p>
        ) : loading && visibleSeries.every((item) => item.points.length === 0) ? (
          <Skeleton className="h-96" />
        ) : (
          <CompareLineChart series={visibleSeries} />
        )}
      </CardContent>
    </Card>
  );
}
