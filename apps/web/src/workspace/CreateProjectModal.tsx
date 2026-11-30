import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ModalDialog } from '../components/ModalDialog';
import { useWorkshop } from './WorkshopContext';

function CreateProjectForm() {
  const { t } = useTranslation();
  const {
    actions: { createProject, closeModal },
  } = useWorkshop();

  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!slug.trim() || !name.trim()) return;
    await createProject({
      slug: slug.trim().toLowerCase(),
      name: name.trim(),
      description: description.trim(),
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="flex flex-col gap-1">
        <label htmlFor="proj-slug" className="text-sm font-medium text-stone-300">
          {t('projectModal.slug')} <span aria-hidden="true">*</span>
        </label>
        <input
          id="proj-slug"
          type="text"
          required
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={t('projectModal.slugPlaceholder')}
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="proj-name" className="text-sm font-medium text-stone-300">
          {t('projectModal.name')} <span aria-hidden="true">*</span>
        </label>
        <input
          id="proj-name"
          type="text"
          required
          placeholder={t('projectModal.namePlaceholder')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="proj-desc" className="text-sm font-medium text-stone-300">
          {t('projectModal.description')}
        </label>
        <textarea
          id="proj-desc"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
        />
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={closeModal}
          className="rounded-lg border border-stone-700 px-3.5 py-2 text-sm text-stone-300"
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500"
        >
          {t('projectModal.submit')}
        </button>
      </div>
    </form>
  );
}

export function CreateProjectModal() {
  const { t } = useTranslation();
  const {
    state: { activeModal },
    actions: { closeModal },
  } = useWorkshop();

  return (
    <ModalDialog
      open={activeModal === 'createProject'}
      title={t('projectModal.title')}
      onClose={closeModal}
    >
      <CreateProjectForm />
    </ModalDialog>
  );
}
