import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CalendarClock,
  ClipboardList,
  Columns2,
  Compass,
  Hammer,
  KeyRound,
  Lamp,
  Languages,
  Plus,
  Settings,
  Radio,
  Sparkles,
  Users,
  Webhook,
  type LucideIcon,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '../i18n';
import { useTour } from '../tour/TourProvider';
import type { KoboRoute } from './usePathnameRoute';
import { useWorkshop, type WorkspaceView } from './WorkshopContext';

const VIEW_OPTIONS: { id: WorkspaceView; icon: LucideIcon; labelKey: string }[] = [
  { id: 'split', icon: Columns2, labelKey: 'header.views.split' },
  { id: 'stage', icon: Sparkles, labelKey: 'header.views.stage' },
];

const NAV_ITEMS: { route: KoboRoute; icon: LucideIcon; labelKey: string }[] = [
  { route: '/', icon: Hammer, labelKey: 'header.nav.workshop' },
  { route: '/tasks', icon: ClipboardList, labelKey: 'header.nav.tasks' },
  { route: '/atelier', icon: Sparkles, labelKey: 'header.nav.atelier' },
];

function WorkspaceHeaderRoot({ children }: { children: ReactNode }) {
  return (
    <header className="border-b border-stone-800 bg-stone-900 px-3 py-3 sm:px-6 sm:py-4">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between">
        {children}
      </div>
    </header>
  );
}

function WorkspaceHeaderTopBar({ children }: { children: ReactNode }) {
  return <div className="flex items-center justify-between gap-2">{children}</div>;
}

function WorkspaceHeaderBrand() {
  const { t } = useTranslation();
  const {
    state: { activeProject },
  } = useWorkshop();

  return (
    <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
      <img
        src="/kobo-logo.svg"
        alt=""
        aria-hidden="true"
        className="h-9 w-9 shrink-0 rounded-lg border border-amber-500/40 shadow-md sm:h-10 sm:w-10"
      />
      <div className="min-w-0">
        <h1 className="text-base font-bold tracking-tight text-amber-100 sm:text-lg">
          {t('header.brand')}{' '}
          <span lang="ja" className="font-normal text-amber-400/80">
            {t('header.brandKanji')}
          </span>
        </h1>
        <p className="truncate text-xs text-stone-400">
          {activeProject ? activeProject.name : t('header.loadingWorkshop')}
        </p>
      </div>
    </div>
  );
}

