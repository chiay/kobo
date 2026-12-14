import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectTaskGraphResponse, TaskGraphNode } from '@kobo/shared';
import { Maximize, Minus, Plus } from 'lucide-react';
import { getWorkshopErrorMessage } from '../api/transport';
import { useWorkshop } from '../workspace/WorkshopContext';

const COL_WIDTH = 260;
const ROW_HEIGHT = 96;
const NODE_WIDTH = 220;
const NODE_HEIGHT = 64;
const PADDING = 24;
/**
 * Render cap: the API already caps the graph at 2000 nodes, but laying
 * out thousands of SVG nodes/edges janks pan/zoom. Render the first
 * 500 (API order) and say so; the DAG filters narrow further.
 */
const MAX_RENDERED_NODES = 500;
const CRITICAL_COLOR = '#f59e0b';
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 2.5;
/** SSE refetch debounce, with a max wait so a busy Project (events
 * closer than the debounce) still refreshes instead of starving. */
const REFETCH_DEBOUNCE_MS = 400;
const REFETCH_MAX_WAIT_MS = 2000;

interface Transform {
  x: number;
  y: number;
  k: number;
}

const IDENTITY: Transform = { x: 0, y: 0, k: 1 };

const NODE_TEXT_X = 10;
/** Text must end this far from the node's right edge. */
const NODE_TEXT_MAX_WIDTH = NODE_WIDTH - NODE_TEXT_X * 2;

/**
 * Conservative rendered-width estimate (in px) for SVG node text.
 * SVG text neither wraps nor ellipsizes on its own, so a fixed
 * character cap overflows on wide glyphs (and the old single meta
 * line — status · priority · Critical path · Blocked — overflowed
 * the 220px node outright). Wide (CJK) glyphs count a full em,
 * narrow punctuation a third; the estimate deliberately runs a
 * little wide so fitted text keeps clear of the node edge in any
 * locale. A per-node clipPath backstops any underestimate.
 */
function charWidthEm(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (code >= 0x1100 && (code <= 0x115f || code >= 0x2e80)) return 1;
  if ("iljtf.,:;|' ".includes(char)) return 0.34;
  if ('mwMW'.includes(char)) return 0.92;
  if (char >= 'A' && char <= 'Z') return 0.7;
  if (char >= '0' && char <= '9') return 0.62;
  if (char === '…') return 0.9;
  return 0.58;
}

export function estimateNodeTextWidth(text: string, fontSize: number, semibold = false): number {
  let width = 0;
  for (const char of text) {
    width += charWidthEm(char) * fontSize;
  }
  return semibold ? width * 1.05 : width;
}

/** Ellipsize `text` until its estimated width fits the node (O(L)). */
export function fitNodeText(
  text: string,
  fontSize: number,
  semibold = false,
  maxWidth = NODE_TEXT_MAX_WIDTH,
): string {
  const chars = Array.from(text);
  const scale = fontSize * (semibold ? 1.05 : 1);
  const cumWidths = new Array<number>(chars.length + 1);
  cumWidths[0] = 0;
  for (let i = 0; i < chars.length; i += 1) {
    cumWidths[i + 1] = cumWidths[i] + charWidthEm(chars[i]) * scale;
  }
  if (cumWidths[chars.length] <= maxWidth) return text;
  const ellipsisWidth = 0.9 * scale;
  let end = chars.length;
  while (end > 0) {
    let trimmed = end;
    while (trimmed > 0 && /\s/.test(chars[trimmed - 1])) {
      trimmed -= 1;
    }
    if (cumWidths[trimmed] + ellipsisWidth <= maxWidth) {
      return `${chars.slice(0, trimmed).join('')}…`;
    }
    end -= 1;
  }
  return '…';
}

function formatTransform(t: Transform): string {
  return `translate(${t.x.toFixed(1)} ${t.y.toFixed(1)}) scale(${t.k.toFixed(4)})`;
}

/**
 * Pure-SVG dependency DAG for the active Project: depth columns,
 * cubic Bézier blockedBy edges with arrowheads, critical path in
 * amber. Pan by dragging (or arrow keys), zoom by wheel / buttons /
 * + − keys, click (or Enter on) a node to open the Task Inspector.
 * Refetches (debounced) on task SSE events; viewer snapshots refresh
 * via the Retry/manual path only, as viewers have no stream.
 */
