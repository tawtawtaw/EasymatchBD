import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReviewPhoneDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  officerMessage?: string;
}
