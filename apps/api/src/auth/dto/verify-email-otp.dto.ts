import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { AUTH_OTP_PURPOSES, type AuthOtpPurpose } from './send-otp.dto';

export class VerifyEmailOtpDto {
  @IsEmail()
  @IsNotEmpty()
  @MaxLength(254)
  email!: string;

  @IsString()
  @IsNotEmpty()
  @Length(6, 6)
  code!: string;

  @IsOptional()
  @IsBoolean()
  rememberDevice?: boolean;

  @IsOptional()
  @IsIn(AUTH_OTP_PURPOSES)
  purpose?: AuthOtpPurpose;
}
