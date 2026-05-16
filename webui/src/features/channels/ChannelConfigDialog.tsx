import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { useChannelsStore, useNotificationsStore } from '@/stores';
import type { Channel } from '@/types';
import styles from './ChannelConfigDialog.module.scss';

const MAX_SESSION_CONCURRENCY = 16;

interface ChannelConfigDialogProps {
  open: boolean;
  channel?: Channel;
  onClose: () => void;
}

export function ChannelConfigDialog({ open, channel, onClose }: ChannelConfigDialogProps) {
  const { t } = useTranslation();
  const [maxConcurrency, setMaxConcurrency] = useState(() =>
    String(channel?.effective_session_policy?.max_concurrent_per_session ?? 1)
  );
  const [waitOnFull, setWaitOnFull] = useState(
    () => channel?.effective_session_policy?.wait_on_full ?? false
  );
  const [saving, setSaving] = useState(false);

  const parsedMax = useMemo(() => Number(maxConcurrency), [maxConcurrency]);
  const maxError =
    !Number.isFinite(parsedMax) ||
    parsedMax < 1 ||
    parsedMax > MAX_SESSION_CONCURRENCY ||
    Math.floor(parsedMax) !== parsedMax
      ? t('channels.config.error.maxConcurrency')
      : undefined;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!channel || maxError || saving) return;
    setSaving(true);
    const notify = useNotificationsStore.getState().notify;
    try {
      await useChannelsStore.getState().updateConfig(channel.id, {
        max_concurrent_per_session: parsedMax,
        wait_on_full: waitOnFull,
      });
      notify({ kind: 'success', message: t('channels.config.notify.saved') });
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : t('channels.config.notify.saveError');
      notify({ kind: 'error', message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('channels.config.title', { id: channel?.id ?? '' })}
      footer={
        <>
          <Button type="button" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="channel-config-form"
            variant="primary"
            loading={saving}
            disabled={!channel || !!maxError}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="channel-config-form" className={styles.form} onSubmit={handleSubmit}>
        <section className={styles.section}>
          <div className={styles.sectionHeader}>
            <strong>{t('channels.config.section.sessionPolicy')}</strong>
            <span>{t('channels.config.runtimeNote')}</span>
          </div>
          <Input
            type="number"
            min={1}
            max={MAX_SESSION_CONCURRENCY}
            step={1}
            label={t('channels.config.field.maxConcurrency')}
            value={maxConcurrency}
            error={maxError}
            onChange={(event) => setMaxConcurrency(event.target.value)}
          />
          <div className={styles.toggleRow}>
            <ToggleSwitch
              checked={waitOnFull}
              onChange={setWaitOnFull}
              label={t('channels.config.field.waitOnFull')}
            />
          </div>
        </section>
      </form>
    </Modal>
  );
}
