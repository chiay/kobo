import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  WORKSHOP_EVENT_TYPES,
  type Project,
  type WebhookSubscriptionInput,
  type WorkshopEventType,
} from '@kobo/shared';
import { Trash2, Webhook } from 'lucide-react';
import { WideModalDialog } from './ModalDialog';

interface WebhooksModalProps {
  open: boolean;
  project: Project | undefined;
  onClose: () => void;
  onAddWebhook: (projectId: string, input: WebhookSubscriptionInput) => Promise<void>;
  onDeleteWebhook: (projectId: string, webhookId: string) => Promise<void>;
}

const DEFAULT_EVENTS: WorkshopEventType[] = [
  'task.awaiting_review',
  'task.completed',
  'task.failed',
];

export function WebhooksModal({
  open,
  project,
  onClose,
  onAddWebhook,
  onDeleteWebhook,
}: WebhooksModalProps) {
  const { t } = useTranslation();
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<WorkshopEventType[]>(DEFAULT_EVENTS);

  const toggleEvent = (ev: WorkshopEventType) => {
    setSelectedEvents((prev) =>
      prev.includes(ev) ? prev.filter((item) => item !== ev) : [...prev, ev],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!project || !url.trim() || secret.trim().length < 4 || selectedEvents.length === 0) return;
    await onAddWebhook(project.id, {
      url: url.trim(),
      secret: secret.trim(),
      events: selectedEvents,
      enabled: true,
    });
    setUrl('');
    setSecret('');
    setSelectedEvents(DEFAULT_EVENTS);
  };

  return (
    <WideModalDialog
      open={open}
      title={
        project
          ? t('webhooksModal.titleWithProject', { name: project.name })
          : t('webhooksModal.title')
      }
      onClose={onClose}
    >
      {project && (
        <div className="space-y-5">
          <section>
            <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              <Webhook className="h-3.5 w-3.5" aria-hidden="true" />
              {t('webhooksModal.activeHeading', { count: project.webhooks.length })}
            </h2>
            {project.webhooks.length === 0 ? (
              <p className="rounded-lg border border-stone-800 bg-stone-950/40 p-3 text-xs text-stone-500">
                {t('webhooksModal.empty')}
              </p>
            ) : (
              <ul className="space-y-2 text-xs">
                {project.webhooks.map((wh) => (
                  <li
                    key={wh.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-stone-800 bg-stone-950/60 p-3"
                  >
                    <div>
                      <p className="font-mono text-stone-100">{wh.url}</p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {wh.events.map((ev) => (
                          <span
                            key={ev}
                            className="rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[11px] text-amber-300"
                          >
                            {ev}
                          </span>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onDeleteWebhook(project.id, wh.id)}
                      aria-label={t('webhooksModal.deleteAria', { url: wh.url })}
                      className="rounded border border-rose-800/70 p-1.5 text-rose-300 hover:bg-rose-950/50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <form onSubmit={handleSubmit} className="space-y-3 border-t border-stone-800 pt-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
              {t('webhooksModal.addHeading')}
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="webhook-url" className="text-xs font-medium text-stone-300">
                  {t('webhooksModal.targetUrl')} <span aria-hidden="true">*</span>
                </label>
                <input
                  id="webhook-url"
                  type="url"
                  required
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="https://hooks.example.com/kobo"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="webhook-secret" className="text-xs font-medium text-stone-300">
                  {t('webhooksModal.hmacSecret')} <span aria-hidden="true">*</span>
                </label>
                <input
                  id="webhook-secret"
                  type="text"
                  required
                  minLength={4}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="whsec_..."
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
                />
              </div>
            </div>

            <fieldset className="space-y-1.5">
              <legend className="text-xs font-medium text-stone-300">
                {t('webhooksModal.subscribedEvents')}
              </legend>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {WORKSHOP_EVENT_TYPES.map((ev) => (
                  <label key={ev} className="flex items-center gap-1.5 text-xs text-stone-300">
                    <input
                      type="checkbox"
                      checked={selectedEvents.includes(ev)}
                      onChange={() => toggleEvent(ev)}
                      className="accent-amber-500"
                    />
                    <span className="font-mono text-[11px]">{ev}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="flex justify-end">
              <button
                type="submit"
                className="rounded-lg bg-amber-600 px-3.5 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500"
              >
                {t('webhooksModal.submit')}
              </button>
            </div>
          </form>
        </div>
      )}
    </WideModalDialog>
  );
}
