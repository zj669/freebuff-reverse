import type { AccountInput } from '@/types';

export type ValidationErrors = Partial<Record<keyof AccountInput | 'metadata', string>>;

export function validateCreate(
  input: Partial<AccountInput>,
  opts: { requireCredential?: boolean; requireName?: boolean } = {}
): ValidationErrors {
  const requireCredential = opts.requireCredential ?? true;
  const requireName = opts.requireName ?? true;
  const errors: ValidationErrors = {};
  if (!input.channel_id || input.channel_id.trim() === '') {
    errors.channel_id = 'channelRequired';
  }
  if (requireName && (!input.name || input.name.trim() === '')) {
    errors.name = 'nameRequired';
  }
  if (requireCredential && (!input.credential || input.credential.trim() === '')) {
    errors.credential = 'credentialRequired';
  }
  validateQuota(input, errors);
  return errors;
}

export function validateUpdate(input: Partial<AccountInput>): ValidationErrors {
  const errors: ValidationErrors = {};
  if (input.name !== undefined && input.name.trim() === '') {
    errors.name = 'nameRequired';
  }
  validateQuota(input, errors);
  return errors;
}

function validateQuota(input: Partial<AccountInput>, errors: ValidationErrors) {
  if ((input.quota_total ?? 0) > 0 && !input.quota_period) {
    errors.quota_period = 'quotaPeriodRequired';
  }
}