function WorkspaceHeaderCredential() {
  const { t } = useTranslation();
  const {
    state: { credentialKind },
    actions: { setCredential },
  } = useWorkshop();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'admin' | 'viewer'>(credentialKind ?? 'admin');
  const [token, setToken] = useState('');
  const label =
    credentialKind === 'admin'
      ? t('header.credential.admin')
      : credentialKind === 'viewer'
        ? t('header.credential.viewer')
        : t('header.credential.none');
  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        title={label}
        onClick={() => {
          setKind(credentialKind ?? 'admin');
          setOpen((prev) => !prev);
        }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800 sm:px-3 sm:py-2 sm:text-sm"
      >
        <KeyRound className="h-4 w-4 text-amber-400" aria-hidden="true" />
        {t('header.credential.button')}
        {credentialKind ? <span className="text-amber-300">· {credentialKind}</span> : null}
      </button>
      {open ? (
        <form
          className="absolute right-0 z-40 mt-2 w-72 space-y-2 rounded-lg border border-stone-700 bg-stone-900 p-3 shadow-xl"
          onSubmit={(e) => {
            e.preventDefault();
            void setCredential(token, kind).then(() => {
              setToken('');
              setOpen(false);
            });
          }}
        >
          <p className="text-[11px] text-stone-400">{label}</p>
          <label className="block text-xs text-stone-300">
            {t('header.credential.tokenLabel')}
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as 'admin' | 'viewer')}
              className="mt-1 w-full rounded border border-stone-700 bg-stone-950 px-2 py-1.5 text-xs text-stone-100"
            >
              <option value="admin">{t('header.credential.admin')}</option>
              <option value="viewer">{t('header.credential.viewer')}</option>
            </select>
          </label>
          <input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            aria-label={t('header.credential.tokenLabel')}
            className="w-full rounded border border-stone-700 bg-stone-950 px-2 py-1.5 text-xs text-stone-100"
          />
          <p className="text-[11px] text-stone-500">{t('header.credential.hint')}</p>
          <div className="flex justify-end gap-2">
            {credentialKind ? (
              <button
                type="button"
                onClick={() => void setCredential(null, kind).then(() => setOpen(false))}
                className="rounded border border-stone-700 px-2.5 py-1 text-xs text-stone-200 hover:bg-stone-800"
              >
                {t('header.credential.clear')}
              </button>
            ) : null}
            <button
              type="submit"
              disabled={!token.trim()}
              className="rounded bg-amber-600 px-2.5 py-1 text-xs font-medium text-stone-950 hover:bg-amber-500 disabled:opacity-40"
            >
              {t('header.credential.save')}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

function WorkspaceHeaderTourTrigger() {
  const { t } = useTranslation();
  const { openLauncher } = useTour();

  return (
    <button
      type="button"
      onClick={openLauncher}
      aria-label={t('header.tourAria')}
      title={t('header.tourAria')}
      data-tour-id="tour-trigger"
      className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/60 hover:bg-stone-800 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-300 sm:px-3 sm:py-2 sm:text-sm"
    >
      <Compass className="h-4 w-4 text-amber-400" aria-hidden="true" />
      <span className="hidden sm:inline">{t('header.tour')}</span>
    </button>
  );
}

function WorkspaceHeaderPrimaryActions({ onOpenAtelier }: { onOpenAtelier?: () => void } = {}) {
  const { t } = useTranslation();
  const {
    state: { streamStatus },
    actions: { openModal, reconnectStream },
  } = useWorkshop();

  const statusText =
    streamStatus === 'connected' ? t('header.streamConnected') : t('header.streamReconnecting');

  return (
    <div className="flex items-center gap-2">
      {streamStatus === 'connected' ? (
        <span
          role="status"
          aria-label={t('header.streamStatusAria', { status: statusText })}
          className="inline-flex items-center gap-1 rounded-full border border-emerald-700/60 bg-emerald-950/60 px-2 py-1 text-[11px] font-medium text-emerald-300 sm:px-2.5 sm:text-xs"
        >
          <Radio className="h-3 w-3" aria-hidden="true" />
          {statusText}
        </span>
      ) : (
        <button
          type="button"
          onClick={reconnectStream}
          title={t('header.streamReconnectNow')}
          aria-label={t('header.streamReconnectNow')}
          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-amber-600/70 bg-amber-950/60 px-2 py-1 text-[11px] font-medium text-amber-300 transition hover:bg-amber-900/70 focus-visible:outline-2 focus-visible:outline-amber-300 sm:px-2.5 sm:text-xs"
        >
          <span className="inline-flex animate-pulse">
            <Radio className="h-3 w-3" aria-hidden="true" />
          </span>
          <span role="status">{statusText}</span>
        </button>
      )}
      {onOpenAtelier && (
        <button
          type="button"
          onClick={onOpenAtelier}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-600/70 bg-amber-950/60 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/60 focus-visible:outline-2 focus-visible:outline-amber-300 sm:px-3 sm:py-2 sm:text-sm"
        >
          <Sparkles className="h-4 w-4 text-amber-400" aria-hidden="true" />
          {t('header.atelier')}
        </button>
      )}
      <WorkspaceHeaderCredential />
      <WorkspaceHeaderTourTrigger />
      <button
        type="button"
        data-tour-id="new-task"
        onClick={() => openModal('createTask')}
        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-stone-950 hover:bg-amber-500 focus-visible:outline-2 focus-visible:outline-amber-300 sm:px-3.5 sm:py-2 sm:text-sm"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        {t('header.newTask')}
      </button>
    </div>
  );
}

function WorkspaceHeaderControls({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 sm:gap-3">{children}</div>;
}

function WorkspaceHeaderViewSwitcher() {
  const { t } = useTranslation();
  const {
    state: { viewMode },
    actions: { setViewMode },
  } = useWorkshop();

  return (
    <div
      role="group"
      aria-label={t('header.workspaceViewAria')}
      className="mobile-bottom-dock fixed inset-x-0 bottom-0 z-30 flex justify-around border-t border-stone-800 bg-stone-950/95 pt-1.5 text-xs backdrop-blur md:static md:z-auto md:inline-flex md:justify-start md:rounded-lg md:border md:border-stone-700 md:bg-stone-950 md:p-0.5 md:backdrop-blur-none"
    >
      {VIEW_OPTIONS.map(({ id, icon: Icon, labelKey }) => {
        const active = viewMode === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            onClick={() => setViewMode(id)}
            className={`inline-flex flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-2 py-1.5 md:flex-none md:flex-row md:gap-1 md:px-2.5 md:py-1 ${
              active
                ? 'bg-amber-600 font-semibold text-stone-950'
                : 'text-stone-300 hover:text-white'
            }`}
          >
            <Icon className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
            <span>{t(labelKey)}</span>
          </button>
        );
      })}
    </div>
  );
}

function WorkspaceHeaderProjectSwitcher() {
  const { t } = useTranslation();
  const {
    state: { projects, activeProjectId },
    actions: { selectProject, openModal },
  } = useWorkshop();

  return (
    <div className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto md:flex-none md:gap-2">
      <label htmlFor="active-project-select" className="visually-hidden">
        {t('header.activeProjectLabel')}
      </label>
      <select
        id="active-project-select"
        value={activeProjectId}
        onChange={(e) => void selectProject(e.target.value)}
        className="min-w-0 flex-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-400 sm:text-sm md:flex-none md:px-3"
      >
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => openModal('createProject')}
        className="shrink-0 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs text-stone-300 hover:bg-stone-800"
      >
        {t('header.addProject')}
      </button>
    </div>
  );
}

function WorkspaceHeaderLanguageSwitcher() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';

  return (
    <div className="flex items-center gap-1">
      <Languages className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
      <label htmlFor="language-select" className="visually-hidden">
        {t('header.languageLabel')}
      </label>
      <select
        id="language-select"
        value={locale}
        onChange={(e) => void i18n.changeLanguage(e.target.value)}
        className="rounded-lg border border-stone-700 bg-stone-950 px-2 py-1.5 text-xs text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-400 sm:px-2.5 sm:text-sm"
      >
        {SUPPORTED_LANGUAGES.map((langOpt) => (
          <option key={langOpt.code} value={langOpt.code} lang={langOpt.code}>
            {langOpt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function WorkspaceHeaderModalTriggers() {
  const { t } = useTranslation();
  const {
    state: { artisans, tasks, awaitingReviewCount, activeProject, credentialKind },
    actions: { openModal, openReviewQueue },
    meta: { capabilities },
  } = useWorkshop();
  const { unroutableCount, overBudgetCount, totalCost, totalTokens } = useMemo(() => {
    let unroutable = 0;
    let overBudget = 0;
    let cost = 0;
    let tokens = 0;
    for (const task of tasks) {
      if (task.status === 'ready' && task.unroutableNotifiedAt) unroutable += 1;
      if (
        task.budgetUsd !== null &&
        task.budgetUsd !== undefined &&
        (task.usageTotals?.totalCostUsd ?? 0) >= task.budgetUsd
      ) {
        overBudget += 1;
      }
      cost += task.usageTotals?.totalCostUsd ?? 0;
      tokens +=
        (task.usageTotals?.totalInputTokens ?? 0) + (task.usageTotals?.totalOutputTokens ?? 0);
    }
    return {
      unroutableCount: unroutable,
      overBudgetCount: overBudget,
      totalCost: cost,
      totalTokens: tokens,
    };
  }, [tasks]);

  return (
    <>
      {awaitingReviewCount > 0 && (
        <button
          type="button"
          onClick={openReviewQueue}
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/80 bg-amber-950/70 px-2.5 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-900/70 focus-visible:outline-2 focus-visible:outline-amber-300"
        >
          <Lamp className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
          {t('review.queue.pill', { count: awaitingReviewCount })}
        </button>
      )}
      {unroutableCount > 0 && (
        <a
          href="/tasks?filter=unroutable"
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-600/70 bg-amber-950/60 px-2.5 py-1.5 text-xs font-medium text-amber-200"
        >
          {t('task.routing.unroutableCount', { count: unroutableCount })}
        </a>
      )}
      {overBudgetCount > 0 && (
        <button
          type="button"
          onClick={() => openModal('telemetry')}
          className="inline-flex items-center gap-1.5 rounded-full border border-rose-700/70 bg-rose-950/60 px-2.5 py-1.5 text-xs font-medium text-rose-200"
        >
          {t('task.budget.overCount', { count: overBudgetCount })}
        </button>
      )}
      <button
        type="button"
        onClick={() => openModal('telemetry')}
        className="inline-flex items-center gap-1.5 rounded-full border border-stone-700 bg-stone-950 px-2.5 py-1.5 font-mono text-xs text-stone-200 hover:bg-stone-800"
      >
        ${totalCost.toFixed(2)} · {Math.round(totalTokens / 1000)}k tok
      </button>
      {activeProject && credentialKind !== 'viewer' && (
        <button
          type="button"
          onClick={() => openModal('schedules')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs text-stone-200 hover:bg-stone-800 sm:px-3 sm:py-2 sm:text-sm"
        >
          <CalendarClock className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <span>{t('header.schedules')}</span>
        </button>
      )}
      {activeProject && capabilities.canUpdateProject && (
        <button
          type="button"
          onClick={() => openModal('projectSettings')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs text-stone-200 hover:bg-stone-800 sm:px-3 sm:py-2 sm:text-sm"
        >
          <Settings className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <span>{t('header.projectSettings')}</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => openModal('webhooks')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs text-stone-200 hover:bg-stone-800 sm:px-3 sm:py-2 sm:text-sm"
      >
        <Webhook className="h-4 w-4 text-amber-400" aria-hidden="true" />
        <span>{t('header.webhooks')}</span>
      </button>
      <button
        type="button"
        data-tour-id="artisans-trigger"
        onClick={() => openModal('artisans')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs text-stone-200 hover:bg-stone-800 sm:px-3 sm:py-2 sm:text-sm"
      >
        <Users className="h-4 w-4 text-amber-400" aria-hidden="true" />
        <span>{t('header.artisans', { count: artisans.length })}</span>
      </button>
    </>
  );
}

function WorkspaceHeaderNav({
  currentRoute,
  onNavigate,
}: {
  currentRoute: KoboRoute;
  onNavigate: (route: KoboRoute) => void;
}) {
  const { t } = useTranslation();

  return (
    <nav
      aria-label={t('header.navAria')}
      className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 p-0.5 text-xs sm:text-sm"
    >
      {NAV_ITEMS.map(({ route, icon: Icon, labelKey }) => {
        const active = currentRoute === route;
        return (
          <a
            key={route}
            href={route}
            aria-current={active ? 'page' : undefined}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onNavigate(route);
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
              active
                ? 'bg-amber-600 font-semibold text-stone-950'
                : 'text-stone-300 hover:bg-stone-800/80 hover:text-white'
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t(labelKey)}</span>
          </a>
        );
      })}
    </nav>
  );
}

export const WorkspaceHeader = {
  Root: WorkspaceHeaderRoot,
  TopBar: WorkspaceHeaderTopBar,
  Brand: WorkspaceHeaderBrand,
  Nav: WorkspaceHeaderNav,
  PrimaryActions: WorkspaceHeaderPrimaryActions,
  Controls: WorkspaceHeaderControls,
  ViewSwitcher: WorkspaceHeaderViewSwitcher,
  ProjectSwitcher: WorkspaceHeaderProjectSwitcher,
  LanguageSwitcher: WorkspaceHeaderLanguageSwitcher,
  ModalTriggers: WorkspaceHeaderModalTriggers,
  TourTrigger: WorkspaceHeaderTourTrigger,
};
