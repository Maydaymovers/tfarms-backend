import { ContainerAvailability, ContainerQuoteStatus, ContainerRequestStatus, ContainerSupplierStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean, IsDateString, IsEmail, IsEnum, IsInt, IsNotEmpty, IsNumber,
  IsOptional, IsString, IsUUID, Max, MaxLength, Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Empty form fields arrive as "": treat them as not sent. */
const optional = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export class RentalRequestDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(200) customerName!: string;
  @Transform(trim) @IsEmail() @MaxLength(320) email!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(300) location!: string;
  @Transform(optional) @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @Transform(optional) @IsOptional() @IsString() @MaxLength(100) wixItemId?: string;
  @Transform(optional) @IsOptional() @IsUUID() listingId?: string;
  @Transform(optional) @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsInt() @Min(1) @Max(120) durationMonths?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) quantity?: number;
  @Transform(optional) @IsOptional() @IsString() @MaxLength(2000) message?: string;
  /** Honeypot: hide this field on the form; people never fill it. */
  @IsOptional() @IsString() @MaxLength(500) website?: string;
}

export class SupplierApplyDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(200) businessName!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(200) contactName!: string;
  @Transform(trim) @IsEmail() @MaxLength(320) email!: string;
  @Transform(optional) @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @Transform(optional) @IsOptional() @IsString() @MaxLength(300) location?: string;
  @Transform(optional) @IsOptional() @IsString() @MaxLength(2000) details?: string;
  @IsOptional() @IsString() @MaxLength(500) website?: string;
}

export class CreateListingDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(100) containerType!: string;
  @Transform(optional) @IsOptional() @IsString() @MaxLength(100) wixItemId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) lengthFt?: number;
  @Transform(optional) @IsOptional() @IsString() @MaxLength(5000) specifications?: string;
  @IsOptional() @IsEnum(ContainerAvailability) availability?: ContainerAvailability;
  @IsOptional() @IsBoolean() published?: boolean;
}

export class UpdateListingDto {
  @IsOptional() @IsEnum(ContainerAvailability) availability?: ContainerAvailability;
  @IsOptional() @IsBoolean() published?: boolean;
  @Transform(optional) @IsOptional() @IsString() @MaxLength(100) wixItemId?: string;
}

export class UpdateSupplierDto {
  @IsOptional() @IsEnum(ContainerSupplierStatus) status?: ContainerSupplierStatus;
  /** "" removes the link. */
  @Transform(trim) @IsOptional() @IsString() @MaxLength(100) wixMemberId?: string;
}

export class UpdateRequestDto {
  @IsOptional() @IsEnum(ContainerRequestStatus) status?: ContainerRequestStatus;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsString() @MaxLength(2000) adminNotes?: string;
}

export class CreateQuoteDto {
  @IsUUID() requestId!: string;
  @IsUUID() supplierId!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1_000_000) monthlyRate!: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1_000_000) deliveryFee?: number;
  @Transform(optional) @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class UpdateQuoteDto {
  @IsEnum(ContainerQuoteStatus) status!: ContainerQuoteStatus;
}
