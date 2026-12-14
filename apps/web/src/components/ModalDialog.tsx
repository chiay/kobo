import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export interface ModalDialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

type ModalSize = 'default' | 'wide';

const MODAL_SIZE_CLASS: Record<ModalSize, string> = {
  default: 'w-[min(95dvw,540px)]',
  wide: 'w-[min(95dvw,760px)]',
};

const SUPPORTS_CLOSED_BY =
  typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;

function BaseModalDialog({
  open,
  title,
  onClose,
  children,
  size,
}: ModalDialogProps & { size: ModalSize }) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;

    const handleClose = () => {
      el.returnValue = '';
      onCloseRef.current();
    };
    el.addEventListener('close', handleClose);

    // Fallback for browsers without native closedby="any" support
    const handleFallbackClick = (event: MouseEvent) => {
      if (event.target !== el) return;
      const rect = el.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) {
        el.close();
      }
    };

    if (!SUPPORTS_CLOSED_BY) {
      el.addEventListener('click', handleFallbackClick);
    }

    return () => {
      el.removeEventListener('close', handleClose);
      if (!SUPPORTS_CLOSED_BY) {
        el.removeEventListener('click', handleFallbackClick);
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={headingId}
      // Viewport-contained column: the dialog never exceeds the
      // viewport (minus a margin), the header/title stays pinned,
      // and only the body below scrolls. Without `open:flex` the
      // body's flex sizing is inert and tall content is clipped by
      // overflow-hidden instead of scrolling.
      className={`m-auto max-h-[calc(100dvh-2rem)] ${MODAL_SIZE_CLASS[size]} flex-col overflow-hidden rounded-xl border border-stone-700 bg-stone-900 p-0 text-stone-100 shadow-2xl open:flex`}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 bg-stone-900 px-5 py-4">
        <h1 id={headingId} className="min-w-0 break-words text-lg font-semibold text-amber-100">
          {title}
        </h1>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label={t('modal.closeTitle', { title })}
          className="shrink-0 rounded-md p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-400"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>
      <div
        data-modal-scroll-body="true"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4"
      >
        {open ? children : null}
      </div>
    </dialog>
  );
}

export function ModalDialog(props: ModalDialogProps) {
  return <BaseModalDialog {...props} size="default" />;
}

export function WideModalDialog(props: ModalDialogProps) {
  return <BaseModalDialog {...props} size="wide" />;
}
