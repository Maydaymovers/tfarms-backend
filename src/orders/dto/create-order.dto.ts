import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

export class CreateOrderDto {
  @IsString() @IsNotEmpty() vendorId!: string;

  @IsString()
  @Matches(/^(?!0+(\.0+)?$)\d+(\.\d{1,2})?$/, {
    message: 'amount must be a positive decimal string with at most 2 decimal places',
  })
  amount!: string;

  /** Service requests only; hotel members always use their own hotel. */
  @IsOptional() @IsString() hotelId?: string;
  @IsOptional() @IsString() note?: string;
}
