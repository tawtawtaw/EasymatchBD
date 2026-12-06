import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class SetContactPhoneDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  phone!: string;
}
