import {
  Equals,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  MaxLength,
} from 'class-validator';
import { AUTH_OTP_PURPOSES, type AuthOtpPurpose } from './send-otp.dto';

export class SendEmailOtpDto {
  @IsEmail()
  @IsNotEmpty()
  @MaxLength(254)
  email!: string;

  @IsOptional()
  @IsIn(AUTH_OTP_PURPOSES)
  purpose?: AuthOtpPurpose;

  /**
   * Required only for *new* member email registration (abroad attestation).
   * Existing email members may omit this and sign in from Bangladesh.
   * Staff email OTP uses the .env allowlist — no attestation.
   */
  @IsOptional()
  @Equals(true, {
    message:
      'Confirm you are outside Bangladesh to register with email, or use a Bangladesh mobile number instead',
  })
  outsideBangladeshConfirmed?: true;
}
