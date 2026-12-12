import { fireEvent, render, screen } from '@testing-library/react';
import { AxiosError } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import type { Artisan } from '@kobo/shared';
import '../i18n';
import { AxiosSseWorkshopTransport, getWorkshopErrorMessage } from '../api/transport';
import { ArtisansModal } from '../components/ArtisansModal';

/**
 * Chunk C web compat: slim Artisan DTOs must not render as empty
 * grants or be editable into a wipe, the RBAC editor must not freeze
 * effective (legacy-default) scopes when only projects change, API
 * validation errors must surface, and listTasks must page past the
 * API's 500 default instead of silently truncating the dashboard.
 */

function artisan(overrides: Partial<Artisan> = {}): Artisan {
  return {
    id: 'art-1',
    handle: 'smith',
    name: 'Smith',
    capabilities: ['typescript'],
    scopes: ['tasks:read', 'tasks:claim', 'tasks:write'],
    allowedProjectIds: null,
    spriteConfig: { archetype: 'blacksmith', primaryColor: '#c2410c', accentColor: '#fbbf24' },
    presenceStatus: 'idle',
    maxConcurrentTasks: 1,
    activeTaskIds: [],
    currentTaskId: null,
    usageTotals: {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCacheWriteTokens: 0,
      totalCostUsd: 1.25,
      totalDurationMs: 0,
      byModel: {},
    },
    hasApiKey: true,
    lastSeenAt: '2026-12-12T00:00:00.000Z',
    createdAt: '2026-12-12T00:00:00.000Z',
    updatedAt: '2026-12-12T00:00:00.000Z',
    ...overrides,
  };
}

function renderModal(artisans: Artisan[], onUpdateArtisan = vi.fn(async () => {})) {
  render(
    <ArtisansModal
      open
      artisans={artisans}
      projects={[{ id: 'proj-1', slug: 'alpha', name: 'Alpha' } as never]}
      onClose={() => {}}
      onCreateArtisan={vi.fn(async () => {})}
      onRotateKey={vi.fn(async () => null)}
      onRevokeKey={vi.fn(async () => {})}
      onUpdateArtisan={onUpdateArtisan}
    />,
  );
  return onUpdateArtisan;
}

describe('RBAC web compat (chunk C)', () => {
  it('surfaces nested API validation errors instead of the axios generic', () => {
    const zodError = new AxiosError('Request failed with status code 400');
    zodError.response = {
      data: {
        message: {
          formErrors: [],
          fieldErrors: { variables: ['template variable "x" is not declared'] },
        },
      },
    } as never;
    expect(getWorkshopErrorMessage(zodError, 'fallback')).toContain('not declared');

    const structured = new AxiosError('Request failed with status code 403');
    structured.response = {
      data: { message: { code: 'INSUFFICIENT_SCOPE', message: 'lacks tasks:read' } },
    } as never;
    expect(getWorkshopErrorMessage(structured, 'fallback')).toBe('lacks tasks:read');
  });

  it('pages listTasks past the 500 default using X-Has-More', async () => {
    const transport = new AxiosSseWorkshopTransport('/api');
    const page = (offset: number, count: number, hasMore: boolean) => ({
      data: Array.from({ length: count }, (_, i) => ({ id: `t-${offset + i}` })),
      headers: { 'x-has-more': String(hasMore), 'x-total-count': '750' },
    });
    const get = vi
      .fn()
      .mockResolvedValueOnce(page(0, 500, true))
      .mockResolvedValueOnce(page(500, 250, false));
    (transport as unknown as { http: unknown }).http = { get };
    const tasks = await transport.listTasks({ projectId: 'proj-1', archived: 'active' });
    expect(tasks).toHaveLength(750);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1][1].params).toMatchObject({ limit: 500, offset: 500 });
  });

  it('renders a slim Artisan DTO as restricted, with no editor or key actions', () => {
    const slim = artisan();
    delete slim.scopes;
    delete slim.allowedProjectIds;
    delete slim.usageTotals;
    delete slim.hasApiKey;
    renderModal([slim]);
    expect(screen.getByText(/Access details hidden/i)).toBeInTheDocument();
    expect(screen.queryByText(/0 scopes/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Issue Key|Rotate Key/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Access & Scopes/i }));
    expect(screen.getByText(/only shown to the Foreman/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save Access/i })).not.toBeInTheDocument();
  });

  it('sends only changed RBAC fields so effective scopes are not frozen', async () => {
    const onUpdate = renderModal([artisan()]);
    fireEvent.click(screen.getByRole('button', { name: /Access & Scopes/i }));
    // No change yet: save is disabled.
    expect(screen.getByRole('button', { name: /Save Access/i })).toBeDisabled();
    // Change only Allowed Projects (all -> specific, none selected).
    fireEvent.click(screen.getByLabelText(/Specific projects only/i));
    fireEvent.click(screen.getByRole('button', { name: /Save Access/i }));
    expect(onUpdate).toHaveBeenCalledWith('art-1', { allowedProjectIds: [] });
  });

  it('rejects reserved handles in the create form', () => {
    renderModal([]);
    fireEvent.change(screen.getByLabelText(/Handle/i), { target: { value: 'Foreman' } });
    expect(screen.getByText(/Handle is reserved or invalid/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save Artisan/i })).toBeDisabled();
  });
});
