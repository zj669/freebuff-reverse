import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { useAccountsStore, useNotificationsStore } from '@/stores';
import type { Account, Channel } from '@/types';
import { useAccountForm } from './useAccountForm';
import { validateCreate, validateUpdate, type ValidationErrors } from './accountValidation';
import styles from './AccountFormDialog.module.scss';

interface AccountFormDialogProps {
  open: boolean;
  onClose: () => void;
  editing?: Account;
  channels: Channel[];
}

/**
 * AccountFormDialog is wrapped in a key-based remount by its parent
 * (`<AccountFormDialog key={...} />`) so that opening a different account or
 * switching between create/edit modes produces a fresh component instance.
 * That keeps form state derivation purely from props (via `useAccountForm`),
 * avoiding `useEffect`-driven resets.
 */
export function AccountFormDialog({
  open,
  onClose,
  editing,
  channels,
}: AccountFormDialogProps) {
  const { t } = useTranslation();
  const { values, setField, parsedMetadata, toCreateInput, toUpdateInput } =
    useAccountForm(editing);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const channelOptions = (() => {
    const list = channels.map((c) => ({ value: c.id, label: c.id }));
    if (!editing && list.length > 0) {
      return [{ value: '', label: t('common.unknown') }, ...list];
    }
    return list;
  })();
  const quotaTotal = Number(values.quota_total);
  const quotaEnabled = Number.isFinite(quotaTotal) && quotaTotal > 0;
  const quotaPeriodOptions = [
    { value: '', label: t('common.none') },
    { value: 'day', label: t('accounts.form.period.day') },
    { value: 'week', label: t('accounts.form.period.week') },
    { value: 'month', label: t('accounts.form.period.month') },
  ];

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    if (!parsedMetadata.ok) {
      setErrors({ metadata: parsedMetadata.error });
      return;
    }

    const validation = editing
      ? validateUpdate(toUpdateInput())
      : validateCreate(toCreateInput());
    if (Object.keys(validation).length > 0) {
      setErrors(validation);
      return;
    }
    setErrors({});

    const notify = useNotificationsStore.getState().notify;
    setSubmitting(true);
    try {
      if (editing) {
        await useAccountsStore.getState().update(editing.id, toUpdateInput());
        notify({ kind: 'success', message: t('accounts.notify.updated') });
      } else {
        await useAccountsStore.getState().create(toCreateInput());
        notify({ kind: 'success', message: t('accounts.notify.created') });
      }
      onClose();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('common.error.generic');
      notify({ kind: 'error', message });
    } finally {
      setSubmitting(false);
    }
  };

  const title = editing
    ? t('accounts.form.title.edit')
    : t('accounts.form.title.create');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button type="button" onClick={onClose} disabled={submitting}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="account-form"
            variant="primary"
            loading={submitting}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="account-form" className={styles.form} onSubmit={handleSubmit}>
        <Select
          label={t('accounts.form.field.channel')}
          value={values.channel_id}
          options={channelOptions}
          disabled={!!editing}
          error={errors.channel_id ? t(`accounts.form.error.${errors.channel_id}`) : undefined}
          onChange={(e) => setField('channel_id', e.target.value)}
        />

        <Input
          label={t('accounts.form.field.name')}
          value={values.name}
          error={errors.name ? t(`accounts.form.error.${errors.name}`) : undefined}
          onChange={(e) => setField('name', e.target.value)}
        />

        <div className={styles.row}>
          <label className={styles.label} htmlFor="account-credential">
            {t('accounts.form.field.credential')}
          </label>
          <textarea
            id="account-credential"
            className={styles.textarea}
            value={values.credential}
            placeholder={
              editing
                ? t('accounts.form.hint.credentialEdit')
                : t('accounts.form.placeholder.credential')
            }
            onChange={(e) => setField('credential', e.target.value)}
          />
          {errors.credential && (
            <span className={styles.error}>
              {t(`accounts.form.error.${errors.credential}`)}
            </span>
          )}
        </div>

        <div className={styles.gridTwo}>
          <Input
            type="number"
            label={t('accounts.form.field.priority')}
            value={values.priority}
            onChange={(e) => setField('priority', e.target.value)}
          />
          <Input
            type="number"
            label={t('accounts.form.field.rpmLimit')}
            value={values.rpm_limit}
            onChange={(e) => setField('rpm_limit', e.target.value)}
          />
        </div>

        <div className={styles.toggleRow}>
          <ToggleSwitch
            checked={values.is_active}
            onChange={(next) => setField('is_active', next)}
            label={t('accounts.form.field.isActive')}
          />
        </div>

        <div className={styles.gridTwo}>
          <Input
            type="number"
            label={t('accounts.form.field.quotaTotal')}
            value={values.quota_total}
            min={0}
            step={1}
            onChange={(e) => setField('quota_total', e.target.value)}
          />
          <Select
            label={t('accounts.form.field.quotaPeriod')}
            value={values.quota_period}
            options={quotaPeriodOptions}
            disabled={!quotaEnabled}
            error={
              errors.quota_period
                ? t(`accounts.form.error.${errors.quota_period}`)
                : undefined
            }
            onChange={(e) =>
              setField(
                'quota_period',
                e.target.value as '' | 'day' | 'week' | 'month'
              )
            }
          />
        </div>

        <div className={styles.row}>
          <label className={styles.label} htmlFor="account-metadata">
            {t('accounts.form.field.metadata')}
          </label>
          <textarea
            id="account-metadata"
            className={styles.metadata}
            value={values.metadata}
            placeholder={t('accounts.form.placeholder.metadata')}
            onChange={(e) => setField('metadata', e.target.value)}
          />
          {errors.metadata && (
            <span className={styles.error}>
              {t(`accounts.form.error.${errors.metadata}`)}
            </span>
          )}
        </div>
      </form>
    </Modal>
  );
}
