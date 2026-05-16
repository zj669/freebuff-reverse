import { useCallback, useMemo, useState } from 'react';
import type {
  Account,
  AccountInput,
  AccountLoginStartInput,
  ConfiguredQuotaPeriod,
  QuotaPeriod,
} from '@/types';

export interface FormValues {
  channel_id: string;
  name: string;
  credential: string;
  priority: string;
  rpm_limit: string;
  session_concurrency_mode: 'inherit' | 'custom';
  session_max_concurrent_per_session: string;
  proxy_id: string;
  quota_total: string;
  quota_period: QuotaPeriod;
  is_active: boolean;
  metadata: string;
}

export type MetadataParseResult =
  | { ok: true; value: Record<string, unknown> | null }
  | { ok: false; error: string };

function makeInitial(editing?: Account, defaultChannelId = ''): FormValues {
  if (!editing) {
    return {
      channel_id: defaultChannelId,
      name: '',
      credential: '',
      priority: '50',
      rpm_limit: '0',
      session_concurrency_mode: 'inherit',
      session_max_concurrent_per_session: '2',
      proxy_id: '',
      quota_total: '0',
      quota_period: '',
      is_active: true,
      metadata: '',
    };
  }
  const sessionMax = editing.session_config?.max_concurrent_per_session;
  const proxyID =
    editing.proxy_binding?.proxy_id ||
    (typeof editing.metadata?.proxy_id === 'string' ? editing.metadata.proxy_id : '');
  return {
    channel_id: editing.channel_id,
    name: editing.name,
    credential: '',
    priority: String(editing.priority ?? 0),
    rpm_limit: String(editing.rpm_limit ?? 0),
    session_concurrency_mode:
      typeof sessionMax === 'number' && sessionMax > 0 ? 'custom' : 'inherit',
    session_max_concurrent_per_session:
      typeof sessionMax === 'number' && sessionMax > 0 ? String(sessionMax) : '2',
    proxy_id: proxyID,
    quota_total: String(editing.quota_total ?? 0),
    quota_period: editing.quota_period ?? '',
    is_active: editing.is_active,
    metadata:
      editableMetadata(editing.metadata),
  };
}

function editableMetadata(metadata?: Record<string, unknown>): string {
  if (!metadata || Object.keys(metadata).length === 0) {
    return '';
  }
  const copied = { ...metadata };
  delete copied.proxy_id;
  if (Object.keys(copied).length === 0) {
    return '';
  }
  return JSON.stringify(copied, null, 2);
}

function quotaInput(values: FormValues): Pick<AccountInput, 'quota_total' | 'quota_period'> {
  const quotaNum = Number(values.quota_total);
  if (!Number.isFinite(quotaNum) || quotaNum <= 0) {
    return { quota_total: 0, quota_period: null };
  }
  return {
    quota_total: Math.floor(quotaNum),
    quota_period:
      values.quota_period === '' ? null : (values.quota_period as ConfiguredQuotaPeriod),
  };
}

function parseMetadata(text: string): MetadataParseResult {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'metadataJson' };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: 'metadataJson' };
  }
}

export interface UseAccountFormResult {
  values: FormValues;
  setField: <K extends keyof FormValues>(key: K, value: FormValues[K]) => void;
  reset: (editing?: Account) => void;
  parsedMetadata: MetadataParseResult;
  toCreateInput: () => AccountInput;
  toLoginStartInput: (methodId: string) => AccountLoginStartInput;
  toUpdateInput: () => Partial<AccountInput>;
}

export function useAccountForm(editing?: Account, defaultChannelId = ''): UseAccountFormResult {
  const [values, setValues] = useState<FormValues>(() => makeInitial(editing, defaultChannelId));

  const setField = useCallback(<K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  }, []);

  const reset = useCallback(
    (next?: Account) => {
      setValues(makeInitial(next, defaultChannelId));
    },
    [defaultChannelId]
  );

  const parsedMetadata = useMemo(() => parseMetadata(values.metadata), [values.metadata]);

  const toCreateInput = useCallback((): AccountInput => {
    const input: AccountInput = {
      channel_id: values.channel_id.trim(),
      credential: values.credential,
    };
    const name = values.name.trim();
    if (name !== '') {
      input.name = name;
    }
    if (values.proxy_id.trim() !== '') {
      input.proxy_id = values.proxy_id.trim();
    }
    return input;
  }, [values.channel_id, values.credential, values.name, values.proxy_id]);

  const toLoginStartInput = useCallback(
    (methodId: string): AccountLoginStartInput => ({ method_id: methodId }),
    []
  );

  const toUpdateInput = useCallback((): Partial<AccountInput> => {
    const priorityNum = Number(values.priority);
    const rpmNum = Number(values.rpm_limit);
    const sessionMax = Number(values.session_max_concurrent_per_session);
    const out: Partial<AccountInput> = {
      name: values.name.trim(),
      priority: Number.isFinite(priorityNum) ? priorityNum : 0,
      rpm_limit: Number.isFinite(rpmNum) ? rpmNum : 0,
      ...quotaInput(values),
      is_active: values.is_active,
      metadata: parsedMetadata.ok ? parsedMetadata.value : null,
    };
    if (values.session_concurrency_mode === 'custom') {
      out.session_max_concurrent_per_session = Number.isFinite(sessionMax)
        ? Math.floor(sessionMax)
        : 0;
    } else {
      out.clear_session_max_concurrent_per_session = true;
    }
    if (values.proxy_id.trim() !== '') {
      out.proxy_id = values.proxy_id.trim();
    } else {
      out.clear_proxy = true;
    }
    if (values.credential.trim() !== '') {
      out.credential = values.credential;
    }
    return out;
  }, [values, parsedMetadata]);

  return {
    values,
    setField,
    reset,
    parsedMetadata,
    toCreateInput,
    toLoginStartInput,
    toUpdateInput,
  };
}
