import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { AUTH_OTP_PURPOSES, type AuthOtpPurpose } from './send-otp.dto';

export class RestoreDeviceDto {
  @ValidateIf((dto: RestoreDeviceDto) => !dto.email)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  phone?: string;

  @ValidateIf((dto: RestoreDeviceDto) => !dto.phone)
  @IsEmail()
  @IsNotEmpty()
  @MaxLength(254)
  email?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  deviceToken!: string;

  @IsOptional()
  @IsIn(AUTH_OTP_PURPOSES)
  purpose?: AuthOtpPurpose;
}
