import type { AccountInput } from '@/types';

export type ValidationErrors = Partial<Record<keyof AccountInput | 'metadata', string>>;

export function validateCreate(input: Partial<AccountInput>): ValidationErrors {
  const errors: ValidationErrors = {};
  if (!input.channel_id || input.channel_id.trim() === '') {
    errors.channel_id = 'channelRequired';
  }
  if (!input.name || input.name.trim() === '') {
    errors.name = 'nameRequired';
  }
  if (!input.credential || input.credential.trim() === '') {
    errors.credential = 'credentialRequired';
  }
  return errors;
}

export function validateUpdate(input: Partial<AccountInput>): ValidationErrors {
  const errors: ValidationErrors = {};
  if (input.name !== undefined && input.name.trim() === '') {
    errors.name = 'nameRequired';
  }
  return errors;
}
