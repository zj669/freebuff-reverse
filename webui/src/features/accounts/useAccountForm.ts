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
  quota_total: string;
  quota_period: QuotaPeriod;
  is_active: boolean;
  metadata: string;
}

export type MetadataParseResult =
  | { ok: true; value: Record<string, unknown> | null }
  | { ok: false; error: string };

interface LoginStartInputOptions {
  includeName?: boolean;
  includeMetadata?: boolean;
}

function makeInitial(editing?: Account): FormValues {
  if (!editing) {
    return {
      channel_id: '',
      name: '',
      credential: '',
      priority: '50',
      rpm_limit: '0',
      quota_total: '0',
      quota_period: '',
      is_active: true,
      metadata: '',
    };
  }
  return {
    channel_id: editing.channel_id,
    name: editing.name,
    credential: '',
    priority: String(editing.priority ?? 0),
    rpm_limit: String(editing.rpm_limit ?? 0),
    quota_total: String(editing.quota_total ?? 0),
    quota_period: editing.quota_period ?? '',
    is_active: editing.is_active,
    metadata:
      editing.metadata && Object.keys(editing.metadata).length > 0
        ? JSON.stringify(editing.metadata, null, 2)
        : '',
  };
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
  toLoginStartInput: (methodId: string, options?: LoginStartInputOptions) => AccountLoginStartInput;
  toUpdateInput: () => Partial<AccountInput>;
}

export function useAccountForm(editing?: Account): UseAccountFormResult {
  const [values, setValues] = useState<FormValues>(() => makeInitial(editing));

  const setField = useCallback(<K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  }, []);

  const reset = useCallback((next?: Account) => {
    setValues(makeInitial(next));
  }, []);

  const parsedMetadata = useMemo(() => parseMetadata(values.metadata), [values.metadata]);

  const toCreateInput = useCallback((): AccountInput => {
    const priorityNum = Number(values.priority);
    const rpmNum = Number(values.rpm_limit);
    return {
      channel_id: values.channel_id.trim(),
      name: values.name.trim(),
      credential: values.credential,
      priority: Number.isFinite(priorityNum) ? priorityNum : 0,
      rpm_limit: Number.isFinite(rpmNum) ? rpmNum : 0,
      ...quotaInput(values),
      is_active: values.is_active,
      metadata: parsedMetadata.ok ? parsedMetadata.value : null,
    };
  }, [values, parsedMetadata]);

  const toLoginStartInput = useCallback(
    (methodId: string, options: LoginStartInputOptions = {}): AccountLoginStartInput => {
      const priorityNum = Number(values.priority);
      const rpmNum = Number(values.rpm_limit);
      const includeName = options.includeName ?? true;
      const includeMetadata = options.includeMetadata ?? true;
      const input: AccountLoginStartInput = {
        method_id: methodId,
        priority: Number.isFinite(priorityNum) ? priorityNum : 0,
        rpm_limit: Number.isFinite(rpmNum) ? rpmNum : 0,
        ...quotaInput(values),
        is_active: values.is_active,
      };
      if (includeName) {
        input.name = values.name.trim();
      }
      if (includeMetadata) {
        input.metadata = parsedMetadata.ok ? parsedMetadata.value : null;
      }
      return input;
    },
    [values, parsedMetadata]
  );

  const toUpdateInput = useCallback((): Partial<AccountInput> => {
    const priorityNum = Number(values.priority);
    const rpmNum = Number(values.rpm_limit);
    const out: Partial<AccountInput> = {
      name: values.name.trim(),
      priority: Number.isFinite(priorityNum) ? priorityNum : 0,
      rpm_limit: Number.isFinite(rpmNum) ? rpmNum : 0,
      ...quotaInput(values),
      is_active: values.is_active,
      metadata: parsedMetadata.ok ? parsedMetadata.value : null,
    };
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
