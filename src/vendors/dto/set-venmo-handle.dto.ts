import { Transform } from 'class-transformer';
import { Matches } from 'class-validator';

export class SetVenmoHandleDto {
  /** Stored with a leading @, whether or not one was typed. */
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? '@' + value.trim().replace(/^@/, '') : value))
  @Matches(/^@[A-Za-z0-9_-]{5,30}$/, { message: 'venmoHandle must be a Venmo username: 5-30 letters, numbers, - or _' })
  venmoHandle!: string;
}
