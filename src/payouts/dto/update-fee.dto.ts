import { IsBoolean, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

const MONEY = /^\d{1,9}(\.\d{1,2})?$/;

export class UpdateFeeDto {
  /** Basis points: 200 = 2%. Capped at 10%. */
  @IsOptional() @IsInt() @Min(0) @Max(1000) percentBps?: number;
  @IsOptional() @Matches(MONEY, { message: 'flatFee must be a decimal string with at most 2 places' }) flatFee?: string;
  @IsOptional() @Matches(MONEY, { message: 'minFee must be a decimal string with at most 2 places' }) minFee?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
