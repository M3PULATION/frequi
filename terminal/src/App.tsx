import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, useEffect, useState } from 'react';
import { BrowserRouter, matchPath, Navigate, Route, Routes, useLocation } from 'react-router';

import { AppShell } from '@/components/AppShell';
import { TooltipProvider } from '@/components/ui/tooltip';
import { TerminalProvider } from '@/hooks/useTerminal';
import { BotsPage } from '@/pages/BotsPage';
import { useListedBots } from '@/hooks/useListedBots';
import { documentTitle } from '@/lib/title';
import { useSession } from '@/stores/session';

const BalancePage = lazy(() => import('@/pages/BalancePage').then((module) => ({ default: module.BalancePage })));
const ChartPage = lazy(() => import('@/pages/ChartPage').then((module) => ({ default: module.ChartPage })));
const HistoryPage = lazy(() => import('@/pages/HistoryPage').then((module) => ({ default: module.HistoryPage })));
const LogsPage = lazy(() => import('@/pages/LogsPage').then((module) => ({ default: module.LogsPage })));
const PairsPage = lazy(() => import('@/pages/PairsPage').then((module) => ({ default: module.PairsPage })));
const PositionsPage = lazy(() => import('@/pages/PositionsPage').then((module) => ({ default: module.PositionsPage })));
const ProfitPage = lazy(() => import('@/pages/ProfitPage').then((module) => ({ default: module.ProfitPage })));
const SystemPage = lazy(() => import('@/pages/SystemPage').then((module) => ({ default: module.SystemPage })));

function useHydratedSession() {
  const [hydrated, setHydrated] = useState(() => useSession.persist.hasHydrated());
  useEffect(() => {
    if (useSession.persist.hasHydrated()) {
      setHydrated(true);
      return;
    }
    return useSession.persist.onFinishHydration(() => setHydrated(true));
  }, []);
  return hydrated;
}

function useSelectedListedBot() {
  const hydrated = useHydratedSession();
  const selectedId = useSession((state) => state.selectedId);
  const selectBot = useSession((state) => state.selectBot);
  const catalog = useListedBots();
  const bot = catalog.data?.find((item) => item.id === selectedId) ?? null;
  const fallback = catalog.data?.find((item) => item.online) ?? catalog.data?.[0] ?? null;
  useEffect(() => {
    if (!hydrated || bot || !fallback) return;
    selectBot(fallback.id);
  }, [hydrated, bot, fallback, selectBot]);
  return { catalog, hydrated, bot: hydrated ? (bot ?? fallback) : null };
}

function AppLayout() {
  const { catalog, hydrated, bot } = useSelectedListedBot();
  const location = useLocation();
  useEffect(() => {
    if (!bot) document.title = documentTitle('/bots');
  }, [bot]);
  if (!hydrated || catalog.isLoading) return <p className="p-6 text-sm text-muted-foreground">正在读取实盘列表…</p>;
  if (!bot) {
    if (location.pathname !== '/bots') return <Navigate to="/bots" replace />;
    return <BotsPage />;
  }
  const trackTrades = Boolean(matchPath('/positions', location.pathname) || matchPath('/chart/*', location.pathname));
  return (
    <TerminalProvider trackTrades={trackTrades}>
      <AppShell />
    </TerminalProvider>
  );
}

export function App() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            staleTime: 15_000,
            refetchOnWindowFocus: true,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Navigate to="/bots" replace />} />
            <Route path="/login" element={<Navigate to="/bots" replace />} />
            <Route element={<AppLayout />}>
              <Route path="bots" element={<BotsPage />} />
              <Route path="positions" element={<PositionsPage />} />
              <Route path="history" element={<HistoryPage />} />
              <Route path="chart" element={<ChartPage />} />
              <Route path="chart/:tradeId" element={<ChartPage />} />
              <Route path="profit" element={<ProfitPage />} />
              <Route path="balance" element={<BalancePage />} />
              <Route path="pairs" element={<PairsPage />} />
              <Route path="logs" element={<LogsPage />} />
              <Route path="system" element={<SystemPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/bots" replace />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