export function TaskDagView({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { actions } = useWorkshop();
  // Context actions change identity on task updates; route through a
  // ref so `load` stays stable and SSE bursts don't reset the graph.
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const { openTask } = actions;
  const [graph, setGraph] = useState<ProjectTaskGraphResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [hideCompleted, setHideCompleted] = useState(false);
  const transformRef = useRef<Transform>(IDENTITY);
  const viewportGroupRef = useRef<SVGGElement | null>(null);
  const clipIdBase = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const sharedClipId = `${clipIdBase}-node-clip`;
  const requestSeqRef = useRef(0);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origin: Transform;
  } | null>(null);
  const movedRef = useRef(false);

  // `t` changes identity on language switch; keep it out of `load`'s
  // identity so switching language does not reset/refetch the graph.
  const tRef = useRef(t);
  tRef.current = t;
  const load = useCallback(async () => {
    if (!projectId) return;
    const seq = ++requestSeqRef.current;
    try {
      const loaded = await actionsRef.current.fetchProjectGraph(projectId);
      if (seq !== requestSeqRef.current) return;
      setGraph(loaded);
      setError(null);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      // Keep any already-rendered graph; the error renders as a
      // refresh notice above it instead of replacing it.
      setError(getWorkshopErrorMessage(err, tRef.current('dag.loadError')));
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [projectId]);

  const syncViewportTransform = useCallback((t: Transform) => {
    transformRef.current = t;
    viewportGroupRef.current?.setAttribute('transform', formatTransform(t));
  }, []);

  useEffect(() => {
    setLoading(true);
    setGraph(null);
    syncViewportTransform(IDENTITY);
    void load();
  }, [load, syncViewportTransform]);

  // Refresh on task lifecycle events (debounced: instantiation and
  // schedule firings emit bursts).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pendingSince: number | null = null;
    const unsubscribe = actionsRef.current.subscribeWorkshopEvents((envelope) => {
      if (!envelope.type.startsWith('task.') && envelope.type !== 'schedule.triggered') return;
      // Other Projects' events do not change this graph.
      if (envelope.projectId && envelope.projectId !== projectId) return;
      const now = Date.now();
      if (pendingSince === null) pendingSince = now;
      if (timer) clearTimeout(timer);
      const wait = Math.min(
        REFETCH_DEBOUNCE_MS,
        Math.max(0, pendingSince + REFETCH_MAX_WAIT_MS - now),
      );
      timer = setTimeout(() => {
        timer = null;
        pendingSince = null;
        void load();
      }, wait);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [load, projectId]);

  const { renderedNodes, renderedEdges, filteredCount, height, width, positions } = useMemo(() => {
    const all = graph?.nodes ?? [];
    const filtered = all.filter((node) => {
      if (criticalOnly && !node.isCriticalPath) return false;
      if (hideCompleted && node.status === 'completed') return false;
      return true;
    });
    const rendered = filtered.slice(0, MAX_RENDERED_NODES);
    const renderedIds = new Set(rendered.map((node) => node.id));
    const edges = (graph?.edges ?? []).filter(
      (edge) => renderedIds.has(edge.fromTaskId) && renderedIds.has(edge.toTaskId),
    );
    // Depth columns; preserve API order within a column.
    const rowsByDepth = new Map<number, number>();
    const pos = new Map<string, { x: number; y: number }>();
    let maxRows = 0;
    let maxDepth = 0;
    for (const node of rendered) {
      const row = rowsByDepth.get(node.depth) ?? 0;
      rowsByDepth.set(node.depth, row + 1);
      maxRows = Math.max(maxRows, row + 1);
      maxDepth = Math.max(maxDepth, node.depth);
      pos.set(node.id, {
        x: PADDING + node.depth * COL_WIDTH,
        y: PADDING + row * ROW_HEIGHT,
      });
    }
    return {
      renderedNodes: rendered,
      renderedEdges: edges,
      filteredCount: filtered.length,
      height: PADDING * 2 + Math.max(1, maxRows) * ROW_HEIGHT,
      width: PADDING * 2 + maxDepth * COL_WIDTH + NODE_WIDTH,
      positions: pos,
    };
  }, [graph, criticalOnly, hideCompleted]);

  // Bounded pan/zoom: at least a sliver of the graph always stays in
  // the viewport, so the view cannot be lost off-canvas.
  const contentSizeRef = useRef({ width, height });
  contentSizeRef.current = { width, height };
  const clampTransform = useCallback((next: Transform): Transform => {
    const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next.k));
    const viewportWidth = svgRef.current?.clientWidth || 800;
    const viewportHeight = Math.min(contentSizeRef.current.height, 640);
    const margin = 80;
    const clampAxis = (value: number, content: number, viewport: number) =>
      Math.min(viewport - margin, Math.max(margin - content * k, value));
    return {
      k,
      x: clampAxis(next.x, contentSizeRef.current.width, viewportWidth),
      y: clampAxis(next.y, contentSizeRef.current.height, viewportHeight),
    };
  }, []);
  const applyTransform = useCallback(
    (next: Transform | ((prev: Transform) => Transform)) => {
      const clamped = clampTransform(
        typeof next === 'function' ? next(transformRef.current) : next,
      );
      syncViewportTransform(clamped);
    },
    [clampTransform, syncViewportTransform],
  );
  const fitToView = useCallback(() => {
    const viewportWidth = svgRef.current?.clientWidth || 800;
    const viewportHeight = Math.min(contentSizeRef.current.height, 640);
    const { width: contentWidth, height: contentHeight } = contentSizeRef.current;
    const k = Math.min(
      1,
      Math.max(MIN_ZOOM, Math.min(viewportWidth / contentWidth, viewportHeight / contentHeight)),
    );
    // Center when it fits; align to the start when the zoom floor
    // still leaves it larger than the viewport.
    const align = (content: number, viewport: number) =>
      content * k <= viewport ? (viewport - content * k) / 2 : 0;
    applyTransform({
      k,
      x: align(contentWidth, viewportWidth),
      y: align(contentHeight, viewportHeight),
    });
  }, [applyTransform]);

  const zoomBy = useCallback(
    (factor: number, center?: { x: number; y: number }) => {
      applyTransform((prev) => {
        const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, prev.k * factor));
        if (!center) return { ...prev, k };
        // Keep the graph point under the cursor fixed while zooming.
        const ratio = k / prev.k;
        return {
          k,
          x: center.x - (center.x - prev.x) * ratio,
          y: center.y - (center.y - prev.y) * ratio,
        };
      });
    },
    [applyTransform],
  );

  const hasCanvas = Boolean(graph && renderedNodes.length > 0);

  // Wheel zoom needs a non-passive listener to preventDefault.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !hasCanvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomBy(event.deltaY < 0 ? 1.1 : 1 / 1.1, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [zoomBy, hasCanvas]);

  const preparedNodes = useMemo(() => {
    const unassigned = t('common.unassigned');
    const criticalLabel = t('dag.criticalPath');
    const blockedLabel = t('dag.blocked');
    return renderedNodes.map((node) => {
      const pos = positions.get(node.id) ?? { x: PADDING, y: PADDING };
      const statusLabel = t(`status.${node.status}`);
      // Two meta lines: status · priority, then flags · assignee.
      const metaLine = `${statusLabel} · ${t(`priority.${node.priority}`)}`;
      const detailLine = [
        ...(node.isCriticalPath ? [criticalLabel] : []),
        ...(node.isBlocked ? [blockedLabel] : []),
        node.assigneeId ?? unassigned,
      ].join(' · ');
      return {
        node,
        pos,
        ariaLabel: t('dag.nodeAria', { title: node.title, status: statusLabel }),
        tooltip: `${node.title}\n${metaLine} · ${detailLine}`,
        fittedTitle: fitNodeText(node.title, 13, true),
        fittedMeta: fitNodeText(metaLine, 11),
        fittedDetail: fitNodeText(detailLine, 10),
      };
    });
  }, [renderedNodes, positions, t]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const step = 48;
    switch (event.key) {
      case 'ArrowLeft':
        applyTransform((prev) => ({ ...prev, x: prev.x + step }));
        break;
      case 'ArrowRight':
        applyTransform((prev) => ({ ...prev, x: prev.x - step }));
        break;
      case 'ArrowUp':
        applyTransform((prev) => ({ ...prev, y: prev.y + step }));
        break;
      case 'ArrowDown':
        applyTransform((prev) => ({ ...prev, y: prev.y - step }));
        break;
      case '+':
      case '=':
        zoomBy(1.2);
        break;
      case '-':
      case '_':
        zoomBy(1 / 1.2);
        break;
      case '0':
        fitToView();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const nodeFill = (node: TaskGraphNode) =>
    node.status === 'completed' ? '#1c1917' : node.isCriticalPath ? '#451a03' : '#292524';

  const toggleClass = (active: boolean) =>
    `rounded-full border px-3 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-amber-400 ${
      active
        ? 'border-amber-500 bg-amber-600 text-stone-950'
        : 'border-stone-700 bg-stone-950 text-stone-300 hover:text-white'
    }`;

  return (
    <section
      aria-label={t('dag.ariaLabel')}
      className="space-y-3 rounded-xl border border-stone-800 bg-stone-900/60 px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={criticalOnly}
          onClick={() => setCriticalOnly((v) => !v)}
          className={toggleClass(criticalOnly)}
        >
          {t('dag.criticalPathOnly')}
        </button>
        <button
          type="button"
          aria-pressed={hideCompleted}
          onClick={() => setHideCompleted((v) => !v)}
          className={toggleClass(hideCompleted)}
        >
          {t('dag.hideCompleted')}
        </button>
        {graph ? (
          <span className="rounded-full border border-stone-700 bg-stone-950 px-2.5 py-1 font-mono text-xs text-stone-300">
            {t('dag.blockedChains', { count: graph.blockedChainCount })}
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            aria-label={t('dag.zoomOut')}
            onClick={() => zoomBy(1 / 1.2)}
            className="rounded-lg border border-stone-700 bg-stone-950 p-1.5 text-stone-200 hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={t('dag.zoomIn')}
            onClick={() => zoomBy(1.2)}
            className="rounded-lg border border-stone-700 bg-stone-950 p-1.5 text-stone-200 hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={fitToView}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-200 hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            <Maximize className="h-3.5 w-3.5" aria-hidden="true" />
            {t('dag.fitView')}
          </button>
        </div>
      </div>

      {graph?.truncated ? (
        <p role="status" className="text-xs text-amber-300">
          {t('dag.truncated', { shown: graph.nodes.length, total: graph.nodesTotal })}
        </p>
      ) : null}
      {filteredCount > renderedNodes.length ? (
        <p role="status" className="text-xs text-amber-300">
          {t('dag.renderCapped', { shown: renderedNodes.length, total: filteredCount })}
        </p>
      ) : null}

      {error && graph ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-800/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
        >
          <span>{t('dag.refreshError')}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded border border-amber-700 px-2.5 py-1 text-xs hover:bg-amber-900/60"
          >
            {t('dag.retry')}
          </button>
        </div>
      ) : null}

      {loading && !graph ? (
        <p role="status" className="py-8 text-center text-sm text-stone-400">
          {t('dag.loading')}
        </p>
      ) : error && !graph ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-rose-800/80 bg-rose-950/40 px-3 py-2 text-sm text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded border border-rose-700 px-2.5 py-1 text-xs hover:bg-rose-900/60"
          >
            {t('dag.retry')}
          </button>
        </div>
      ) : !graph || graph.nodes.length === 0 ? (
        <p role="status" className="py-8 text-center text-sm text-stone-400">
          {t('dag.empty')}
        </p>
      ) : renderedNodes.length === 0 ? (
        <p role="status" className="py-8 text-center text-sm text-stone-400">
          {t('dag.filteredEmpty')}
        </p>
      ) : (
        <>
          <div
            tabIndex={0}
            role="group"
            aria-label={t('dag.ariaLabel')}
            onKeyDown={handleKeyDown}
            className="max-h-[70dvh] overflow-hidden rounded-lg border border-stone-800 bg-stone-950 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            <svg
              ref={svgRef}
              width="100%"
              height={Math.min(height, 640)}
              className="block cursor-grab touch-none select-none active:cursor-grabbing"
              onPointerDown={(event) => {
                // No pinch zoom: a second pointer must not hijack
                // (and jump) the in-progress pan.
                if (dragRef.current) return;
                dragRef.current = {
                  pointerId: event.pointerId,
                  startX: event.clientX,
                  startY: event.clientY,
                  origin: transformRef.current,
                };
                movedRef.current = false;
                (event.target as Element).setPointerCapture?.(event.pointerId);
              }}
              onPointerMove={(event) => {
                const drag = dragRef.current;
                if (!drag || drag.pointerId !== event.pointerId) return;
                const dx = event.clientX - drag.startX;
                const dy = event.clientY - drag.startY;
                if (Math.abs(dx) + Math.abs(dy) > 4) movedRef.current = true;
                applyTransform({ ...drag.origin, x: drag.origin.x + dx, y: drag.origin.y + dy });
              }}
              onPointerUp={(event) => {
                if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
              }}
              onPointerCancel={(event) => {
                if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
              }}
            >
              <defs>
                <marker
                  id="dag-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#a8a29e" />
                </marker>
                <marker
                  id="dag-arrow-critical"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" fill={CRITICAL_COLOR} />
                </marker>
                <clipPath id={sharedClipId}>
                  <rect width={NODE_WIDTH - 4} height={NODE_HEIGHT} rx={8} />
                </clipPath>
              </defs>
              <g ref={viewportGroupRef} transform={formatTransform(transformRef.current)}>
                {renderedEdges.map((edge) => {
                  const from = positions.get(edge.fromTaskId);
                  const to = positions.get(edge.toTaskId);
                  if (!from || !to) return null;
                  const x1 = from.x + NODE_WIDTH;
                  const y1 = from.y + NODE_HEIGHT / 2;
                  const x2 = to.x;
                  const y2 = to.y + NODE_HEIGHT / 2;
                  const bend = Math.max(40, Math.abs(x2 - x1) / 2);
                  return (
                    <path
                      key={`${edge.fromTaskId}->${edge.toTaskId}`}
                      d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke={edge.isCriticalPath ? CRITICAL_COLOR : '#78716c'}
                      strokeWidth={edge.isCriticalPath ? 2.5 : 1.5}
                      markerEnd={`url(#${edge.isCriticalPath ? 'dag-arrow-critical' : 'dag-arrow'})`}
                    />
                  );
                })}
                {preparedNodes.map(
                  ({ node, pos, ariaLabel, tooltip, fittedTitle, fittedMeta, fittedDetail }) => (
                    <g
                      key={node.id}
                      role="button"
                      tabIndex={0}
                      aria-label={ariaLabel}
                      transform={`translate(${pos.x} ${pos.y})`}
                      className="group cursor-pointer focus:outline-none"
                      onClick={() => {
                        // A pan drag ending on a node is not a click.
                        if (movedRef.current) return;
                        void actionsRef.current.openTask(node.id);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          void actionsRef.current.openTask(node.id);
                        }
                      }}
                    >
                      <title>{tooltip}</title>
                      <rect
                        className="group-focus-visible:stroke-amber-300 group-focus-visible:stroke-[3.5px]"
                        width={NODE_WIDTH}
                        height={NODE_HEIGHT}
                        rx={8}
                        fill={nodeFill(node)}
                        stroke={node.isCriticalPath ? CRITICAL_COLOR : '#57534e'}
                        strokeWidth={node.isCriticalPath ? 2.5 : 1.25}
                        strokeDasharray={node.isBlocked && !node.isCriticalPath ? '5 3' : undefined}
                      />
                      <g clipPath={`url(#${sharedClipId})`}>
                        <text x={NODE_TEXT_X} y={22} fill="#f5f5f4" fontSize={13} fontWeight={600}>
                          {fittedTitle}
                        </text>
                        <text x={NODE_TEXT_X} y={42} fill="#a8a29e" fontSize={11}>
                          {fittedMeta}
                        </text>
                        <text x={NODE_TEXT_X} y={57} fill="#78716c" fontSize={10}>
                          {fittedDetail}
                        </text>
                      </g>
                    </g>
                  ),
                )}
              </g>
            </svg>
          </div>
          <p className="text-[11px] text-stone-500">{t('dag.hint')}</p>
        </>
      )}
    </section>
  );
}
