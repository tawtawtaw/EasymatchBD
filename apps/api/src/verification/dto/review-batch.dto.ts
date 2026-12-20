import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

class ReviewBatchDecisionDto {
  @IsIn(['approved', 'rejected'])
  decision!: 'approved' | 'rejected';

  @ValidateIf((dto: ReviewBatchDecisionDto) => dto.decision === 'rejected')
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  officerMessage?: string;
}

class ReviewBatchPhotoDto extends ReviewBatchDecisionDto {
  @IsString()
  @MinLength(1)
  photoId!: string;
}

class ReviewBatchNidDto extends ReviewBatchDecisionDto {
  @IsIn(['member', 'creator'])
  subject!: 'member' | 'creator';
}

export class ReviewBatchDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ReviewBatchPhotoDto)
  photos?: ReviewBatchPhotoDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => ReviewBatchDecisionDto)
  biodata?: ReviewBatchDecisionDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @ValidateNested({ each: true })
  @Type(() => ReviewBatchNidDto)
  nid?: ReviewBatchNidDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => ReviewBatchDecisionDto)
  phone?: ReviewBatchDecisionDto;
}
